import { z } from 'zod';

export const Vec3 = z.tuple([z.number(), z.number(), z.number()]);
export type Vec3 = z.infer<typeof Vec3>;

export const AssetCategory = z.enum([
  'architecture',
  'furniture',
  'characters',
  'animations',
  'environment',
  'vehicles',
  'animals',
  'props',
  'materials',
  'textures',
  'effects',
]);
export type AssetCategory = z.infer<typeof AssetCategory>;

/* ------------------------------------------------------------------ */
/* Source manifest (authored): assets/manifests/sources.json            */
/* ------------------------------------------------------------------ */

/** Rule mapping archive files to registry categories. First match wins. */
export const ImportRule = z.object({
  match: z.string(), // RegExp source, tested against the file basename without extension
  category: AssetCategory,
  subcategory: z.string(),
  tags: z.array(z.string()).default([]),
  skip: z.boolean().default(false),
});

export const Acquisition = z.discriminatedUnion('method', [
  /** kenney.nl public signed-link flow (same flow as the site's Download button). */
  z.object({ method: z.literal('kenney'), downloadId: z.string().nullable() }),
  /** GitHub repository archive (codeload). */
  z.object({ method: z.literal('github-archive'), repo: z.string(), ref: z.string() }),
  /** Poly Haven public API: https://api.polyhaven.com */
  z.object({
    method: z.literal('polyhaven'),
    assetId: z.string(),
    kind: z.enum(['hdri', 'texture']),
    resolution: z.string(),
    maps: z.array(z.string()).default([]),
  }),
  /** Requires a human (payment, donation dialog, login). User drops the archive in assets/sources/manual/. */
  z.object({ method: z.literal('manual'), expectedFile: z.string(), instructions: z.string() }),
]);

export const SourceEntry = z.object({
  id: z.string().regex(/^[a-z0-9]+\.[a-z0-9-]+$/),
  provider: z.enum(['kenney', 'quaternius', 'kaykit', 'polyhaven', 'other']),
  name: z.string(),
  sourcePage: z.url(),
  license: z.string(), // SPDX id
  licenseEvidence: z.string(), // where the license was verified
  commercialUse: z.boolean(),
  redistributionAllowed: z.boolean(),
  attribution: z.string().nullable(), // null = not required
  category: AssetCategory,
  role: z.enum(['primary-environment', 'primary-characters', 'secondary', 'lighting', 'material']),
  enabled: z.boolean(),
  notes: z.string().default(''),
  acquisition: Acquisition,
  import: z
    .object({
      /** Short pack key used in registry ids: <category>.<key>.<slug> */
      key: z.string().regex(/^[a-z0-9-]+$/),
      /** Path fragment (inside the extracted archive) that holds the files to import. */
      root: z.string(),
      extensions: z.array(z.string()),
      /** Multiply source units to reach meters. Measured, see docs/art-direction.md. */
      unitScale: z.number().positive(),
      pivot: z.enum(['bottom-center', 'source']),
      rules: z.array(ImportRule),
    })
    .optional(),
});
export type SourceEntry = z.infer<typeof SourceEntry>;
export const SourceManifest = z.object({ version: z.literal(1), sources: z.array(SourceEntry) });
export type SourceManifest = z.infer<typeof SourceManifest>;

/* ------------------------------------------------------------------ */
/* Download state (generated): assets/manifests/downloads.json          */
/* ------------------------------------------------------------------ */

export const DownloadStatus = z.enum(['pending', 'discovered', 'downloaded', 'failed', 'manual-required', 'disabled']);
export const DownloadFile = z.object({
  name: z.string(),
  url: z.string().nullable(),
  bytes: z.number(),
  sha256: z.string(),
  expectedMd5: z.string().nullable().optional(),
});
export const DownloadRecord = z.object({
  id: z.string(),
  status: DownloadStatus,
  sourcePageStatus: z.number().nullable(),
  licenseVerified: z.boolean(),
  licenseNote: z.string().nullable(),
  files: z.array(DownloadFile),
  formats: z.array(z.string()),
  extractedTo: z.string().nullable(),
  duplicateOf: z.string().nullable(),
  error: z.string().nullable(),
  updatedAt: z.string(),
});
export type DownloadRecord = z.infer<typeof DownloadRecord>;
export const DownloadState = z.object({ version: z.literal(1), records: z.record(z.string(), DownloadRecord) });
export type DownloadState = z.infer<typeof DownloadState>;

/* ------------------------------------------------------------------ */
/* Asset registry (generated + authored overrides)                      */
/* ------------------------------------------------------------------ */

