import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { sampleLighting, weatherAt, type LightingConfig } from '../apps/game/src/lighting.ts';
import { fitBox } from '../apps/game/src/framing.ts';

const json = (p: string) => JSON.parse(readFileSync(new URL(`../${p}`, import.meta.url), 'utf8'));
const lighting = json('configs/lighting/day-night.json') as LightingConfig;

describe('presentation', () => {
  it('weather is deterministic per day and only rains inside the configured hours', () => {
    const days = Array.from({ length: 40 }, (_, d) => weatherAt(lighting, 'room404-demo', d, 20));
    expect(days).toEqual(Array.from({ length: 40 }, (_, d) => weatherAt(lighting, 'room404-demo', d, 20)));
    expect(days).toContain('rain');
    expect(days).toContain('clear');
    for (let d = 0; d < 40; d++) expect(weatherAt(lighting, 'room404-demo', d, 10)).toBe('clear');
    expect(weatherAt({ ...lighting, weather: undefined }, 'x', 0, 20)).toBe('clear');
  });

  it('day is brighter than night and the sky has a gradient', () => {
    const day = sampleLighting(lighting, 12);
    const night = sampleLighting(lighting, 22);
    expect(day.sunIntensity).toBeGreaterThan(night.sunIntensity * 3);
    expect(night.interior).toBe(1);
    expect(day.sky.getHex()).not.toBe(day.horizon.getHex());
  });

  it('frames the box inside the safe band and shifts it away from the larger overlay', () => {
    const min = [0, 0, 0];
    const max = [14, 15, 6];
    const plain = fitBox(min, max, 9 / 16, 12, 1, -9);
    const safe = fitBox(min, max, 9 / 16, 12, 1, -9, { top: 0.15, bottom: 0.25 });
    expect(safe.height).toBeGreaterThanOrEqual(plain.height);
    expect(safe.target.y).toBeLessThan(plain.target.y); // camera aims lower => content rises above the bottom overlay
    // Projected box height fits in the usable 60 %.
    const el = (12 * Math.PI) / 180;
    const yaw = (9 * Math.PI) / 180;
    const projH = 15 * Math.cos(el) + (6 * Math.cos(yaw) + 14 * Math.sin(yaw)) * Math.sin(el);
    expect(projH).toBeLessThanOrEqual(safe.height * 0.6 + 1e-9);
  });

  it('presentation configs are well-formed', () => {
    const live = json('configs/presentation/live.json');
    const [w, h] = live.reference;
    expect(live.safeZones.top + live.safeZones.bottom).toBeLessThan(h / 2);
    expect(live.safeZones.left + live.safeZones.right).toBeLessThan(w / 2);
    expect(live.cameraSafe.top + live.cameraSafe.bottom).toBeLessThan(0.6);
    expect(live.onboarding.length).toBeGreaterThan(0);
    for (const v of Object.values(json('configs/art/palette.json').materials)) expect(v).toMatch(/^#[0-9a-f]{6}$/i);
  });
});
