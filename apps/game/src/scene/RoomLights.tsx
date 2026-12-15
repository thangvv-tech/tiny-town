import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { Color, DataTexture, RedFormat, FloatType, type PointLight } from 'three';
import type { GameWorld } from '../world.ts';
import { QUALITY, useUi } from '../store.ts';
import { cameraState } from './CameraRig.tsx';
import type { Atmos } from './Lighting.tsx';

/**
 * Per-room light level 0..1, driven by the simulation: apartments light up when an awake resident is home
 * (bedrooms go dark when they sleep), public rooms follow the clock, shops their opening hours.
 * Shared by the point-light pool and the window-glow shader (a 1-row float texture indexed by room).
 */
export interface RoomLevels {
  index: Map<string, number>;
  level: Float32Array;
  texture: DataTexture;
}
const cache = new WeakMap<GameWorld, RoomLevels>();
export function roomLevels(world: GameWorld): RoomLevels {
  let r = cache.get(world);
  if (!r) {
    const n = Math.max(1, world.layout.rooms.length);
    const level = new Float32Array(n);
    const texture = new DataTexture(level, n, 1, RedFormat, FloatType);
    texture.needsUpdate = true;
    r = { index: new Map(world.layout.rooms.map((x, i) => [x.id, i])), level, texture };
    cache.set(world, r);
  }
  return r;
}

type RoomCfg = { publicOnFromNight: number; shopHours: [number, number]; switchSeconds: number; dayFactor: number; flicker: string[]; alwaysOn: string[] };
const DEFAULT_ROOMS: RoomCfg = { publicOnFromNight: 0.35, shopHours: [5.5, 22], switchSeconds: 0.4, dayFactor: 0.15, flicker: [], alwaysOn: [] };

/** Fixed-size point-light pool (constant shader cost per quality) assigned to the brightest, nearest visible lit rooms. */
export function RoomLights({ world, atmos }: { world: GameWorld; atmos: { current: Atmos } }) {
  const q = QUALITY[useUi((s) => s.quality)];
  const lv = roomLevels(world);
  const cfg = { ...DEFAULT_ROOMS, ...((world.lighting as { rooms?: Partial<RoomCfg> }).rooms ?? {}) };
  const { layout, sim } = world;
  const meta = useMemo(() => {
    const apt = new Map(layout.config.floors.flatMap((f) => f.rooms.map((r) => [r.id, r.apartment] as const)));
    return layout.rooms.map((r) => ({ id: r.id, type: r.type, apartment: apt.get(r.id) }));
  }, [layout]);
  const candidates = useMemo(
    () => [
      ...layout.lights.map((l) => ({ ...l, room: lv.index.get(l.roomId) ?? -1, street: false })),
      ...layout.config.exterior.lights.map((l, i) => ({
        key: `street:${i}`,
        position: l.position,
        color: l.color,
        intensity: l.intensity,
        distance: l.distance,
        room: -1,
        street: true,
      })),
    ],
    [layout, lv],
  );
  const pool = useRef<(PointLight | null)[]>([]);
  const assigned = useRef<number[]>([]);
  const lastPick = useRef(-1);
  const color = useMemo(() => new Color(), []);

  useFrame(({ clock }, dt) => {
    const a = atmos.current;
    const hour = a.hour;
    // 1. Who is where, awake.
    const awakeIn = new Map<string, number>(); // room -> awake count
    const awakeHome = new Set<string>(); // apartment with an awake resident inside
    for (const ag of sim.agents) {
      if (ag.state === 'AWAY') continue;
      const room = layout.nav.node(ag.node).roomId;
      if (!room) continue;
      if (ag.state !== 'RESTING') {
        awakeIn.set(room, (awakeIn.get(room) ?? 0) + 1);
        const apt = meta[lv.index.get(room)!]?.apartment;
        if (apt) awakeHome.add(apt);
      }
    }
    // 2. Target level per room, eased like a switch (fast, not instant).
    const k = Math.min(1, dt / Math.max(0.05, cfg.switchSeconds));
    const open = hour >= cfg.shopHours[0] && hour < cfg.shopHours[1];
    meta.forEach((m, i) => {
      let target: number;
      if (cfg.alwaysOn.includes(m.id)) target = 1;
      else if (m.apartment) target = awakeIn.has(m.id) || (awakeHome.has(m.apartment) && (m.type === 'living' || m.type === 'apartment')) ? 1 : 0;
      else if (m.type === 'shop') target = open ? 1 : 0;
      else target = a.night >= cfg.publicOnFromNight || awakeIn.has(m.id) ? 1 : 0.3;
      if (cfg.flicker.includes(m.id)) target *= Math.sin(clock.elapsedTime * 17) * Math.sin(clock.elapsedTime * 5.1) > 0.85 ? 0.15 : 1;
      lv.level[i]! += (target - lv.level[i]!) * k;
    });
    lv.texture.needsUpdate = true;

    // 3. Re-pick the pool members a few times per second (cheap; light count never changes = no shader recompiles).
    const t = clock.elapsedTime;
    if (t - lastPick.current > 0.25) {
      lastPick.current = t;
      const cx = cameraState.target.x;
      const cy = cameraState.target.y;
      const hh = cameraState.height / 2 + 2;
      const hw = hh * cameraState.aspect + 2;
      const streetOn = Math.max(0, (a.night - 0.4) / 0.6);
      const scored = candidates
        .map((c, i) => {
          const level = c.street ? streetOn : c.room >= 0 ? lv.level[c.room]! : 0;
          const [x, y] = c.position;
          const inView = Math.abs(x - cx) < hw && Math.abs(y - cy) < hh;
          return { i, s: level <= 0.02 || !inView ? 0 : level / (1 + Math.hypot(x - cx, y - cy) * 0.05) };
        })
        .filter((c) => c.s > 0)
        .sort((p, r) => r.s - p.s)
        .slice(0, q.lights);
      assigned.current = scored.map((c) => c.i);
    }
    // 4. Drive the pool.
    const night = a.night;
    for (let p = 0; p < q.lights; p++) {
      const light = pool.current[p];
      if (!light) continue;
      const ci = assigned.current[p];
      const c = ci === undefined ? null : candidates[ci];
      if (!c) {
        light.intensity = 0;
        continue;
      }
      const level = c.street ? Math.max(0, (night - 0.4) / 0.6) : c.room >= 0 ? lv.level[c.room]! : 0;
      light.position.set(...c.position);
      light.color.copy(color.set(c.color));
      light.distance = c.distance;
      light.intensity = c.intensity * level * (c.street ? 1 : cfg.dayFactor + (1 - cfg.dayFactor) * night);
    }
  });

  return (
    <>
      {Array.from({ length: q.lights }, (_, i) => (
        <pointLight key={`${q.lights}:${i}`} ref={(l) => void (pool.current[i] = l)} decay={1.6} intensity={0} />
      ))}
    </>
  );
}
