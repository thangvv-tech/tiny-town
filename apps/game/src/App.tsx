import { Suspense, useEffect, useRef } from 'react';
import { buildWorldContext } from '@scene-kit/world-engine';
import { Canvas, useFrame } from '@react-three/fiber';
import { NeutralToneMapping, PCFShadowMap, SRGBColorSpace } from 'three';
import type { GameWorld } from './world.ts';
import { Building } from '@scene-kit/world-renderer';
import { animatedPiece } from './scene/Ambient.tsx';
import { Residents } from './scene/Residents.tsx';
import { Lighting, type Atmos } from './scene/Lighting.tsx';
import { Effects } from './scene/Effects.tsx';
import { Performance } from './scene/Performance.tsx';
import { Ambient } from './scene/Ambient.tsx';
import { RoomLights, roomLevels } from './scene/RoomLights.tsx';
import { CameraRig } from './scene/CameraRig.tsx';
import { NavDebug } from './scene/NavDebug.tsx';
import { Hierarchy, Inspector, Timeline, Toolbar } from './ui/Overlay.tsx';
import { LiveHud } from './ui/LiveHud.tsx';
import { QUALITY, useUi } from './store.ts';
import { connectLive, restoreSnapshot, saveSnapshot } from './live.ts';

const SIM_INTERVAL_MS = 50;
const visual = new URLSearchParams(location.search).get('visual') === '1';

function SceneReadySignal() {
  const frames = useRef(0);
  useFrame(() => {
    frames.current += 1;
    if (frames.current === 2) {
      (window as unknown as { sceneReady?: boolean; __visualReady?: boolean }).sceneReady = true;
      requestAnimationFrame(() => requestAnimationFrame(() => {
        (window as unknown as { __visualReady?: boolean }).__visualReady = true;
      }));
    }
  });
  return null;
}

