import { AssetRegistry } from '@scene-kit/asset-core';
import { ApartmentTemplate, buildWorld, instantiatePrefabWorld, type WorldLayout } from '@scene-kit/world-engine';
import { Simulation, type ResidentDef } from '@scene-kit/simulation-engine';
import { assetUrl, setMaterialPalette } from '@scene-kit/character-engine/three';
import palette from '../../../configs/art/palette.json';
import gameConfig from '../../../configs/game.json';
import ktt404 from '../../../configs/worlds/ktt-404.json';
import appearanceConfig from '../../../configs/characters/appearance.json';
import routinesConfig from '../../../configs/characters/routines.json';
import lightingConfig from '../../../configs/lighting/day-night.json';
import cameraConfig from '../../../configs/cameras/default.json';
import liveConfig from '../../../configs/presentation/live.json';
import type { LightingConfig } from './lighting.ts';

export interface GameWorld {
  registry: AssetRegistry;
  layout: WorldLayout;
  sim: Simulation;
  lighting: LightingConfig;
  camera: typeof cameraConfig;
  live: typeof liveConfig;
  art: typeof palette;
  presentation: typeof gameConfig;
  appearance: typeof appearanceConfig;
}

const worlds = import.meta.glob<{ default: unknown }>('../../../configs/worlds/*.json', { eager: true });
const residentFiles = import.meta.glob<{ default: { residents: ResidentDef[] } }>('../../../configs/characters/residents*.json', { eager: true });
/** World config chosen by configs/game.json (or ?world=<id>). */
function worldConfig(): unknown {
  const id = new URLSearchParams(location.search).get('world') ?? gameConfig.world;
  const hit = Object.entries(worlds).find(([path]) => path.endsWith(`/${id}.json`));
  if (!hit) throw new Error(`world config ${id} not found in configs/worlds`);
  return hit[1].default;
}

export async function loadGameWorld(seed: string, startHour: number): Promise<GameWorld> {
  setMaterialPalette(palette.materials);
  const res = await fetch(assetUrl('manifests/registry.json'));
  if (!res.ok) throw new Error('Asset registry missing - run `pnpm assets:all` first.');
  const registry = new AssetRegistry(await res.json());
  const prefabId = new URLSearchParams(location.search).get('prefab');
  let layout: WorldLayout;
  let residents: ResidentDef[] | undefined;
  if (prefabId) {
    const response = await fetch(`/api/prefabs/${encodeURIComponent(prefabId)}`);
    if (!response.ok) throw new Error(`Prefab ${prefabId} could not be loaded (${response.status})`);
    const { prefab } = await response.json();
    const template = ApartmentTemplate.parse(prefab);
    layout = instantiatePrefabWorld(template, registry, { id: `prefab-${prefabId}`, apartmentId: 'preview-apartment', x: 10, z: 20, props: ktt404.props }).layout;
    // editor-circulation is the shared corridor room instantiatePrefabWorld adds at the entrance
    const hasCirculation = layout.rooms.some((r) => r.id === 'editor-circulation');
    residents = [
      { id: 'preview-resident', name: 'Cư dân thử nghiệm', seed: 'preview-resident', role: 'resident', home: 'preview-apartment', control: 'ai' },
      ...(hasCirculation ? [{ id: 'preview-visitor', name: 'Khách thăm', seed: 'preview-visitor', role: 'visitor' as const, home: 'editor-circulation', control: 'ai' as const }] : []),
    ];
  } else {
    layout = buildWorld(worldConfig(), registry);
    const residentFile = gameConfig.residents[layout.config.id as keyof typeof gameConfig.residents];
    if (!residentFile) throw new Error(`No residents file configured for world ${layout.config.id}`);
    residents = Object.entries(residentFiles).find(([path]) => path.endsWith(`/${residentFile}.json`))?.[1].default.residents;
    if (!residents) throw new Error(`Residents config ${residentFile} not found`);
  }
  const sim = new Simulation(layout, residents, { seed, startHour, minutesPerSecond: 1, routines: routinesConfig });
  return {
    registry,
    layout,
    sim,
    lighting: lightingConfig as LightingConfig,
    camera: cameraConfig,
    live: liveConfig,
    art: palette,
    presentation: gameConfig,
    appearance: appearanceConfig,
  };
}
