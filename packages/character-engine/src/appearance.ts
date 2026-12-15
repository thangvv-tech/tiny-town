import { CharacterAppearance, createRng, hashString, type AssetRegistry, type RegistryEntry } from '@scene-kit/asset-core';

/** Asset/rig selection belongs to the project config, never the character engine. */
export interface AppearanceConfig {
  rigFamily: string;
  excludeBodyIdSuffixes: string[];
  accessoryTag: string;
  guardAccessoryIdSuffixes: string[];
  bodyTints: string[];
  guardBodyTint: string;
  headTint: string;
  mesh: { body: string; head: string; headBone: string; faceSocket: { y: number; z: number }; accessoryScale?: number };
  residentAccessoryChance?: number; // 0–1; default 0 (guards always get accessory, residents never)
  accessoryTint?: string; // hex color multiplied into all accessory mesh materials
  animations: { idle: string; authoredClips: boolean };
}

export interface CharacterPools {
  bodies: RegistryEntry[];
  heads: RegistryEntry[];
  accessories: RegistryEntry[];
}

export function characterPools(registry: AssetRegistry, config: AppearanceConfig): CharacterPools {
  const rig = registry.rigFamily(config.rigFamily).sort((a, b) => a.id.localeCompare(b.id));
  const civilians = rig.filter((a) => !config.excludeBodyIdSuffixes.some((suffix) => a.id.endsWith(suffix)));
  return {
    bodies: civilians,
    heads: civilians,
    accessories: registry.query({ tags: [config.accessoryTag] }).sort((a, b) => a.id.localeCompare(b.id)),
  };
}

/** Same seed + registry pool + config => identical appearance. */
export function generateAppearance(seed: string, registry: AssetRegistry, role: CharacterAppearance['role'], config: AppearanceConfig): CharacterAppearance {
  const pools = characterPools(registry, config);
  if (!pools.bodies.length) throw new Error(`No characters on rig ${config.rigFamily} in registry v${registry.version}`);
  if (!config.bodyTints.length) throw new Error('Appearance config needs at least one body tint');
  const poolKey = hashString(JSON.stringify([config, ...[...pools.bodies, ...pools.accessories].map((a) => `${a.id}@${a.version}`)]));
  const rng = createRng(`${seed}|${poolKey}`);
  const body = rng.pick(pools.bodies);
  const head = rng.pick(pools.heads);
  const guardAcc = pools.accessories.filter((a) => config.guardAccessoryIdSuffixes.some((suffix) => a.id.endsWith(suffix))).map((a) => a.id);
  const residentChance = config.residentAccessoryChance ?? 0;
  const accessories = role === 'guard' ? guardAcc : rng.next() < residentChance && pools.accessories.length ? [rng.pick(pools.accessories).id] : [];
  return CharacterAppearance.parse({
    seed,
    registryVersion: registry.version,
    bodyId: body.id,
    headId: head.id,
    bodyTint: role === 'guard' ? config.guardBodyTint : rng.pick(config.bodyTints),
    headTint: config.headTint,
    accessoryIds: accessories,
    role,
  });
}

export const serializeAppearance = (a: CharacterAppearance) => JSON.stringify(a);

/** Parses saved appearance and checks referenced assets against the configured rig. */
export function restoreAppearance(json: string, registry: AssetRegistry, config: AppearanceConfig): CharacterAppearance {
  const a = CharacterAppearance.parse(JSON.parse(json));
  for (const id of [a.bodyId, a.headId]) {
    if (registry.get(id).skeleton?.rigFamily !== config.rigFamily) throw new Error(`${id} is not on rig ${config.rigFamily}`);
  }
  for (const id of a.accessoryIds) registry.get(id);
  return a;
}

/** Joint-name + order equality. Bind-pose equality is verified by the asset pipeline (rigFamily). */
export function skeletonsCompatible(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((j, i) => j === b[i]);
}
