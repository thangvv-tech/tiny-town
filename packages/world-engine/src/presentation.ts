import { z } from 'zod';

const Vec2 = z.tuple([z.number(), z.number()]);

export const CameraConfig = z.object({
  aspect: Vec2,
  elevationDeg: z.number(),
  yawDeg: z.number(),
  distance: z.number(),
  smoothing: z.number(),
  visibleHeight: z.object({ min: z.number(), max: z.number() }),
  views: z.object({
    building: z.object({ padding: z.number() }),
    floor: z.object({ padding: z.number(), widthFraction: z.number() }),
    room: z.object({ padding: z.number() }),
    follow: z.object({ height: z.number() }),
    apartment: z.object({ padding: z.number() }),
    exterior: z.object({ padding: z.number(), extend: z.tuple([z.number(), z.number(), z.number()]) }),
  }),
  bounds: z.object({ min: z.tuple([z.number(), z.number(), z.number()]), max: z.tuple([z.number(), z.number(), z.number()]) }),
  director: z.object({
    shots: z.array(z.object({ mode: z.enum(['building', 'exterior', 'floor', 'apartment', 'room', 'follow']), seconds: z.number(), view: z.enum(['exterior', 'cutaway', 'circulation']).optional() })),
    defaultInPresentation: z.boolean(),
  }),
});
export type CameraConfig = z.infer<typeof CameraConfig>;

export const LightingKeyframe = z.object({
  hour: z.number(),
  sun: z.object({ color: z.string(), intensity: z.number(), elevation: z.number(), azimuth: z.number() }),
  hemi: z.object({ sky: z.string(), ground: z.string(), intensity: z.number() }),
  env: z.number(),
  sky: z.string(),
  horizon: z.string().optional(),
  fog: z.string(),
  interior: z.number(),
  exposure: z.number(),
});
export type LightingKeyframe = z.infer<typeof LightingKeyframe>;

export const LightingConfig = z.object({
  hdri: z.object({ day: z.string(), night: z.string(), studio: z.string() }),
  shadows: z.object({ enabled: z.boolean(), mapSize: z.number() }),
  weather: z.object({
    rainChance: z.number(),
    rainFrom: z.number(),
    rainTo: z.number(),
    rain: z.object({ sunScale: z.number(), fog: z.string(), fogNear: z.number(), fogFar: z.number(), exposure: z.number() }),
  }).optional(),
  keyframes: z.array(LightingKeyframe),
});
export type LightingConfig = z.infer<typeof LightingConfig>;

export const CameraPresentation = z.object({
  aspect: Vec2.optional(),
  elevationDeg: z.number().optional(),
  yawDeg: z.number().optional(),
  distance: z.number().optional(),
  smoothing: z.number().optional(),
  visibleHeight: z.object({ min: z.number().optional(), max: z.number().optional() }).optional(),
  views: z.object({
    building: z.object({ padding: z.number().optional() }).optional(),
    floor: z.object({ padding: z.number().optional(), widthFraction: z.number().optional() }).optional(),
    room: z.object({ padding: z.number().optional() }).optional(),
    follow: z.object({ height: z.number().optional() }).optional(),
    apartment: z.object({ padding: z.number().optional() }).optional(),
    exterior: z.object({ padding: z.number().optional(), extend: z.tuple([z.number(), z.number(), z.number()]).optional() }).optional(),
  }).optional(),
  bounds: z.object({ min: z.tuple([z.number(), z.number(), z.number()]).optional(), max: z.tuple([z.number(), z.number(), z.number()]).optional() }).optional(),
  director: z.object({
    shots: z.array(z.object({ mode: z.enum(['building', 'exterior', 'floor', 'apartment', 'room', 'follow']).optional(), seconds: z.number().optional(), view: z.enum(['exterior', 'cutaway', 'circulation']).optional() })).optional(),
    defaultInPresentation: z.boolean().optional(),
  }).optional(),
});

export const LightingPresentation = z.object({
  hdri: z.object({ day: z.string().optional(), night: z.string().optional(), studio: z.string().optional() }).optional(),
  shadows: z.object({ enabled: z.boolean().optional(), mapSize: z.number().optional() }).optional(),
  weather: z.object({
    rainChance: z.number().optional(),
    rainFrom: z.number().optional(),
    rainTo: z.number().optional(),
    rain: z.object({ sunScale: z.number().optional(), fog: z.string().optional(), fogNear: z.number().optional(), fogFar: z.number().optional(), exposure: z.number().optional() }).optional(),
  }).optional(),
  keyframes: z.array(LightingKeyframe).optional(),
});

export interface WorldPresentationDefaults {
  camera: CameraConfig;
  lighting: LightingConfig;
}

function merge<T>(base: T, override: unknown): T {
  if (override === undefined) return base;
  if (Array.isArray(base) || Array.isArray(override) || !base || !override || typeof base !== 'object' || typeof override !== 'object') return override as T;
  const merged = { ...(base as Record<string, unknown>) };
  for (const [key, value] of Object.entries(override as Record<string, unknown>)) merged[key] = merge(merged[key], value);
  return merged as T;
}

/** Applies optional world presentation overrides. Objects merge recursively; arrays replace defaults. */
export function resolveWorldPresentation(world: { camera?: z.infer<typeof CameraPresentation>; lighting?: z.infer<typeof LightingPresentation> }, defaults: WorldPresentationDefaults): WorldPresentationDefaults {
  return { camera: merge(defaults.camera, world.camera), lighting: merge(defaults.lighting, world.lighting) };
}