export const InteractionPoint = z.object({
  id: z.string(),
  action: z.enum(['sit', 'sleep', 'use', 'eat', 'stand', 'look', 'talk']),
  position: Vec3, // local to asset, meters
  rotation: Vec3, // euler radians, facing direction of the actor
  animation: z.string(), // canonical animation name
});
export type InteractionPoint = z.infer<typeof InteractionPoint>;

export const Socket = z.object({ id: z.string(), bone: z.string(), position: Vec3, rotation: Vec3 });

export const Provenance = z.enum(['measured', 'authored', 'source']);

export const RegistryEntry = z.object({
  id: z.string().regex(/^[a-z]+\.[a-z0-9-]+\.[a-z0-9-]+$/),
  version: z.number().int().positive(),
  sourceId: z.string(),
  sourceFile: z.string(),
  category: AssetCategory,
  subcategory: z.string(),
  name: z.string(),
  kind: z.enum(['model', 'character', 'hdri', 'texture-set']),
  model: z.string().nullable(), // path relative to assets/
  files: z.array(z.string()).default([]), // non-model files (textures, hdr)
  thumbnail: z.string().nullable(),
  dimensions: z.object({ width: z.number(), height: z.number(), depth: z.number() }).nullable(),
  bounds: z.object({ min: Vec3, max: Vec3 }).nullable(),
  pivot: z.enum(['bottom-center', 'source']),
  tags: z.array(z.string()),
  collision: z.object({ type: z.enum(['none', 'box']) }),
  interactionPoints: z.array(InteractionPoint),
  sockets: z.array(Socket),
  dependencies: z.array(z.string()), // other asset ids or shared files
  stats: z
    .object({
      originalBytes: z.number(),
      bytes: z.number(),
      triangles: z.number(),
      vertices: z.number(),
      materials: z.number(),
      textures: z.number(),
    })
    .nullable(),
  skeleton: z.object({ rigFamily: z.string(), joints: z.array(z.string()) }).nullable(),
  animations: z.array(z.object({ name: z.string(), duration: z.number(), canonical: z.string().nullable() })),
  validation: z.object({ errors: z.number(), warnings: z.number(), validator: z.string() }).nullable(),
  processing: z.object({ status: z.enum(['processed', 'failed', 'skipped']), profile: z.string(), message: z.string().nullable() }),
  provenance: z.object({ dimensions: Provenance, interactionPoints: Provenance, tags: Provenance }),
  license: z.object({ type: z.string(), source: z.string(), attribution: z.string().nullable() }),
});
export type RegistryEntry = z.infer<typeof RegistryEntry>;

export const Registry = z.object({
  version: z.number().int(),
  generatedAt: z.string(),
  assets: z.array(RegistryEntry),
});
export type Registry = z.infer<typeof Registry>;

/** Authored per-asset metadata merged on top of measured data: configs/assets/overrides.json */
export const AssetOverride = z.object({
  name: z.string().optional(),
  tags: z.array(z.string()).optional(),
  interactionPoints: z.array(InteractionPoint).optional(),
  sockets: z.array(Socket).optional(),
  collision: z.object({ type: z.enum(['none', 'box']) }).optional(),
});
export const AssetOverrides = z.record(z.string(), AssetOverride);

/* ------------------------------------------------------------------ */
/* Characters                                                           */
/* ------------------------------------------------------------------ */

const Hex = z.string().regex(/^#[0-9a-f]{6}$/i);
/**
 * Phase 1 limitation (see docs/characters.md): the primary rig family (Kenney Mini Characters)
 * bakes hair+face into `head-mesh` and clothing+shoes into `body-mesh`, textured from one shared
 * palette atlas. Modularity = body x head x accessories x tints, all on one verified 7-joint skeleton.
 */
export const CharacterAppearance = z.object({
  seed: z.string(),
  registryVersion: z.number().int(),
  bodyId: z.string(), // character asset providing body-mesh (clothes, shoes)
  headId: z.string(), // character asset providing head-mesh (face, hair)
  bodyTint: Hex, // multiplied into body material ('#ffffff' = original)
  headTint: Hex,
  accessoryIds: z.array(z.string()),
  role: z.enum(['resident', 'guard', 'visitor']).default('resident'),
});
export type CharacterAppearance = z.infer<typeof CharacterAppearance>;

/* ------------------------------------------------------------------ */
/* Live events (TikTok boundary)                                        */
/* ------------------------------------------------------------------ */

export const LiveEvent = z.object({
  id: z.string(),
  source: z.string(),
  type: z.string(),
  userId: z.string(),
  username: z.string(),
  timestamp: z.number(),
  payload: z.record(z.string(), z.unknown()),
});
export type LiveEvent = z.infer<typeof LiveEvent>;
