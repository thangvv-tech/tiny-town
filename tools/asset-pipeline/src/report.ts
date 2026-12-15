import { copyFileSync, existsSync, globSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { AssetOverrides, Registry, type RegistryEntry, type SourceEntry } from '@scene-kit/asset-core';
import { canonicalFor } from '@scene-kit/character-engine';
import { loadSources, loadState } from './acquire.ts';
import { getIO } from './gltf.ts';
import { loadImports } from './importer.ts';
import { loadOptimized } from './optimize.ts';
import { thumbPath } from './thumbnails.ts';
import type { ValidationRecord } from './validate.ts';
import { P, dirSize, log, mb, readJson, writeJson } from './util.ts';

/** Rig family: identical joint names/order and inverse bind matrices against a configured reference. */
type RigFamily = { id: string; reference: string; tolerance: number };

async function rigSignature(staged: string): Promise<{ joints: string[]; ibm: number[] } | null> {
  const doc = await (await getIO()).read(join(P.assets, staged));
  const skins = doc.getRoot().listSkins();
  if (!skins.length) return null;
  return {
    joints: skins[0]!.listJoints().map((j) => j.getName()),
    ibm: skins.flatMap((s) => Array.from(s.getInverseBindMatrices()?.getArray() ?? [])),
  };
}

export function sameRig(a: { joints: string[]; ibm: number[] }, b: { joints: string[]; ibm: number[] }, tolerance = 0.005): { ok: boolean; maxDelta: number } {
  if (a.joints.join() !== b.joints.join() || a.ibm.length !== b.ibm.length) return { ok: false, maxDelta: Infinity };
  const maxDelta = a.ibm.reduce((m, v, i) => Math.max(m, Math.abs(v - b.ibm[i]!)), 0);
  return { ok: maxDelta <= tolerance, maxDelta };
}

function licenseFor(src: SourceEntry) {
  return { type: src.license, source: src.sourcePage, attribution: src.attribution };
}

export async function report() {
  const sources = new Map(loadSources().map((s) => [s.id, s]));
  const state = loadState();
  const imports = loadImports();
  const optimized = loadOptimized();
  const validation = readJson<Record<string, ValidationRecord>>(join(P.manifests, 'validation.json'), {});
  const overrides = AssetOverrides.parse(readJson(P.overrides, {}));
  const prevPath = join(P.manifests, 'registry.json');
  const prev = existsSync(prevPath) ? Registry.parse(readJson(prevPath)) : null;
  const prevById = new Map(prev?.assets.map((a) => [a.id, a]));

  const families = readJson<{ families: RigFamily[] }>(join(P.root, 'configs/assets/rigs.json')).families;
  const refs = await Promise.all(families.map(async (family) => ({ family, signature: await rigSignature(family.reference).catch(() => null) })));
  const assets: RegistryEntry[] = [];
  for (const imp of Object.values(imports).sort((a, b) => a.id.localeCompare(b.id))) {
    const src = sources.get(imp.sourceId)!;
    const opt = optimized[imp.id];
    const val = validation[imp.id];
    const ov = overrides[imp.id] ?? {};
    let skeleton: RegistryEntry['skeleton'] = null;
    if (imp.skinned) {
      const sig = await rigSignature(imp.staged[0]!);
      if (sig) {
        const matched = refs.find(({ family, signature }) => signature && sameRig(signature, sig, family.tolerance).ok);
        skeleton = { rigFamily: matched?.family.id ?? 'unverified', joints: sig.joints };
        if (!matched) log(`rig mismatch ${imp.id}: no matching configured family`);
      }
    }
    const s = opt?.stats;
    const dims = s
      ? {
          width: +(s.bounds.max[0] - s.bounds.min[0]).toFixed(3),
          height: +(s.bounds.max[1] - s.bounds.min[1]).toFixed(3),
          depth: +(s.bounds.max[2] - s.bounds.min[2]).toFixed(3),
        }
      : null;
    const thumb = existsSync(join(P.assets, thumbPath(imp.id))) ? thumbPath(imp.id) : null;
    const isModel = imp.kind === 'model' || imp.kind === 'character';
    const entry: RegistryEntry = {
      id: imp.id,
      version: 1,
      sourceId: imp.sourceId,
      sourceFile: imp.sourceFile,
      category: imp.category as RegistryEntry['category'],
      subcategory: imp.subcategory,
      name: ov.name ?? imp.name,
      kind: imp.kind,
      model: isModel ? (opt?.output ?? null) : null,
      files: isModel ? [] : imp.staged,
      thumbnail: thumb,
      dimensions: dims,
      bounds: s ? { min: s.bounds.min, max: s.bounds.max } : null,
      pivot: imp.pivot,
      tags: ov.tags ?? imp.tags,
      collision: ov.collision ?? { type: ['furniture', 'architecture', 'vehicles'].includes(imp.category) ? 'box' : 'none' },
      interactionPoints: ov.interactionPoints ?? [],
      sockets: ov.sockets ?? (imp.category === 'characters' ? [{ id: 'head', bone: 'head', position: [0, 0, 0], rotation: [0, 0, 0] }] : []),
      dependencies: imp.kind === 'texture-set' ? imp.staged : [],
      stats: s
        ? { originalBytes: imp.originalBytes, bytes: opt.bytes, triangles: s.triangles, vertices: s.vertices, materials: s.materials, textures: s.textures }
        : null,
      skeleton,
      animations: (s?.animations ?? []).map((a) => ({ ...a, canonical: canonicalFor(a.name) })),
      validation: val ? { errors: val.errors, warnings: val.warnings, validator: `Khronos glTF-Validator ${val.validator}` } : null,
      processing: isModel
        ? opt
          ? {
              status: 'processed',
              profile: opt.profile,
              message: opt.budget?.status === 'over' ? `over triangle budget (${s!.triangles} > ${opt.budget.max})` : null,
            }
          : { status: 'failed', profile: 'standard', message: 'not optimized' }
        : { status: 'processed', profile: 'copy', message: null },
      provenance: {
        dimensions: s ? 'measured' : 'source',
        interactionPoints: ov.interactionPoints ? 'authored' : 'source',
        tags: ov.tags ? 'authored' : 'source',
      },
      license: licenseFor(src),
    };
    // Per-asset versioning: bump when anything except the version itself changes.
    const old = prevById.get(entry.id);
    if (old) entry.version = JSON.stringify({ ...old, version: 0 }) === JSON.stringify({ ...entry, version: 0 }) ? old.version : old.version + 1;
    assets.push(entry);
  }
  const changed = !prev || JSON.stringify(prev.assets) !== JSON.stringify(assets);
  const registry = Registry.parse({
    version: changed ? (prev?.version ?? 0) + 1 : prev!.version,
    generatedAt: changed ? new Date().toISOString() : prev!.generatedAt,
    assets,
  });
  writeJson(prevPath, registry);

  writeLicenses([...sources.values()], state.records);
  const pending = [...sources.values()]
    .filter((s) => ['manual-required', 'failed'].includes(state.records[s.id]?.status ?? ''))
    .map((s) => ({
      id: s.id,
      name: s.name,
      sourcePage: s.sourcePage,
      license: s.license,
      status: state.records[s.id]!.status,
      reason: s.acquisition.method === 'manual' ? s.acquisition.instructions : state.records[s.id]!.error,
    }));
  writeJson(join(P.manifests, 'pending-assets.json'), { pending });
  await writeMarkdown(registry, pending.length);
  log(`registry v${registry.version}: ${assets.length} assets (${changed ? 'changed' : 'unchanged'}); pending manual: ${pending.length}`);
}

function writeLicenses(sources: SourceEntry[], records: ReturnType<typeof loadState>['records']) {
  mkdirSync(P.licenses, { recursive: true });
  const rows: string[] = [];
  for (const s of sources) {
    const rec = records[s.id];
    const lic = globSync('**/{License,LICENSE}*.txt', { cwd: join(P.raw, s.id) })[0];
    if (lic) copyFileSync(join(P.raw, s.id, lic), join(P.licenses, `${s.id}.txt`));
    rows.push(
      `| ${s.id} | ${s.name} | ${s.license} | ${s.commercialUse ? 'yes' : 'no'} | ${s.redistributionAllowed ? 'yes' : 'no'} | ${s.attribution ?? 'not required (credit appreciated)'} | ${rec?.status ?? 'unknown'} | ${rec?.files.map((f) => f.sha256.slice(0, 16)).join('<br>') ?? ''} | ${s.sourcePage} |`,
    );
  }
  writeFileSync(
    join(P.licenses, 'ATTRIBUTION.md'),
    `# Third-party asset licenses\n\nGenerated by \`pnpm assets:report\`. License texts shipped by each pack are copied next to this file as \`<sourceId>.txt\`.\n\n| Source | Name | License | Commercial | Redistribute | Attribution | Status | SHA-256 (prefix) | Source page |\n|---|---|---|---|---|---|---|---|---|\n${rows.join('\n')}\n\nCredits (voluntary under CC0): Kenney (www.kenney.nl), Kay Lousberg (www.kaylousberg.com), Poly Haven (polyhaven.com) and its authors, Quaternius (quaternius.com).\n`,
  );
}

async function writeMarkdown(reg: ReturnType<typeof Registry.parse>, pendingCount: number) {
  const bySource = new Map<string, RegistryEntry[]>();
  for (const a of reg.assets) bySource.set(a.sourceId, [...(bySource.get(a.sourceId) ?? []), a]);
  const lines = [
    '# Asset processing report',
    '',
    `Generated by \`pnpm assets:report\` - registry v${reg.version}, ${reg.assets.length} assets.`,
    '',
    '## Disk usage',
    '',
    '| Folder | Size |',
    '|---|---|',
  ];
  for (const d of ['sources', 'raw', 'staging', 'processed', 'thumbnails']) lines.push(`| assets/${d} | ${mb(await dirSize(join(P.assets, d)))} |`);
  lines.push(
    '',
    '## Per source',
    '',
    '| Source | Assets | Original | Optimized | Triangles | Validation errors / warnings | Over budget |',
    '|---|---|---|---|---|---|---|',
  );
  for (const [id, list] of bySource) {
    const sum = (f: (a: RegistryEntry) => number) => list.reduce((n, a) => n + f(a), 0);
    lines.push(
      `| ${id} | ${list.length} | ${mb(sum((a) => a.stats?.originalBytes ?? 0))} | ${mb(sum((a) => a.stats?.bytes ?? 0))} | ${sum((a) => a.stats?.triangles ?? 0)} | ${sum((a) => a.validation?.errors ?? 0)} / ${sum((a) => a.validation?.warnings ?? 0)} | ${list.filter((a) => a.processing.message?.startsWith('over')).length} |`,
    );
  }
  const chars = reg.assets.filter((a) => a.kind === 'character');
  lines.push('', '## Characters and rigs', '', '| Asset | Rig family | Joints | Clips | Triangles |', '|---|---|---|---|---|');
  for (const c of chars) lines.push(`| ${c.id} | ${c.skeleton?.rigFamily} | ${c.skeleton?.joints.length} | ${c.animations.length} | ${c.stats?.triangles} |`);
  lines.push('', '## Over triangle budget (kept as-is, see docs/art-direction.md)', '');
  for (const a of reg.assets.filter((x) => x.processing.message?.startsWith('over'))) lines.push(`- ${a.id}: ${a.processing.message}`);
  lines.push('', '## Missing / pending', '', `- Pending manual sources: ${pendingCount} (see assets/manifests/pending-assets.json)`);
  const failed = reg.assets.filter((a) => a.processing.status !== 'processed');
  lines.push(`- Failed processing: ${failed.length}${failed.map((a) => `\n  - ${a.id}`).join('')}`);
  lines.push(`- Missing thumbnails: ${reg.assets.filter((a) => !a.thumbnail).length}`);
  mkdirSync(join(P.root, 'docs'), { recursive: true });
  writeFileSync(join(P.root, 'docs/asset-report.md'), lines.join('\n') + '\n');
}
