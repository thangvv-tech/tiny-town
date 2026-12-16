import { use, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import {
  AdditiveBlending,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  CylinderGeometry,
  Euler,
  Group,
  InstancedMesh,
  Matrix4,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Points,
  PointsMaterial,
  Quaternion,
  Vector3,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { assetUrl, instantiate, loadGLTF } from '@scene-kit/character-engine/three';
import { hash, type Piece } from '@scene-kit/world-engine';
import effects from '../../../../configs/art/effects.json';
import type { GameWorld } from '../world.ts';
import { QUALITY, useUi } from '../store.ts';
import { PROP_BUILDERS, type PropColors } from './procProps.ts';
import { roomLevels } from './RoomLights.tsx';
import { cutHeight } from './Building.tsx';
import type { Atmos } from './Lighting.tsx';

type AtmosRef = { current: Atmos };
const isFan = (p: Piece) => effects.fans.assets.includes(p.assetId);
/** Pieces animated here are excluded from the static batches. */
export const animatedPiece = isFan;

/** Ceiling fans spin while their room is lit/occupied (they stop when everyone leaves or sleeps). */
function Fans({ world }: { world: GameWorld }) {
  const pieces = world.layout.pieces.filter(isFan);
  const gltfs = use(useMemo(() => Promise.all(pieces.map((p) => loadGLTF(assetUrl(world.registry.get(p.assetId).model!)))), [pieces.length, world])); // eslint-disable-line react-hooks/exhaustive-deps
  const objs = useMemo(
    () =>
      pieces.map((p, i) => {
        const o = instantiate(gltfs[i]!, p.tint);
        o.position.set(...p.position);
        o.rotation.set(...p.rotation);
        o.scale.set(...p.scale);
        return o;
      }),
    [gltfs], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const lv = roomLevels(world);
  const speed = useRef(objs.map(() => 0));
  useFrame((_, dt) => {
    const cut = cutHeight(world.layout, useUi.getState());
    objs.forEach((o, i) => {
      const room = pieces[i]!.roomId;
      const on = room ? (lv.level[lv.index.get(room) ?? -1] ?? 0) : 0;
      speed.current[i]! += (on * effects.fans.radPerSecond - speed.current[i]!) * Math.min(1, dt * 0.8); // spin up / down
      o.rotation.y += speed.current[i]! * dt;
      o.visible = o.position.y < cut;
    });
  });
  return (
    <>
      {objs.map((o, i) => (
        <primitive key={i} object={o} />
      ))}
    </>
  );
}

/** TV screens: flickering emissive quads (one instanced draw call) when the room is lit. */
function Screens({ world, atmos }: { world: GameWorld; atmos: AtmosRef }) {
  const tvs = useMemo(
    () => world.layout.pieces.filter((p) => effects.screens.assets.some((a) => p.assetId.includes(a)) && world.registry.has(p.assetId)),
    [world],
  );
  const { layout, registry } = world;
  const mesh = useMemo(() => {
    const m = new InstancedMesh(new BoxGeometry(1, 1, 0.005), new MeshBasicMaterial({ toneMapped: false }), Math.max(1, tvs.length));
    const mat = new Matrix4();
    tvs.forEach((p, i) => {
      const d = registry.get(p.assetId).dimensions ?? { width: 0.8, height: 0.5, depth: 0.4 };
      const q = new Quaternion().setFromEuler(new Euler(...p.rotation));
      const off = new Vector3(0, d.height * 0.55 * p.scale[1], (d.depth / 2 + 0.012) * p.scale[2]).applyQuaternion(q);
      m.setMatrixAt(i, mat.compose(new Vector3(...p.position).add(off), q, new Vector3(d.width * 0.62 * p.scale[0], d.height * 0.5 * p.scale[1], 1)));
      m.setColorAt(i, new Color('#000000'));
    });
    m.frustumCulled = false;
    return m;
  }, [tvs, world]);
  const lv = roomLevels(world);
  const c = useMemo(() => new Color(), []);
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    const cut = cutHeight(world.layout, useUi.getState());
    tvs.forEach((p, i) => {
      const on = p.position[1] >= cut ? 0 : p.roomId ? (lv.level[lv.index.get(p.roomId) ?? -1] ?? 0) : 0;
      // Scene cuts every ~1.5 s (seeded per TV) + fast low-amplitude flicker.
      const shot = Math.floor(t / 1.5 + (hash(p.key) % 7));
      c.set(effects.screens.colors[(hash(p.key) + shot) % effects.screens.colors.length]!);
      c.multiplyScalar(on * (0.75 + 0.25 * Math.sin(t * 13 + i)) * effects.screens.intensity * (0.4 + atmos.current.night * 0.6));
      mesh.setColorAt(i, c);
    });
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  });
  return tvs.length ? <primitive object={mesh} /> : null;
}

const puff = (() => {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 32;
  const g = cv.getContext('2d')!;
  const r = g.createRadialGradient(16, 16, 0, 16, 16, 16);
  r.addColorStop(0, 'rgba(255,255,255,0.9)');
  r.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = r;
  g.fillRect(0, 0, 32, 32);
  return new CanvasTexture(cv);
})();

/** Steam above pots/rice cookers while someone cooks there (and the phở stove during opening hours). */
function Steam({ world, atmos }: { world: GameWorld; atmos: AtmosRef }) {
  const { layout, sim } = world;
  const shopHours = ((world.lighting as { rooms?: { shopHours?: [number, number] } }).rooms?.shopHours ?? [5.5, 22]) as [number, number];
  const emitters = useMemo(() => {
    const shops = new Set(layout.rooms.filter((r) => r.type === 'shop').map((r) => r.id));
    return layout.pieces
      .filter((p) => effects.steam.assets.some((a) => p.assetId.includes(a)))
      .map((p) => {
        const d = p.assetId.startsWith('proc:')
          ? layout.config.props[p.assetId.slice(5)]
          : world.registry.has(p.assetId)
            ? world.registry.get(p.assetId).dimensions
            : null;
        return {
          key: p.key,
          pos: new Vector3(p.position[0], p.position[1] + (d?.height ?? 0.9) * p.scale[1], p.position[2]),
          shop: !!p.roomId && shops.has(p.roomId),
          slots: layout.slots.filter((s) => s.id.startsWith(`${p.key}:`)).map((s) => s.id),
        };
      });
  }, [layout, world]);
  const n = effects.steam.particles;
  const { points, pos } = useMemo(() => {
    const pos = new Float32Array(emitters.length * n * 3);
    const g = new BufferGeometry().setAttribute('position', new BufferAttribute(pos, 3));
    const m = new PointsMaterial({ map: puff, size: 0.35, transparent: true, depthWrite: false, opacity: 0.35, color: '#f4efe6', blending: AdditiveBlending });
    const points = new Points(g, m);
    points.frustumCulled = false;
    return { points, pos };
  }, [emitters, n]);
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    const hour = atmos.current.hour;
    const active = new Set(sim.agents.filter((a) => a.state === 'INTERACTING' && a.slot).map((a) => a.slot!));
    const cut = cutHeight(layout, useUi.getState());
    emitters.forEach((e, ei) => {
      const on = (e.pos.y < cut && effects.steam.alwaysInShops && e.shop && hour >= shopHours[0] && hour < shopHours[1]) || e.slots.some((s) => active.has(s));
      for (let k = 0; k < n; k++) {
        const i = (ei * n + k) * 3;
        if (!on) {
          pos[i + 1] = -1000;
          continue;
        }
        const life = (t * 0.45 + k / n + (hash(e.key) % 100) / 100) % 1;
        pos[i] = e.pos.x + Math.sin(t * 1.3 + k * 2.1) * 0.08 * life;
        pos[i + 1] = e.pos.y + life * effects.steam.height;
        pos[i + 2] = e.pos.z + Math.cos(t * 1.1 + k) * 0.05 * life;
      }
    });
    points.geometry.attributes.position!.needsUpdate = true;
  });
  return emitters.length ? <primitive object={points} /> : null;
}

