import { useEffect, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { OrbitControls, OrthographicCamera, PerspectiveCamera } from '@react-three/drei';
import { Vector3, type OrthographicCamera as OrthoCam } from 'three';
import type { WorldLayout } from '@scene-kit/world-engine';
import { useUi, type ViewMode } from '../store.ts';
import { fitBox, type View } from '../framing.ts';
import { agentObjects } from './Residents.tsx';
import type { GameWorld } from '../world.ts';

/** Current shot + visible height, read by the LIVE HUD captions and name tags. */
export const cameraState: { shot: Shot | null; height: number; view: ViewMode; target: Vector3; aspect: number } = {
  shot: null,
  height: 30,
  view: 'cutaway',
  target: new Vector3(),
  aspect: 9 / 16,
};

export interface Shot {
  mode: 'building' | 'exterior' | 'floor' | 'apartment' | 'room' | 'follow';
  floor: string | null;
  room: string | null;
  agent: string | null;
  apartment?: string | null;
  view?: ViewMode;
}

/** Auto director for livestreams: cycles configured shots, picking subjects deterministically in rotation. */
export function directorShot(world: GameWorld, elapsed: number): Shot {
  const shots = world.camera.director.shots;
  const total = shots.reduce((n, s) => n + s.seconds, 0);
  const cycle = Math.floor(elapsed / total);
  let t = elapsed % total;
  let shot = shots[0]!;
  for (const s of shots) {
    if (t < s.seconds) {
      shot = s;
      break;
    }
    t -= s.seconds;
  }
  const { layout, sim } = world;
  const agents = sim.agents;
  const agent = agents.length ? agents[cycle % agents.length]! : null;
  const interior = layout.floors.filter((f) => f.kind === 'interior');
  const room = agent
    ? layout.rooms.find((r) => r.min[0] <= agent.position[0] && agent.position[0] <= r.max[0] && Math.abs(r.min[1] - agent.position[1]) < 1.5)
    : null;
  // Apartment shots favour homes of residents (lived-in), rotating deterministically.
  const homes = layout.config.apartments.filter((a) => agents.some((x) => x.home === a.id));
  const apts = homes.length ? homes : layout.config.apartments;
  return {
    mode: shot.mode as Shot['mode'],
    floor: interior[cycle % interior.length]?.id ?? null,
    room: room?.id ?? layout.rooms[cycle % layout.rooms.length]!.id,
    agent: agent?.id ?? null,
    apartment: apts.length ? apts[cycle % apts.length]!.id : null,
    view: (shot as { view?: ViewMode }).view,
  };
}

function viewFor(layout: WorldLayout, cfg: GameWorld['camera'], aspect: number, shot: Shot, safe: { top: number; bottom: number }, elevOverride?: number, yawOverride?: number): View {
  const { mode, floor, room } = shot;
  const elev = elevOverride ?? cfg.elevationDeg;
  const yaw = yawOverride ?? cfg.yawDeg;
  const fit = (min: number[], max: number[], padding: number) => fitBox(min, max, aspect, elev, padding, yaw, safe);
  if (mode === 'apartment' && shot.apartment) {
    const rs = layout.rooms.filter((r) => layout.config.floors.some((f) => f.rooms.some((x) => x.id === r.id && x.apartment === shot.apartment)));
    if (rs.length) {
      const min = [0, 1, 2].map((k) => Math.min(...rs.map((r) => r.min[k]!)));
      const max = [0, 1, 2].map((k) => Math.max(...rs.map((r) => r.max[k]!)));
      // Include the shared gallery in front of the entrance: context for arrivals.
      return fit(min, [max[0]!, max[1]! + 0.2, max[2]! + 1.6], cfg.views.apartment.padding);
    }
  }
  if (mode === 'exterior') {
    const b = layout.bounds;
    const e = cfg.views.exterior.extend;
    return fit([b.min[0] - e[0]!, b.min[1] - 0.3, b.min[2]], [b.max[0] + e[0]!, b.max[1] + e[1]!, b.max[2] + e[2]!], cfg.views.exterior.padding);
  }
  if (mode === 'room' && room) {
    const r = layout.rooms.find((x) => x.id === room);
    if (r) return fit(r.min, [r.max[0], r.max[1] + 0.3, r.max[2]], cfg.views.room.padding);
  }
  if (mode === 'floor' && floor) {
    const rs = layout.rooms.filter((x) => x.floorId === floor);
    if (rs.length) {
      const min = [0, 1, 2].map((k) => Math.min(...rs.map((r) => r.min[k]!)));
      const max = [0, 1, 2].map((k) => Math.max(...rs.map((r) => r.max[k]!)));
      const v = fit(min, max, cfg.views.floor.padding);
      // Portrait frames can't show a full-width floor large; crop the sides instead.
      v.height = Math.min(v.height, ((max[0]! - min[0]!) * cfg.views.floor.widthFraction) / aspect);
      return v;
    }
  }
  if (mode === 'follow' && shot.agent) {
    const g = agentObjects.get(shot.agent);
    if (g) {
      const height = cfg.views.follow.height / Math.max(0.2, 1 - safe.top - safe.bottom);
      const target = g.position.clone().add(new Vector3(0, 0.9, 0));
      target.y -= (((safe.bottom - safe.top) / 2) * height) / Math.cos((cfg.elevationDeg * Math.PI) / 180);
      return { target, height };
    }
  }
  const b = layout.bounds;
  // Building view: facade walls (+0.35 m each side), sidewalk in front, a little sky above the rooftop.
  return fit([b.min[0] - 0.4, b.min[1] - 0.3, b.min[2]], [b.max[0] + 0.4, b.max[1] + 0.6, b.max[2] + 2.4], cfg.views.building.padding);
}

export function CameraRig({ world }: { world: GameWorld }) {
  const params = new URLSearchParams(location.search);
  const visual = params.get('visual') === '1';
  const cam = useRef<OrthoCam>(null);
  const mode = useUi((s) => s.cameraMode);
  const presentation = useUi((s) => s.presentation);
  const { size, gl } = useThree();
  const cur = useRef<View | null>(null);
  const zoom = useRef(1);
  const cfg = world.camera;

  useEffect(() => {
    if (presentation) return;
    const el = gl.domElement;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      zoom.current = Math.min(3, Math.max(0.25, zoom.current * Math.exp(e.deltaY * 0.001)));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [gl, presentation]);

  useFrame(({ clock }, dt) => {
    const c = cam.current;
    if (!c || mode === 'debug') return;
    const aspect = size.width / size.height;
    const ui = useUi.getState();
    const ev = ui.eventShot && ui.eventShot.until > performance.now() ? ui.eventShot : null;
    const shot: Shot = ev
      ? { mode: ev.mode, floor: null, room: null, agent: ev.agent }
      : visual && !params.has('camera') ? { mode: 'building', floor: null, room: null, agent: null }
      : ui.cameraMode === 'auto'
        ? directorShot(world, clock.elapsedTime)
        : { mode: ui.cameraMode as Shot['mode'], floor: ui.focusFloor, room: ui.focusRoom, agent: ui.followAgent, apartment: ui.focusApartment };
    // Effective view: the circulation overlay wins; exterior shots show the full facade; otherwise the chosen view.
    cameraState.view =
      ui.view === 'circulation' ? 'cutaway' : shot.mode === 'exterior' ? 'exterior' : !ev && ui.cameraMode === 'auto' ? (shot.view ?? 'cutaway') : ui.view;
    const safe = presentation ? world.live.cameraSafe : { top: 0, bottom: 0 };
    const elevOverride = ui.topdown ? 86 : ui.isolate ? 38 : undefined;
    const yawOverride = ui.topdown ? 0 : ui.isolate ? -22 : undefined;
    const want = viewFor(world.layout, cfg, aspect, shot, safe, elevOverride, yawOverride);
    cameraState.shot = shot;
    want.height = Math.min(cfg.visibleHeight.max, Math.max(cfg.visibleHeight.min, want.height * zoom.current));
    want.target.clamp(new Vector3(...cfg.bounds.min), new Vector3(...cfg.bounds.max));
    if (!cur.current) cur.current = { target: want.target.clone(), height: want.height };
    const k = visual ? 1 : 1 - Math.exp(-dt * cfg.smoothing);
    cur.current.target.lerp(want.target, k);
    cur.current.height += (want.height - cur.current.height) * k;
    cameraState.height = cur.current.height;
    cameraState.target.copy(cur.current.target);
    cameraState.aspect = aspect;

    const el = ((elevOverride ?? cfg.elevationDeg) * Math.PI) / 180;
    const yaw = ((yawOverride ?? cfg.yawDeg) * Math.PI) / 180;
    const dir = new Vector3(Math.sin(yaw) * Math.cos(el), Math.sin(el), Math.cos(yaw) * Math.cos(el));
    c.position.copy(cur.current.target).addScaledVector(dir, cfg.distance);
    c.lookAt(cur.current.target);
    const h = cur.current.height / 2;
    c.left = -h * aspect;
    c.right = h * aspect;
    c.top = h;
    c.bottom = -h;
    c.near = 0.1;
    c.far = cfg.distance * 3;
    c.zoom = 1;
    c.updateProjectionMatrix();
  });

  if (mode === 'debug') {
    return (
      <>
        <PerspectiveCamera makeDefault position={[22, 14, 26]} fov={40} />
        <OrbitControls target={[7, 5, 2]} makeDefault />
      </>
    );
  }
  return <OrthographicCamera ref={cam} makeDefault />;
}
