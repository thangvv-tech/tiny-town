import { describe, expect, it } from 'vitest';
import { CameraConfig, LightingConfig, resolveWorldPresentation, WorldConfig } from '@scene-kit/world-engine';
import camera from '../configs/cameras/default.json';
import lighting from '../configs/lighting/day-night.json';
import { loadWorld } from './helpers.ts';

const defaults = { camera: CameraConfig.parse(camera), lighting: LightingConfig.parse(lighting) };

describe('world presentation', () => {
  it('deep merges objects and replaces arrays', () => {
    const resolved = resolveWorldPresentation({
      camera: { distance: 72, views: { building: { padding: 1.2 } } },
      lighting: { keyframes: [defaults.lighting.keyframes[0]!] },
    }, defaults);
    expect(resolved.camera.elevationDeg).toBe(defaults.camera.elevationDeg);
    expect(resolved.camera.views.building.padding).toBe(1.2);
    expect(resolved.camera.views.exterior).toEqual(defaults.camera.views.exterior);
    expect(resolved.lighting.keyframes).toEqual([defaults.lighting.keyframes[0]!]);
  });

  it('keeps KTT defaults and changes Sông Việt presentation', () => {
    const ktt = resolveWorldPresentation(WorldConfig.parse(loadWorld('ktt-404')), defaults);
    const song = resolveWorldPresentation(WorldConfig.parse(loadWorld('song-viet-court')), defaults);
    expect(ktt).toEqual(defaults);
    expect(song).not.toEqual(defaults);
    expect(song.camera.distance).not.toBe(defaults.camera.distance);
    expect(song.lighting.keyframes).not.toEqual(defaults.lighting.keyframes);
  });
});
