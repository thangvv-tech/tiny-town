import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { EXTMeshoptCompression } from '@gltf-transform/extensions';
import { dedup, meshopt, prune, resample, simplify, textureCompress, weld } from '@gltf-transform/functions';
import sharp from 'sharp';
import { loadImports } from './importer.ts';
import { MeshoptEncoder, MeshoptSimplifier, docStats, getIO, readDoc, type DocStats } from './gltf.ts';
import { P, log, readJson, writeJson } from './util.ts';

export type Profile = 'preview' | 'standard' | 'high';

/** Initial triangle budgets (warn only; never enforced destructively). */
export const TRIANGLE_BUDGETS: Record<string, [number, number]> = {
  props: [100, 1000],
  furniture: [300, 3000],
  architecture: [100, 2000],
  characters: [2000, 10000],
  environment: [200, 5000],
  vehicles: [200, 5000],
};

export interface OptimizeRecord {
  id: string;
  profile: Profile;
  inputSha256: string;
  output: string; // relative to assets/
  originalBytes: number;
  bytes: number;
  stats: DocStats;
  budget: { min: number; max: number; status: 'ok' | 'under' | 'over' } | null;
}

const statePath = (profile: Profile) => join(P.manifests, profile === 'standard' ? 'optimize.json' : `optimize-${profile}.json`);
export const loadOptimized = (profile: Profile = 'standard'): Record<string, OptimizeRecord> => readJson(statePath(profile), {});

export function outputPath(category: string, file: string, profile: Profile) {
  return profile === 'standard' ? `processed/${category}/${file}` : `processed/_profiles/${profile}/${category}/${file}`;
}

export async function optimizeAll(opts: { only?: string; profile?: string } = {}) {
  const profile = (opts.profile ?? 'standard') as Profile;
  if (!['preview', 'standard', 'high'].includes(profile)) throw new Error(`Unknown profile ${profile}`);
  const io = await getIO();
  const prev = loadOptimized(profile);
  const next: Record<string, OptimizeRecord> = {};
  let done = 0;

  for (const rec of Object.values(loadImports())) {
    if (rec.kind === 'hdri' || rec.kind === 'texture-set') continue;
    if (opts.only && rec.sourceId !== opts.only) {
      if (prev[rec.id]) next[rec.id] = prev[rec.id]!;
      continue;
    }
    const staged = join(P.assets, rec.staged[0]!);
    const inputSha256 = createHash('sha256').update(readFileSync(staged)).digest('hex') + profile;
    const output = outputPath(rec.category, rec.staged[0]!.split('/').pop()!, profile);
    const old = prev[rec.id];
    if (old && old.inputSha256 === inputSha256 && existsSync(join(P.assets, output))) {
      next[rec.id] = old;
      continue;
    }
    const doc = await readDoc(staged);
    const animated = doc.getRoot().listAnimations().length > 0;
    const transforms = [dedup(), prune()];
    if (animated) transforms.push(resample());
    if (!rec.skinned) transforms.push(weld());
    if (profile === 'preview') {
      if (!rec.skinned) transforms.push(simplify({ simplifier: MeshoptSimplifier, ratio: 0.5, error: 0.01 }));
      transforms.push(textureCompress({ encoder: sharp, resize: [256, 256] }));
    }
    if (profile !== 'high') {
      // Static meshes: quantize + meshopt. Skinned meshes: meshopt buffer compression only, no quantization,
      // so joint/weight data and bind poses are bit-exact.
      if (!rec.skinned) transforms.push(meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
    }
    await doc.transform(...transforms);
    if (profile !== 'high' && rec.skinned) {
      doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
    }
    mkdirSync(join(P.assets, output, '..'), { recursive: true });
    await io.write(join(P.assets, output), doc);

    const stats = docStats(doc);
    const range = TRIANGLE_BUDGETS[rec.category];
    next[rec.id] = {
      id: rec.id,
      profile,
      inputSha256,
      output,
      originalBytes: rec.originalBytes,
      bytes: statSync(join(P.assets, output)).size,
      stats,
      budget: range ? { min: range[0], max: range[1], status: stats.triangles > range[1] ? 'over' : stats.triangles < range[0] ? 'under' : 'ok' } : null,
    };
    done++;
  }
  writeJson(statePath(profile), next);
  log(`optimize[${profile}]: ${Object.keys(next).length} assets (${done} (re)optimized)`);
}
