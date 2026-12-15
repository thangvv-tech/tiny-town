import { Color } from 'three';
import { hashString } from '@scene-kit/asset-core';

export interface LightKey {
  hour: number;
  sun: { color: string; intensity: number; elevation: number; azimuth: number };
  hemi: { sky: string; ground: string; intensity: number };
  env: number;
  sky: string;
  horizon?: string;
  fog: string;
  interior: number;
  exposure: number;
}
export interface LightingConfig {
  hdri: { day: string; night: string; studio: string };
  shadows: { enabled: boolean; mapSize: number };
  weather?: {
    rainChance: number; // probability a given game day has an evening shower
    rainFrom: number;
    rainTo: number;
    rain: { sunScale: number; fog: string; fogNear: number; fogFar: number; exposure: number };
  };
  keyframes: LightKey[];
}

export type Weather = 'clear' | 'rain';

/** Deterministic weather: a seeded roll per game day decides whether it rains within the configured hours. */
export function weatherAt(cfg: LightingConfig, seed: string, day: number, hour: number): Weather {
  const w = cfg.weather;
  if (!w) return 'clear';
  const roll = (hashString(`${seed}:day:${day}`) % 10_000) / 10_000;
  return roll < w.rainChance && hour >= w.rainFrom && hour < w.rainTo ? 'rain' : 'clear';
}

export interface LightSample {
  sunColor: Color;
  sunIntensity: number;
  sunDir: [number, number, number];
  hemiSky: Color;
  hemiGround: Color;
  hemiIntensity: number;
  env: number;
  sky: Color;
  horizon: Color;
  fog: Color;
  interior: number;
  exposure: number;
  night: number; // 0 day .. 1 night (continuous)
  sunElevation: number; // degrees
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const mix = (a: string, b: string, t: number) => new Color(a).lerp(new Color(b), t);

const sorted = new WeakMap<LightingConfig, LightKey[]>();
/** Smoothstep easing between keys: no visible kinks when a segment starts/ends. */
const ease = (t: number) => t * t * (3 - 2 * t);

/** Interpolates the day/night keyframes at a given hour (wraps around midnight). Continuous in every channel. */
export function sampleLighting(cfg: LightingConfig, hour: number): LightSample {
  let keys = sorted.get(cfg);
  if (!keys) sorted.set(cfg, (keys = [...cfg.keyframes].sort((a, b) => a.hour - b.hour)));
  const h = ((hour % 24) + 24) % 24;
  let i = keys.findIndex((k) => k.hour > h);
  if (i === -1) i = 0;
  const b = keys[i]!;
  const a = keys[(i - 1 + keys.length) % keys.length]!;
  const span = (b.hour - a.hour + 24) % 24 || 24;
  const t = ease(((h - a.hour + 24) % 24) / span);
  const el = (lerp(a.sun.elevation, b.sun.elevation, t) * Math.PI) / 180;
  const az = (lerp(a.sun.azimuth, b.sun.azimuth, t) * Math.PI) / 180;
  const interior = lerp(a.interior, b.interior, t);
  return {
    sunColor: mix(a.sun.color, b.sun.color, t),
    sunIntensity: lerp(a.sun.intensity, b.sun.intensity, t),
    sunDir: [Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)],
    hemiSky: mix(a.hemi.sky, b.hemi.sky, t),
    hemiGround: mix(a.hemi.ground, b.hemi.ground, t),
    hemiIntensity: lerp(a.hemi.intensity, b.hemi.intensity, t),
    env: lerp(a.env, b.env, t),
    sky: mix(a.sky, b.sky, t),
    horizon: mix(a.horizon ?? a.fog, b.horizon ?? b.fog, t),
    fog: mix(a.fog, b.fog, t),
    interior,
    exposure: lerp(a.exposure, b.exposure, t),
    sunElevation: lerp(a.sun.elevation, b.sun.elevation, t),
    night: interior,
  };
}