export function App({ world }: { world: GameWorld }) {
  const presentation = useUi((s) => s.presentation);
  const showNav = useUi((s) => s.showNav);
  const view = useUi((s) => s.view);
  const safeFrame = useUi((s) => s.safeFrame);
  const quality = useUi((s) => s.quality);
  const isolate = useUi((s) => s.isolate && !!s.focusApartment);
  const focusApartment = useUi((s) => s.focusApartment);
  const lowWalls = useUi((s) => s.lowWalls);
  const focusFloor = useUi((s) => s.focusFloor);
  const focusRoom = useUi((s) => s.focusRoom);
  const cameraMode = useUi((s) => s.cameraMode);
  const atmos = useRef<Atmos>({ night: 0, rain: 0, weather: 'clear', hour: -1 });

  // Restore before ticking or accepting commands; otherwise a slow snapshot response overwrites live actions.
  useEffect(() => {
    let disposed = false;
    let stop: (() => void) | undefined;
    let ticker: ReturnType<typeof setInterval> | undefined;
    let save: ReturnType<typeof setInterval> | undefined;
    (window as unknown as { sceneWorld: GameWorld }).sceneWorld = world; // devtools + e2e inspection
    (window as unknown as { sceneWorldContext: ReturnType<typeof buildWorldContext> }).sceneWorldContext = buildWorldContext(world.layout);
    let onVisibility: (() => void) | undefined;
    if (visual) world.sim.pause();
    void (visual ? Promise.resolve(false) : restoreSnapshot(world.sim)).then(() => {
      if (disposed) return;
      if (visual) return;
      stop = connectLive(world.sim);
      // Fixed-step simulation remains independent of requestAnimationFrame when OBS throttles rendering.
      // Cap delta to 4× step to prevent time-warp when the tab is throttled or the browser pauses JS.
      const MAX_DELTA_S = (SIM_INTERVAL_MS / 1000) * 4;
      let last = performance.now();
      onVisibility = () => { if (document.visibilityState === 'visible') last = performance.now(); };
      if (visual) return;
      document.addEventListener('visibilitychange', onVisibility);
      ticker = setInterval(() => {
        if (document.visibilityState !== 'visible') return;
        const now = performance.now();
        world.sim.advance(Math.min((now - last) / 1000, MAX_DELTA_S));
        last = now;
      }, SIM_INTERVAL_MS);
      save = setInterval(() => void saveSnapshot(world.sim), 30_000);
    });
    return () => {
      disposed = true;
      stop?.();
      clearInterval(ticker);
      clearInterval(save);
      if (onVisibility) document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [world]);

  useEffect(() => {
    if (presentation) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).tagName === 'INPUT') return;
      const ui = useUi.getState();
      const floors = world.layout.floors;
      if (e.key === ' ') {
        if (world.sim.paused) world.sim.resume();
        else world.sim.pause();
      } else if (e.key === 'b') ui.set({ cameraMode: 'building' });
      else if (e.key === 'd') ui.set({ cameraMode: 'debug' });
      else if (e.key === 'n') ui.set({ showNav: !ui.showNav });
      else if (e.key === 'v') ui.set({ view: ui.view === 'cutaway' ? 'exterior' : ui.view === 'exterior' ? 'circulation' : 'cutaway' });
      else if (/^[1-9]$/.test(e.key) && floors[Number(e.key) - 1]) ui.set({ cameraMode: 'floor', focusFloor: floors[Number(e.key) - 1]!.id });
      else if (e.key === 'f') {
        const ids = world.sim.agents.map((a) => a.id);
        const next = ids[(ids.indexOf(ui.followAgent ?? '') + 1) % ids.length] ?? null;
        ui.set({ cameraMode: 'follow', followAgent: next });
      }
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [world, presentation]);

  return (
    <div
      className={presentation ? 'layout obs' : 'layout studio'}
      style={isolate ? { gridTemplateColumns: '1fr', gridTemplateRows: '1fr', width: '100vw', height: '100vh' } : undefined}
    >
      {!presentation && !isolate && <Toolbar world={world} />}
      {!presentation && !isolate && <Hierarchy world={world} />}
      <main className="stage" data-testid="stage" style={isolate ? { gridColumn: '1 / -1', gridRow: '1 / -1' } : undefined}>
        <Canvas
          shadows={{ type: PCFShadowMap }}
          dpr={Math.min(window.devicePixelRatio || 1, QUALITY[quality].dpr)}
          frameloop={QUALITY[quality].fpsCap ? 'demand' : 'always'}
          // Composer does MSAA + tone mapping (OutputPass); the default framebuffer needs neither.
          gl={{ antialias: false, outputColorSpace: SRGBColorSpace, toneMapping: NeutralToneMapping, preserveDrawingBuffer: true }}
        >
          <CameraRig world={world} />
          <Lighting world={world} atmos={atmos} />
          <RoomLights world={world} atmos={atmos} />
          <Suspense fallback={null}>
            <Building
              layout={world.layout}
              registry={world.registry}
              atmos={atmos}
              art={world.art}
              visibility={{ cameraMode, focusFloor, focusRoom, focusApartment, isolate, lowWalls, exterior: view === 'exterior' }}
              options={{ animatedPiece }}
              levels={roomLevels(world).texture}
              doorOpenness={(id) => world.sim.doorOpenness(id)}
            />
            <Residents
              sim={world.sim}
              registry={world.registry}
              appearanceConfig={world.appearance}
              isolatedApartment={isolate ? focusApartment : null}
            />
            {!isolate && <Ambient world={world} atmos={atmos} />}
            <SceneReadySignal />
          </Suspense>
          {(showNav || view === 'circulation') && <NavDebug layout={world.layout} />}
          <Performance />
          <Effects />
        </Canvas>
        {presentation && !isolate && <LiveHud world={world} />}
        {!presentation && !isolate && safeFrame && <div className="safe-frame" aria-hidden />}
      </main>
      {!presentation && !isolate && <Inspector world={world} />}
      {!presentation && !isolate && <Timeline world={world} />}
    </div>
  );
}
