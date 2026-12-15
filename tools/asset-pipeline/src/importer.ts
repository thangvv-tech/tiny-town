import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, globSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { basename, extname, join, relative } from 'node:path';
import { spawnSync } from 'node:child_process';
import { clearNodeTransform, flatten, getBounds, normals, prune } from '@gltf-transform/functions';
import type { SourceEntry } from '@scene-kit/asset-core';
import { loadSources, loadState } from './acquire.ts';
import { getIO, readDoc } from './gltf.ts';
import { P, log, readJson, slug, writeJson } from './util.ts';

export interface ImportRecord {
  id: string;
  sourceId: string;
  sourceFile: string; // relative to assets/raw
  sourceSha256: string;
  configHash: string;
  kind: 'model' | 'character' | 'hdri' | 'texture-set';
  category: string;
  subcategory: string;
  tags: string[];
  name: string;
  staged: string[]; // relative to assets/
  originalBytes: number;
  unitScale: number;
  pivot: 'bottom-center' | 'source';
  skinned: boolean;
  duplicateOf: string | null;
  converter: 'gltf-transform' | 'blender' | 'copy';
}

const IMPORT_STATE = join(P.manifests, 'import.json');
const MODEL_EXTS = new Set(['.glb', '.gltf']);
const BLENDER_EXTS = new Set(['.fbx', '.obj', '.blend', '.dae']);

export function loadImports(): Record<string, ImportRecord> {
  return readJson(IMPORT_STATE, {});
}

const sha = (buf: Buffer | string) => createHash('sha256').update(buf).digest('hex');

export function detectBlender(): string | null {
  const candidates = [
    process.env.BLENDER_BIN,
    'blender',
    '/Applications/Blender.app/Contents/MacOS/Blender',
    'C:\\Program Files\\Blender Foundation\\Blender 4.5\\blender.exe',
  ].filter(Boolean) as string[];
  for (const c of candidates) {
    const r = spawnSync(c, ['--version'], { encoding: 'utf8' });
    if (r.status === 0) return c;
  }
  return null;
}

/** "bedDouble" -> "Bed Double" */
const humanize = (base: string) =>
  slug(base)
    .split('-')
    .map((w) => w[0]!.toUpperCase() + w.slice(1))
    .join(' ');

export async function importAll(opts: { only?: string } = {}) {
  const state = loadState();
  const prev = loadImports();
  const next: Record<string, ImportRecord> = {};
  const seen = new Map<string, string>(); // content hash -> id (duplicate detection)
  const blender = detectBlender();
  if (!blender) log('Blender not found (set BLENDER_BIN). FBX/OBJ/BLEND-only assets will be skipped; all enabled packs ship glTF.');
  let changed = 0;

  for (const src of loadSources()) {
    const dl = state.records[src.id];
    if (opts.only && src.id !== opts.only) {
      for (const r of Object.values(prev)) if (r.sourceId === src.id) next[r.id] = r;
      continue;
    }
    if (!src.enabled || dl?.status !== 'downloaded') continue;
    const rawDir = join(P.raw, src.id);

    if (src.acquisition.method === 'polyhaven') {
      const rec = importPolyhaven(src, rawDir);
      next[rec.id] = rec;
      continue;
    }
    if (!src.import) continue;
    const imp = src.import;
    const configHash = sha(JSON.stringify(imp));
    const files = globSync('**/*', { cwd: rawDir })
      .filter((f) => f.replaceAll('\\', '/').includes(imp.root))
      .filter((f) => imp.extensions.includes(extname(f).toLowerCase()) || (blender && BLENDER_EXTS.has(extname(f).toLowerCase())))
      .sort();

    for (const rel of files) {
      const ext = extname(rel).toLowerCase();
      const base = basename(rel, extname(rel));
      const rule = imp.rules.find((r) => new RegExp(r.match).test(base));
      if (!rule || rule.skip) continue;
      // Prefer glTF when the same model also exists in another format.
      if (!MODEL_EXTS.has(ext) && files.some((f) => basename(f, extname(f)) === base && MODEL_EXTS.has(extname(f).toLowerCase()))) continue;

      const abs = join(rawDir, rel);
      const buf = readFileSync(abs);
      const id = `${rule.category}.${imp.key}.${slug(base)}`;
      const contentHash = sha(buf);
      const dup = seen.get(contentHash);
      const isCharacter = rule.category === 'characters';
      const stagedRel = `staging/${rule.category}/${imp.key}.${slug(base)}.glb`;
      const record: ImportRecord = {
        id,
        sourceId: src.id,
        sourceFile: relative(P.raw, abs).replaceAll('\\', '/'),
        sourceSha256: contentHash,
        configHash,
        kind: isCharacter ? 'character' : 'model',
        category: rule.category,
        subcategory: rule.subcategory,
        tags: [
          ...new Set([
            ...rule.tags,
            ...slug(base)
              .split('-')
              .filter((t) => t.length > 1 && !/^\d+$/.test(t)),
          ]),
        ],
        name: humanize(base),
        staged: [stagedRel],
        originalBytes: withResources(abs, buf),
        unitScale: imp.unitScale,
        pivot: imp.pivot,
        skinned: false,
        duplicateOf: dup ?? null,
        converter: MODEL_EXTS.has(ext) ? 'gltf-transform' : 'blender',
      };
      if (dup) {
        log(`duplicate content: ${id} == ${dup} (skipped)`);
        continue;
      }
      seen.set(contentHash, id);
      const old = prev[id];
      if (old && old.sourceSha256 === contentHash && old.configHash === configHash && existsSync(join(P.assets, stagedRel))) {
        next[id] = old;
        continue;
      }
      try {
        let input = abs;
        if (record.converter === 'blender') {
          input = join(P.staging, '_converted', `${id}.glb`);
          convertWithBlender(blender!, abs, input);
        }
        record.skinned = await normalize(input, join(P.assets, stagedRel), imp.unitScale, imp.pivot);
        next[id] = record;
        changed++;
      } catch (e) {
        log(`import FAILED ${id}: ${(e as Error).message}`);
      }
    }
  }
  writeJson(IMPORT_STATE, next);
  log(`import: ${Object.keys(next).length} assets staged (${changed} (re)processed)`);
}

