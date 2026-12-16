import { AssetRegistry } from '@scene-kit/asset-core';
import {
  ApartmentTemplate,
  buildWorld,
  instantiatePrefabWorld,
  prepareWorldDraft,
  resolveWorldPresentation,
  CameraConfig,
  LightingConfig,
  type WorldConfig,
  type WorldLayout,
} from '@scene-kit/world-engine';
import { Simulation, type ResidentDef } from '@scene-kit/simulation-engine';
import { assetUrl, setMaterialPalette } from '@scene-kit/character-engine/three';
import palette from '../../../configs/art/palette.json';
import gameConfig from '../../../configs/game.json';
import appearanceConfig from '../../../configs/characters/appearance.json';
import routinesConfig from '../../../configs/characters/routines.json';
import sharedProps from '../../../configs/props.json';
import lightingConfig from '../../../configs/lighting/day-night.json';
import cameraConfig from '../../../configs/cameras/default.json';
import liveConfig from '../../../configs/presentation/live.json';

export interface GameWorld {
  registry: AssetRegistry;
  layout: WorldLayout;
  sim: Simulation;
  lighting: LightingConfig;
  camera: CameraConfig;
  live: typeof liveConfig;
  art: typeof palette;
  presentation: typeof gameConfig;
  appearance: typeof appearanceConfig;
}

const worlds = import.meta.glob<{ default: unknown }>('../../../configs/worlds/*.json', { eager: true });
const residentFiles = import.meta.glob<{ default: { residents: ResidentDef[] } }>('../../../configs/characters/residents*.json', { eager: true });
const routineFiles = import.meta.glob<{ default: unknown }>('../../../configs/characters/routines*.json', { eager: true });
/** World config chosen by configs/game.json (or ?world=<id>). */
function worldConfig(): unknown | null {
  const id = new URLSearchParams(location.search).get('world') ?? gameConfig.world;
  const hit = Object.entries(worlds).find(([path]) => path.endsWith(`/${id}.json`)) ?? Object.entries(worlds)[0];
  return hit?.[1].default ?? null;
}

export async function loadGameWorld(seed: string, startHour: number): Promise<GameWorld> {
  setMaterialPalette(palette.materials);
  const res = await fetch(assetUrl('manifests/registry.json'));
  if (!res.ok) throw new Error('Asset registry missing - run `pnpm assets:all` first.');
  const registry = new AssetRegistry(await res.json());
  const prefabId = new URLSearchParams(location.search).get('prefab');
  const config = worldConfig();
  if (!config) throw new Error('No worlds available. Create configs/worlds/<id>.json in Asset Studio.');
  let layout: WorldLayout;
  let residents: ResidentDef[] | undefined;
  if (prefabId) {
    const response = await fetch(`/api/prefabs/${encodeURIComponent(prefabId)}`);
    if (!response.ok) throw new Error(`Prefab ${prefabId} could not be loaded (${response.status})`);
    const { prefab } = await response.json();
    const template = ApartmentTemplate.parse(prefab);
    layout = instantiatePrefabWorld(template, registry, {
      id: `prefab-${prefabId}`,
      apartmentId: 'preview-apartment',
      x: 10,
      z: 20,
      props: (config as Pick<WorldConfig, 'props'>).props,
    }).layout;
    // editor-circulation is the shared corridor room instantiatePrefabWorld adds at the entrance
    const hasCirculation = layout.rooms.some((r) => r.id === 'editor-circulation');
    residents = [
      { id: 'preview-resident', name: 'Cư dân thử nghiệm', seed: 'preview-resident', role: 'resident', home: 'preview-apartment', control: 'ai' },
      ...(hasCirculation
        ? [{ id: 'preview-visitor', name: 'Khách thăm', seed: 'preview-visitor', role: 'visitor' as const, home: 'editor-circulation', control: 'ai' as const }]
        : []),
    ];
  } else {
    const draftId = new URLSearchParams(location.search).get('worldDraft');
    let selectedConfig: unknown = config;
    if (draftId) {
      const response = await fetch(`/api/world-drafts/${encodeURIComponent(draftId)}`);
      if (!response.ok) throw new Error(`World draft ${draftId} could not be loaded (${response.status})`);
      selectedConfig = (await response.json()).world;
    }
    const sourceId = draftId ? (selectedConfig as { id: string }).id : null;
    layout = buildWorld(draftId ? prepareWorldDraft(selectedConfig, registry) : selectedConfig, registry, { props: sharedProps });
    const worldId = sourceId ?? layout.config.id;
    const residentFile = `residents-${worldId}`;
    residents =
      Object.entries(residentFiles).find(([path]) => path.endsWith(`/${residentFile}.json`))?.[1].default.residents ??
      Object.entries(residentFiles).find(([path]) => path.endsWith(`/${gameConfig.residents[worldId as keyof typeof gameConfig.residents]}.json`))?.[1].default
        .residents ??
      [];
  }
  const routineFile = `routines-${layout.config.id}`;
  const routines = Object.entries(routineFiles).find(([path]) => path.endsWith(`/${routineFile}.json`))?.[1].default ?? { activities: {}, schedules: {} };
  const sim = new Simulation(layout, residents, { seed, startHour, minutesPerSecond: 1, routines });
  const presentation = resolveWorldPresentation(layout.config, { camera: CameraConfig.parse(cameraConfig), lighting: LightingConfig.parse(lightingConfig) });
  return {
    registry,
    layout,
    sim,
    lighting: presentation.lighting,
    camera: presentation.camera,
    live: liveConfig,
    art: palette,
    presentation: gameConfig,
    appearance: appearanceConfig,
  };
}