/** Motorbikes passing on the street: one instanced mesh, deterministic from the clock; headlights at night. */
function Traffic({ world, atmos }: { world: GameWorld; atmos: AtmosRef }) {
  const { layout } = world;
  const cfg = effects.traffic;
  const b = layout.bounds;
  const st = layout.config.exterior.street;
  const roadZ = b.max[2] + st.courtyard + st.sidewalk + st.road / 2;
  const span = b.max[0] - b.min[0] + 70;
  const x0 = b.min[0] - 35;
  const { mesh, lights } = useMemo(() => {
    const colors = world.art.props as unknown as PropColors;
    const dims = layout.config.props.scooter ?? { width: 0.7, depth: 1.8, height: 1.1 };
    const parts = [
      ...(PROP_BUILDERS.scooter?.(dims, { ...colors, scooter: '#ffffff' }, 0) ?? []),
      { shape: 'box' as const, p: [0, 1.15, -0.25] as [number, number, number], s: [0.36, 0.55, 0.28] as [number, number, number], c: '#dddddd' },
      { shape: 'box' as const, p: [0, 1.55, -0.2] as [number, number, number], s: [0.26, 0.24, 0.28] as [number, number, number], c: '#eeeeee' },
    ];
    const geos = parts.map((p) => {
      const g = p.shape === 'box' ? new BoxGeometry(...p.s) : new CylinderGeometry(p.s[0] / 2, p.s[0] / 2, p.s[1], 10);
      g.deleteAttribute('uv');
      g.applyMatrix4(new Matrix4().compose(new Vector3(...p.p), new Quaternion().setFromEuler(new Euler(...(p.r ?? [0, 0, 0]))), new Vector3(1, 1, 1)));
      const c = new Color(p.c);
      g.setAttribute(
        'color',
        new BufferAttribute(
          new Float32Array(g.attributes.position!.count * 3).map((_, k) => [c.r, c.g, c.b][k % 3]!),
          3,
        ),
      );
      return g.index ? g.toNonIndexed() : g;
    });
    const merged = mergeGeometries(geos)!;
    const mesh = new InstancedMesh(merged, new MeshStandardMaterial({ vertexColors: true, roughness: 0.6 }), cfg.count);
    for (let i = 0; i < cfg.count; i++) mesh.setColorAt(i, new Color(cfg.colors[i % cfg.colors.length]!).lerp(new Color('#ffffff'), 0.35));
    mesh.castShadow = true;
    mesh.frustumCulled = false;
    const lights = new InstancedMesh(new BoxGeometry(0.16, 0.1, 0.05), new MeshBasicMaterial({ color: '#fff1c8', toneMapped: false }), cfg.count);
    lights.frustumCulled = false;
    return { mesh, lights };
  }, [layout, world, cfg]);
  const tmp = useMemo(() => ({ m: new Matrix4(), q: new Quaternion(), p: new Vector3(), s: new Vector3(1, 1, 1), e: new Euler() }), []);
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    const lit = atmos.current.night > 0.5 ? 1 : 1e-4;
    for (let i = 0; i < cfg.count; i++) {
      const dir = i % 2 ? -1 : 1;
      const [lo, hi] = cfg.speed as [number, number];
      const speed = lo + ((hash(`bike${i}`) % 100) / 100) * (hi - lo);
      const u = (t * speed + ((hash(`off${i}`) % 1000) / 1000) * span) % span;
      const x = dir > 0 ? x0 + u : x0 + span - u;
      const z = roadZ + dir * (st.road / 4);
      tmp.q.setFromEuler(tmp.e.set(0, dir * (Math.PI / 2), 0));
      mesh.setMatrixAt(i, tmp.m.compose(tmp.p.set(x, -0.29, z), tmp.q, tmp.s.set(1, 1, 1)));
      lights.setMatrixAt(i, tmp.m.compose(tmp.p.set(x + dir * 0.75, 0.78, z), tmp.q, tmp.s.set(lit, lit, lit)));
    }
    mesh.instanceMatrix.needsUpdate = true;
    lights.instanceMatrix.needsUpdate = true;
  });
  return (
    <>
      <primitive object={mesh} />
      <primitive object={lights} />
    </>
  );
}

/** Ambient life. Fans always (cheap); screens, steam and traffic only on presets with `effects`. */
export function Ambient({ world, atmos }: { world: GameWorld; atmos: AtmosRef }) {
  const q = QUALITY[useUi((s) => s.quality)];
  const visual = new URLSearchParams(location.search).get('visual') === '1';
  if (visual) return null;
  const root = useRef<Group>(null);
  return (
    <group ref={root}>
      <Fans world={world} />
      {q.effects && (
        <>
          <Screens world={world} atmos={atmos} />
          <Steam world={world} atmos={atmos} />
          <Traffic world={world} atmos={atmos} />
        </>
      )}
    </group>
  );
}