/** File size plus external buffers/images it references (so before/after sizes are comparable). */
function withResources(abs: string, buf: Buffer): number {
  let json: { buffers?: { uri?: string }[]; images?: { uri?: string }[] };
  try {
    json = abs.endsWith('.glb') ? JSON.parse(buf.subarray(20, 20 + buf.readUInt32LE(12)).toString('utf8')) : JSON.parse(buf.toString('utf8'));
  } catch {
    return buf.length;
  }
  const uris = [...(json.buffers ?? []), ...(json.images ?? [])].map((r) => r.uri).filter((u): u is string => !!u && !u.startsWith('data:'));
  return (
    buf.length +
    uris.reduce((n, u) => {
      const f = join(abs, '..', decodeURIComponent(u));
      return n + (existsSync(f) ? statSync(f).size : 0);
    }, 0)
  );
}

function convertWithBlender(blender: string, input: string, output: string) {
  mkdirSync(join(output, '..'), { recursive: true });
  const script = join(P.root, 'tools/blender/convert_to_glb.py');
  const r = spawnSync(blender, ['--background', '--factory-startup', '--python', script, '--', input, output], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`Blender conversion failed: ${r.stderr || r.stdout}`);
}

/**
 * Normalizes to meters, Y-up, bottom-center pivot.
 * Static meshes: transforms are baked into vertices. Skinned/animated assets: a scale is applied to a new
 * root node only, so skeletons, inverse bind matrices, weights and clips stay untouched.
 */
async function normalize(input: string, output: string, unitScale: number, pivot: 'bottom-center' | 'source'): Promise<boolean> {
  const io = await getIO();
  const doc = await readDoc(input);
  const root = doc.getRoot();
  const scene = root.getDefaultScene() ?? root.listScenes()[0]!;
  const skinned = root.listSkins().length > 0;
  const animated = root.listAnimations().length > 0;

  const b = getBounds(scene);
  const t: [number, number, number] =
    pivot === 'bottom-center' ? [(-(b.min[0] + b.max[0]) / 2) * unitScale, -b.min[1] * unitScale, (-(b.min[2] + b.max[2]) / 2) * unitScale] : [0, 0, 0];
  const wrapper = doc.createNode('asset_root').setScale([unitScale, unitScale, unitScale]).setTranslation(t);
  for (const child of scene.listChildren()) {
    scene.removeChild(child);
    wrapper.addChild(child);
  }
  scene.addChild(wrapper);
  // Drop any extra scenes so runtime loads exactly one.
  for (const s of root.listScenes()) if (s !== scene) s.dispose();
  root.setDefaultScene(scene);

  if (!skinned && !animated) {
    await doc.transform(flatten());
    for (const node of root.listNodes()) if (node.getMesh()) clearNodeTransform(node);
  }
  const missingNormals = root.listMeshes().some((m) => m.listPrimitives().some((p) => p.getMode() === 4 && !p.getAttribute('NORMAL')));
  await doc.transform(...(missingNormals ? [normals({ overwrite: false })] : []), prune({ keepLeaves: false }));
  mkdirSync(join(output, '..'), { recursive: true });
  await io.write(output, doc);
  return skinned;
}

function importPolyhaven(src: SourceEntry, rawDir: string): ImportRecord {
  const a = src.acquisition as Extract<SourceEntry['acquisition'], { method: 'polyhaven' }>;
  const isHdri = a.kind === 'hdri';
  const cat = isHdri ? 'environment' : 'materials';
  const files = globSync(isHdri ? '*.hdr' : '*.jpg', { cwd: rawDir }).sort();
  const staged: string[] = [];
  let bytes = 0;
  for (const f of files) {
    const dest = `processed/${cat}/${isHdri ? 'hdri' : slug(a.assetId)}/${f}`;
    mkdirSync(join(P.assets, dest, '..'), { recursive: true });
    const size = statSync(join(rawDir, f)).size;
    if (!existsSync(join(P.assets, dest)) || statSync(join(P.assets, dest)).size !== size) copyFileSync(join(rawDir, f), join(P.assets, dest));
    bytes += size;
    staged.push(dest);
  }
  return {
    id: `${cat}.polyhaven.${slug(a.assetId)}`,
    sourceId: src.id,
    sourceFile: `${src.id}/${files.join(',')}`,
    sourceSha256: sha(files.join()),
    configHash: sha(JSON.stringify(a)),
    kind: isHdri ? 'hdri' : 'texture-set',
    category: cat,
    subcategory: isHdri ? 'hdri' : 'pbr',
    tags: [
      ...slug(a.assetId)
        .split('-')
        .filter((t) => !/^\d+$/.test(t)),
      isHdri ? 'hdri' : 'pbr',
    ],
    name: src.name,
    staged,
    originalBytes: bytes,
    unitScale: 1,
    pivot: 'source',
    skinned: false,
    duplicateOf: null,
    converter: 'copy',
  };
}
