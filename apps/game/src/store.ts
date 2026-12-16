import { create } from 'zustand';
import type { Weather } from './lighting.ts';

export type CameraMode = 'auto' | 'building' | 'exterior' | 'floor' | 'apartment' | 'room' | 'follow' | 'debug';
/** Rendering view: full facade, front cutaway, or cutaway + circulation overlay (doors, stairs, anchors). */
export type ViewMode = 'exterior' | 'cutaway' | 'circulation';

import qualityConfig from '../../../configs/presentation/quality.json';

export type Quality = 'low' | 'medium' | 'high';
export interface QualityPreset {
  dpr: number;
  shadowMap: number;
  shadowEvery: number;
  msaa: number;
  ao: boolean;
  bloom: boolean;
  env: boolean;
  lights: number;
  fpsCap: number;
  effects: boolean;
}
/** Graphics presets from configs/presentation/quality.json; `high` is the only one with GTAO. */
export const QUALITY = qualityConfig.presets as Record<Quality, QualityPreset>;
export const AUTO_QUALITY = qualityConfig.auto as { start: Quality; lowerBelowFps: number; raiseAboveFps: number; minDpr: number };

export interface UiState {
  presentation: boolean; // OBS mode: no editor UI
  cameraMode: CameraMode;
  focusFloor: string | null;
  focusRoom: string | null;
  focusApartment: string | null;
  isolate: boolean;
  topdown: boolean;
  lowWalls: boolean;
  view: ViewMode;
  followAgent: string | null;
  showNav: boolean;
  hourOverride: number | null;
  liveEnabled: boolean;
  quality: Quality;
  /** Auto: preset follows measured FPS (default). Off when the operator or URL picks a preset. */
  autoQuality: boolean;
  weatherOverride: Weather | null;
  selectedRoom: string | null;
  server: 'connecting' | 'online' | 'offline';
  safeFrame: boolean; // operator: show the 9:16 LIVE frame over the viewport
  /** Cinematic event camera: overrides presentation shots until `until` (performance.now ms). */
  eventShot: { mode: 'follow' | 'building'; agent: string | null; until: number; caption: string } | null;
  feed: string[];
  set: (p: Partial<UiState>) => void;
  log: (line: string) => void;
}

const params = new URLSearchParams(location.search);
const visual = params.get('visual') === '1';

export const useUi = create<UiState>((set) => ({
  presentation: params.get('mode') === 'obs',
  // OBS mode defaults to the auto director; editor defaults to the full-building view.
  cameraMode: (params.get('camera') as CameraMode) ?? (visual ? 'building' : params.get('mode') === 'obs' ? 'auto' : 'building'),
  focusFloor: params.get('floor'),
  focusRoom: params.get('room'),
  focusApartment: params.get('apartment') ? (params.get('apartment')!.startsWith('apt-') ? params.get('apartment') : `apt-${params.get('apartment')}`) : null,
  isolate: params.has('isolate'),
  topdown: params.has('topdown'),
  lowWalls: params.get('wallheight') === 'low',
  view: (['exterior', 'cutaway', 'circulation'] as const).find((v) => v === params.get('view')) ?? 'cutaway',
  followAgent: params.get('follow'),
  showNav: params.has('nav'),
  hourOverride: params.has('hour') ? Number(params.get('hour')) : null,
  liveEnabled: params.get('live') !== 'off',
  quality: visual ? 'medium' : (['low', 'medium', 'high'] as const).find((q) => q === params.get('quality')) ?? AUTO_QUALITY.start,
  autoQuality: !visual && !['low', 'medium', 'high'].includes(params.get('quality') ?? ''),
  weatherOverride: visual ? 'clear' : params.get('weather') === 'rain' || params.get('weather') === 'clear' ? (params.get('weather') as Weather) : null,
  selectedRoom: null,
  server: 'connecting',
  safeFrame: false,
  eventShot: null,
  feed: [],
  set: (p) => set(p),
  log: (line) => set((s) => ({ feed: [line, ...s.feed].slice(0, 30) })),
}));
