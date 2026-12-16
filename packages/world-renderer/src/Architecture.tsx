import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import {
  BoxGeometry,
  BufferAttribute,
  CanvasTexture,
  Color,
  CylinderGeometry,
  Euler,
  Group,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Quaternion,
  RepeatWrapping,
  SRGBColorSpace,
  Vector3,
  InstancedMesh,
  type BufferGeometry,
  type Texture,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { hash, type Opening, type WallPiece, type WorldLayout } from '@scene-kit/world-engine';
import { PROP_BUILDERS, type Mat, type Part, type PropColors } from './procProps.ts';
export interface RenderAtmos { night: number; rain: number; weather: string; hour: number }
export interface ArchitecturePresentation { exterior: boolean }

export interface ArchPalette {
  facade: string;
  facadeBand: string;
  plaster: string;
  concrete: string;
  concreteDark: string;
  slabEdge: string;
  windowFrame: string;
  grille: string;
  railing: string;
  glass: string;
  glassLit: string;
  doors: Record<string, string>;
  doorFrame: string;
  terracotta: string;
  stairTread: string;
  grime: number;
  stub: number;
  plate: string;
}

type Faces = [string, string, string, string, string, string]; // +x -x +y -y +z -z
type MatKey = Mat | 'glassLit';

/** Door leaf (animated separately; hinge at `hinge`, closed along +x rotated by `base`). */
export interface DoorLeaf {
  id: string;
  floorId: string;
  hinge: [number, number, number];
  base: number;
  swing: 1 | -1;
  width: number;
  height: number;
  color: string;
  cut: boolean;
  y0: number;
}

/** Collects vertex-coloured boxes/cylinders into per-(group, material) buckets, merged into one mesh each. */
class Batch {
  buckets = new Map<string, { group: string; mat: MatKey; geoms: BufferGeometry[] }>();
  /** Room index stamped into `aRoom` (window glow follows that room's light level); -1 = none. */
  room = -1;
  private c = new Color();
  add(group: string, mat: MatKey, geo: BufferGeometry, colors: Faces | string, m: Matrix4, grime = 1) {
    const pos = geo.getAttribute('position');
    const col = new Float32Array(pos.count * 3);
    const perFace = typeof colors !== 'string' && pos.count === 24;
    for (let i = 0; i < pos.count; i++) {
      this.c.set(typeof colors === 'string' ? colors : perFace ? colors[Math.floor(i / 4)]! : colors[0]);
      // Subtle weathering: darker towards the bottom of tall pieces (rain splash, hand marks).
      const k = grime < 1 && pos.getY(i) < 0 ? grime : 1;
      col.set([this.c.r * k, this.c.g * k, this.c.b * k], i * 3);
    }
    geo.setAttribute('color', new BufferAttribute(col, 3));
    geo.setAttribute('aRoom', new BufferAttribute(new Float32Array(pos.count).fill(this.room), 1));
    geo.applyMatrix4(m);
    const key = `${group}|${mat}`;
    const b = this.buckets.get(key) ?? { group, mat, geoms: [] };
    b.geoms.push(geo);
    this.buckets.set(key, b);
  }
  box(
    group: string,
    mat: MatKey,
    center: [number, number, number],
    size: [number, number, number],
    colors: Faces | string,
    rot?: [number, number, number],
    grime = 1,
  ) {
    if (size.some((v) => v <= 1e-4)) return;
    const m = new Matrix4().compose(new Vector3(...center), new Quaternion().setFromEuler(new Euler(...(rot ?? [0, 0, 0]))), new Vector3(1, 1, 1));
    this.add(group, mat, new BoxGeometry(...size), colors, m, grime);
  }
  part(group: string, p: Part, parent: Matrix4) {
    const local = new Matrix4().compose(new Vector3(...p.p), new Quaternion().setFromEuler(new Euler(...(p.r ?? [0, 0, 0]))), new Vector3(1, 1, 1));
    const geo = p.shape === 'box' ? new BoxGeometry(...p.s) : new CylinderGeometry(p.s[0] / 2, p.s[0] / 2, p.s[1], 12).scale(1, 1, p.s[2] / p.s[0]);
    this.add(group, p.m ?? 'matte', geo, p.c, parent.clone().multiply(local));
  }
}

const faces = (all: string, o: Partial<Record<'px' | 'nx' | 'py' | 'ny' | 'pz' | 'nz', string>>): Faces => [
  o.px ?? all,
  o.nx ?? all,
  o.py ?? all,
  o.ny ?? all,
  o.pz ?? all,
  o.nz ?? all,
];

function buildArchitecture(layout: WorldLayout, P: ArchPalette, propColors: PropColors): { batch: Batch; leaves: DoorLeaf[] } {
  const arch = layout.architecture!;
  const batch = new Batch();
  const leaves: DoorLeaf[] = [];
  const roomIdx = new Map(layout.rooms.map((r, i) => [r.id, i]));
  const rooms = new Map(layout.config.floors.flatMap((f) => f.rooms.map((r) => [r.id, r] as const)));
  const lit = new Set(layout.lights.map((l) => l.roomId));
  const tint = (id: string | null) => (id ? (rooms.get(id)?.wallTint ?? P.plaster) : P.facade);

  for (const w of arch.walls) {
    const g = (cut: boolean) => `${w.floorId}:${cut ? 'cut' : 'base'}`;
    const [start, end] = w.points;
    const dx = end[0] - start[0], dz = end[1] - start[1], len = Math.hypot(dx, dz);
    const yaw = Math.atan2(-dz, dx);
    const nx = -dz / len, nz = dx / len;
    const along = (a: number, b: number, y0: number, y1: number, t: number, colors: Faces, mat: MatKey = 'matte', grime = 1, normal = w.normalOffset) => {
      const d = (a + b) / 2;
      const c: [number, number, number] = [start[0] + (dx * d) / len + nx * normal, (y0 + y1) / 2, start[1] + (dz * d) / len + nz * normal];
      const s: [number, number, number] = [b - a, y1 - y0, t];
      const stub = w.y0 + P.stub;
      if (w.cut && y0 < stub && y1 > stub) {
        batch.box(g(false), mat, [c[0], (y0 + stub) / 2, c[2]], [s[0], stub - y0, s[2]], colors, [0, yaw, 0], grime);
        batch.box(g(true), mat, [c[0], (stub + y1) / 2, c[2]], [s[0], y1 - stub, s[2]], colors, [0, yaw, 0]);
      } else batch.box(g(w.cut && y0 >= stub - 1e-3), mat, c, s, colors, [0, yaw, 0], grime);
    };
    // Face colours: each side shows the room it faces (paint) or facade outside.
    const negC = tint(w.rooms[0]);
    const posC = tint(w.rooms[1]);
    const wallFaces = faces(P.plaster, { pz: posC, nz: negC });
    const from = 0, to = len;
    const top = w.y0 + w.height;

    if (w.kind === 'railing') {
      batch.box(
        g(false),
        'matte',
        [start[0] + dx / 2 + nx * w.normalOffset, w.y0 + 0.06, start[1] + dz / 2 + nz * w.normalOffset],
        [len, 0.12, 0.14],
        P.concrete,
        [0, yaw, 0],
      );
      for (const y of [w.y0 + w.height, w.y0 + 0.16]) along(from, to, y - 0.03, y + 0.02, 0.05, faces(P.railing, {}), 'metal');
      const n = Math.max(2, Math.round(len / 0.13));
      for (let i = 0; i <= n; i++) {
        const a = (len * i) / n;
        const thick = i % 8 === 0 ? 0.05 : 0.018;
        along(a - thick / 2, a + thick / 2, w.y0 + 0.12, w.y0 + w.height, thick, faces(P.railing, {}), 'metal');
      }
      continue;
    }
    if (w.kind === 'parapet') {
      along(
        from,
        to,
        w.y0,
        top,
        w.thickness,
        faces(P.plaster, { pz: w.rooms[1] ? P.plaster : P.facade, nz: w.rooms[0] ? P.plaster : P.facade }),
        'matte',
        P.grime,
      );
      along(from - 0.04, to + 0.04, top, top + 0.06, w.thickness + 0.08, faces(P.concrete, {}));
      continue;
    }

    // Solid wall with openings.
    const ops = [...w.openings].sort((p, q) => p.at - q.at);
    let x = from;
    for (const o of ops) {
      const [a, b] = [o.at - o.width / 2, o.at + o.width / 2];
      along(x, a, w.y0, top, w.thickness, wallFaces, 'matte', P.grime);
      if (o.sill > 0) along(a, b, w.y0, w.y0 + o.sill, w.thickness, wallFaces, 'matte', P.grime);
      along(a, b, w.y0 + o.sill + o.height, top, w.thickness, wallFaces);
      opening(w, o, along, g, lit);
      x = b;
    }
    along(x, to, w.y0, top, w.thickness, wallFaces, 'matte', P.grime);
  }

  function opening(
    w: WallPiece,
    o: Opening,
    along: (a: number, b: number, y0: number, y1: number, t: number, c: Faces, m?: MatKey, grime?: number, center?: number) => void,
    g: (cut: boolean) => string,
    litRooms: Set<string>,
  ) {
    const [a, b] = [o.at - o.width / 2, o.at + o.width / 2];
    const y0 = w.y0 + o.sill;
    const y1 = y0 + o.height;
    const t = w.thickness + 0.02;
    const frame = o.kind === 'door' ? P.doorFrame : P.windowFrame;
    const f = faces(frame, {});
    along(a, a + 0.05, y0, y1, t, f);
    along(b - 0.05, b, y0, y1, t, f);
    along(a, b, y1 - 0.05, y1, t, f);
    if (o.kind === 'window') {
      along(a, b, y0, y0 + 0.05, t + 0.04, faces(P.concrete, {}));
      // Glow follows the light level of the room behind the glass (private side first).
      const owner = w.rooms.find((r) => r && rooms.get(r)?.apartment) ?? w.rooms.find((r) => r && litRooms.has(r)) ?? null;
      batch.room = owner ? (roomIdx.get(owner) ?? -1) : -1;
      along(a + 0.05, b - 0.05, y0 + 0.05, y1 - 0.05, 0.02, faces(P.glass, {}), 'glassLit');
      batch.room = -1;
      along(o.at - 0.02, o.at + 0.02, y0, y1, 0.05, f); // mullion
      // Exterior side: security grille / vent louvres, characteristic of collective housing.
      // Grilles go on the public side: outdoors, or the shared gallery/stair side of a unit wall.
      const isPublic = (id: string | null) => !id || !rooms.get(id)?.apartment;
      const outside =
        isPublic(w.rooms[0]) && !isPublic(w.rooms[1])
          ? -1
          : isPublic(w.rooms[1]) && !isPublic(w.rooms[0])
            ? 1
            : w.rooms[0] === null
              ? -1
              : w.rooms[1] === null
                ? 1
                : 0;
      if (o.style === 'grille' && outside) {
        const off = w.normalOffset + outside * (w.thickness / 2 + 0.04);
        for (let x = a + 0.08; x < b - 0.04; x += 0.11) along(x - 0.008, x + 0.008, y0, y1, 0.016, faces(P.grille, {}), 'metal', 1, off);
        for (const y of [y0 + 0.02, (y0 + y1) / 2, y1 - 0.02]) along(a, b, y - 0.01, y + 0.01, 0.02, faces(P.grille, {}), 'metal', 1, off);
      }
      if (o.style === 'vent') for (let y = y0 + 0.1; y < y1 - 0.05; y += 0.12) along(a + 0.05, b - 0.05, y, y + 0.03, 0.06, faces(P.concreteDark, {}));
      return;
    }
    if (o.style === 'opening') return;
    // Door leaf: animated by the simulation's door state (see DoorLeaves); swings into the private / inner room.
    const [start, end] = w.points;
  const dx = end[0] - start[0], dz = end[1] - start[1], len = Math.hypot(dx, dz);
  const yaw = Math.atan2(-dz, dx), intoNeg = w.rooms[0] !== null;
    leaves.push({
      id: o.id,
      floorId: w.floorId,
      hinge: [start[0] + (dx * (a + 0.04)) / len, w.y0, start[1] + (dz * (a + 0.04)) / len],
      base: yaw,
      swing: intoNeg ? 1 : -1,
      width: o.width - 0.08,
      height: o.height - 0.06,
      color: P.doors[o.style] ?? P.doors.wood!,
      cut: w.cut,
      y0: w.y0,
    });
  }

  // Ramps use same concrete/tread palette as stairs.
  for (const ramp of arch.ramps) {
    const g = `${ramp.floorId}:base`;
    const dx = ramp.upper[0] - ramp.lower[0], dz = ramp.upper[2] - ramp.lower[2];
    const run = Math.hypot(dx, dz), rise = ramp.upper[1] - ramp.lower[1];
    const yaw = Math.atan2(dx, dz), pitch = -Math.atan2(rise, run);
    const center: [number, number, number] = [(ramp.lower[0] + ramp.upper[0]) / 2, (ramp.lower[1] + ramp.upper[1]) / 2 - 0.08, (ramp.lower[2] + ramp.upper[2]) / 2];
    batch.box(g, 'matte', center, [ramp.width, 0.16, Math.hypot(run, rise)], faces(P.concrete, { py: P.stairTread }), [pitch, yaw, 0]);
    if (ramp.railing) for (const side of [-1, 1]) {
      const offset = side * (ramp.width / 2 - 0.04);
      const railCenter: [number, number, number] = [center[0] + Math.cos(yaw) * offset, center[1] + 0.48, center[2] - Math.sin(yaw) * offset];
      batch.box(g, 'metal', railCenter, [0.05, 0.06, Math.hypot(run, rise)], faces(P.railing, {}), [pitch, yaw, 0]);
    }
  }

  // U-stairs: concrete steps with terrazzo treads, sloped soffit, handrail on the inner edge.
  for (const fl of arch.flights) {
    const g = `${fl.floorId}:base`;
    const rise = fl.to[1] - fl.from[1];
    const dz = fl.to[2] - fl.from[2];
    const n = Math.max(1, Math.round(Math.abs(rise) / fl.riser));
    const riser = rise / n;
    const tread = dz / n;
    for (let k = 0; k < n; k++) {
      const yTop = fl.from[1] + riser * (k + 1);
      batch.box(
        g,
        'matte',
        [fl.from[0], yTop - (riser + 0.14) / 2, fl.from[2] + tread * (k + 0.5)],
        [fl.width, riser + 0.14, Math.abs(tread) + 0.01],
        faces(P.concrete, { py: P.stairTread }),
      );
    }
    const len = Math.hypot(rise, dz);
    const phi = Math.atan2(-rise, dz);
    const mid = [fl.from[0], (fl.from[1] + fl.to[1]) / 2 - 0.2, (fl.from[2] + fl.to[2]) / 2] as [number, number, number];
    batch.box(g, 'matte', mid, [fl.width, 0.12, len], faces(P.concrete, {}), [phi, 0, 0]);
    // Handrail on the side facing the stair core centre (between the two flights).
    const room = layout.rooms.find(
      (r) => r.floorId === fl.floorId && r.min[0] <= fl.from[0] && fl.from[0] <= r.max[0] && r.min[2] <= fl.from[2] && fl.from[2] <= r.max[2],
    );
    const xm = room ? (room.min[0] + room.max[0]) / 2 : fl.from[0];
    const xr = fl.from[0] + Math.sign(xm - fl.from[0]) * (fl.width / 2 + 0.03);
    batch.box(g, 'metal', [xr, (fl.from[1] + fl.to[1]) / 2 + 0.9, mid[2]], [0.05, 0.05, len], faces(P.railing, {}), [phi, 0, 0]);
    for (let k = 0; k <= n; k += 3) batch.box(g, 'metal', [xr, fl.from[1] + riser * k + 0.45, fl.from[2] + tread * k], [0.02, 0.9, 0.02], faces(P.railing, {}));
  }
  for (const l of arch.landings)
    batch.box(
      `${l.floorId}:base`,
      'matte',
      [(l.min[0] + l.max[0]) / 2, (l.min[1] + l.max[1]) / 2, (l.min[2] + l.max[2]) / 2],
      [l.max[0] - l.min[0], l.max[1] - l.min[1], l.max[2] - l.min[2]],
      faces(P.concrete, { py: P.stairTread }),
    );

  // Elevator cab: plain metal box and matching portal leaf. Shaft walls remain canonical room walls.
  for (const cab of arch.elevators) {
    const center: [number, number, number] = [(cab.min[0] + cab.max[0]) / 2, (cab.min[1] + cab.max[1]) / 2, (cab.min[2] + cab.max[2]) / 2];
    batch.box(`${cab.floorId}:base`, 'metal', center, [cab.max[0] - cab.min[0], cab.max[1] - cab.min[1], cab.max[2] - cab.min[2]], faces('#87929a', {}));
    const portal = arch.walls.flatMap((wall) => wall.openings.map((opening) => ({ wall, opening }))).find(({ opening }) => opening.id === cab.doorId);
    if (portal) {
      const { wall, opening } = portal;
      const [start, end] = wall.points;
      const dx = end[0] - start[0], dz = end[1] - start[1], len = Math.hypot(dx, dz);
      leaves.push({ id: opening.id, floorId: wall.floorId, hinge: [start[0] + (dx * (opening.at - opening.width / 2 + 0.04)) / len, wall.y0, start[1] + (dz * (opening.at - opening.width / 2 + 0.04)) / len], base: Math.atan2(-dz, dx), swing: wall.rooms[0] !== null ? 1 : -1, width: opening.width - 0.08, height: opening.height - 0.06, color: P.doors.metal ?? P.doors.wood!, cut: wall.cut, y0: wall.y0 });
    }
  }

  // Procedural props.
  const m = new Matrix4(), _pos = new Vector3(), _q = new Quaternion(), _scl = new Vector3(), _eu = new Euler();
  for (const p of layout.pieces) {
    if (!p.assetId.startsWith('proc:')) continue;
    const kind = p.assetId.slice(5);
    const dims = layout.config.props[kind];
    const build = PROP_BUILDERS[kind];
    if (!dims || !build) continue;
    m.compose(_pos.set(...p.position), _q.setFromEuler(_eu.set(...p.rotation)), _scl.set(...p.scale));
    // Wall-mounted items (AC units, meters) on a camera-facing wall disappear with that wall in cutaway views.
    const onCutWall =
      p.floorId !== null &&
      p.position[1] - (layout.floors.find((f) => f.id === p.floorId)?.elevation ?? 0) >= 1 &&
      arch.walls.some((w) => w.cut && w.floorId === p.floorId && Math.abs(p.position[2] - w.line) < 0.35 && w.from <= p.position[0] && p.position[0] <= w.to);
    for (const part of build(dims, propColors, hash(p.key))) batch.part(p.floorId ? `${p.floorId}:${onCutWall ? 'cut' : 'base'}` : 'ext:base', part, m);
  }
  return { batch, leaves };
}

/** Number plate above each apartment entrance (from apartment metadata, no per-unit config). */
function Plate({ text, position, color, stubY, presentation }: { text: string; position: [number, number, number]; color: string; stubY: number; presentation: ArchitecturePresentation }) {
  const ref = useRef<Mesh>(null);
  // Above the door on the full facade; on the wall stub in cutaway views (the upper wall is hidden there).
  useFrame(() => {
    if (ref.current) ref.current.position.y = position[1] + (presentation.exterior ? 0 : stubY - position[1]);
  });
  const map = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 64;
    const g = c.getContext('2d')!;
    g.fillStyle = color;
    g.fillRect(0, 0, 128, 64);
    g.strokeStyle = '#e9e1cc';
    g.lineWidth = 4;
    g.strokeRect(5, 5, 118, 54);
    g.fillStyle = '#f4ecd8';
    g.font = '800 38px "Be Vietnam Pro", system-ui, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(text, 64, 34);
    const t = new CanvasTexture(c);
    t.colorSpace = SRGBColorSpace;
    return t;
  }, [text, color]);
  return (
    <mesh ref={ref} position={position}>
      <planeGeometry args={[0.3, 0.15]} />
      <meshStandardMaterial map={map} roughness={0.5} />
    </mesh>
  );
}

/** Simplified neighbouring collective blocks: one box each with a painted window grid (lit windows at night). */
function Neighbor({ n, atmos, P }: { n: WorldLayout['config']['exterior']['neighbors'][number]; atmos: { current: RenderAtmos }; P: ArchPalette }) {
  const mat = useMemo(() => {
    const [w, h] = [n.size[0], n.size[1]];
    const bays = Math.max(1, Math.round(w / 3.6));
    const px = 64;
    const c = document.createElement('canvas');
    c.width = bays * px;
    c.height = n.floors * px;
    const e = document.createElement('canvas');
    e.width = c.width;
    e.height = c.height;
    const g = c.getContext('2d')!;
    const ge = e.getContext('2d')!;
    g.fillStyle = n.color;
    g.fillRect(0, 0, c.width, c.height);
    ge.fillStyle = '#000';
    ge.fillRect(0, 0, e.width, e.height);
    let seed = hash(`${n.position.join(',')}`);
    for (let f = 0; f < n.floors; f++) {
      g.fillStyle = 'rgba(0,0,0,0.08)';
      g.fillRect(0, f * px + px - 6, c.width, 4); // slab band
      for (let b = 0; b < bays; b++) {
        const [x, y] = [b * px + 14, f * px + 16];
        g.fillStyle = P.windowFrame;
        g.fillRect(x - 3, y - 3, 36 + 6, 30 + 6);
        g.fillStyle = '#4b5a5c';
        g.fillRect(x, y, 36, 30);
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        if (seed % 3 === 0) {
          ge.fillStyle = P.glassLit;
          ge.fillRect(x, y, 36, 30);
        }
        if (seed % 5 === 1) {
          g.fillStyle = 'rgba(200,90,80,0.8)'; // laundry
          g.fillRect(x + 4, y + 30, 10, 14);
        }
      }
    }
    const t = new CanvasTexture(c);
    t.colorSpace = SRGBColorSpace;
    const te = new CanvasTexture(e);
    te.colorSpace = SRGBColorSpace;
    void h;
    return new MeshStandardMaterial({ map: t, emissiveMap: te, emissive: new Color('#ffffff'), emissiveIntensity: 0, roughness: 0.95 });
  }, [n, P]);
  useFrame(() => {
    mat.emissiveIntensity = atmos.current.night * 0.45;
  });
  return (
    <mesh position={[n.position[0], n.position[1] + n.size[1] / 2, n.position[2]]} rotation={[0, n.rotation, 0]} material={mat} castShadow receiveShadow>
      <boxGeometry args={n.size} />
    </mesh>
  );
}

/**
 * Procedural architecture (walls/openings/stairs/railings/props) from `layout.architecture`.
 * Visibility only — collision and navigation live in the engine and never change with the view.
 */
export function Architecture({
  layout,
  atmos,
  palette,
  propColors,
  levels,
  doorOpenness,
  cutElevation = Infinity,
  presentation,
}: {
  layout: WorldLayout;
  atmos: { current: RenderAtmos };
  palette: ArchPalette;
  propColors: PropColors;
  /** Per-room light levels (1-row float texture indexed like layout.rooms): drives window glow. */
  levels?: Texture;
  doorOpenness?: (id: string) => number;
  /** Floors at or above this elevation are hidden (floor/apartment focus). */
  cutElevation?: number;
  presentation: ArchitecturePresentation;
}) {
  const root = useRef<Group>(null);
  const meshes = useMemo(() => {
    const { batch, leaves } = buildArchitecture(layout, palette, propColors);
    const mats: Record<MatKey, MeshStandardMaterial> = {
      matte: new MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }),
      metal: new MeshStandardMaterial({ vertexColors: true, roughness: 0.45, metalness: 0.35 }),
      glass: new MeshStandardMaterial({ vertexColors: true, roughness: 0.15, metalness: 0.1, transparent: true, opacity: 0.55 }),
      glassLit: windowGlass(palette.glassLit, levels, layout.rooms.length),
      lit: new MeshStandardMaterial({ vertexColors: true, roughness: 0.4, emissive: new Color('#ffcf8a'), emissiveIntensity: 0 }),
    };
    const out: { group: string; mesh: Mesh }[] = [];
    for (const b of batch.buckets.values()) {
      const merged = mergeGeometries(b.geoms);
      b.geoms.forEach((g) => g.dispose());
      if (!merged) continue;
      const mesh = new Mesh(merged, mats[b.mat]);
      mesh.name = `arch:${b.group}`;
      mesh.castShadow = b.mat !== 'glass' && b.mat !== 'glassLit';
      mesh.receiveShadow = true;
      out.push({ group: b.group, mesh });
    }
    return { out, mats, leaves };
  }, [layout, palette, propColors, levels]);

  useFrame(() => {
    const n = atmos.current.night;
    glowUniform.value = 0.15 + n * 1.5;
    meshes.mats.lit.emissiveIntensity = 0.3 + n * 2;
    const exterior = presentation.exterior;
    for (const { group, mesh } of meshes.out) if (group.endsWith(':cut')) mesh.visible = exterior;
  });

  const leafMesh = useMemo(() => {
    const geo = new BoxGeometry(1, 1, 0.045).translate(0.5, 0.5, 0); // hinge at local origin, leaf along +x
    const mesh = new InstancedMesh(geo, new MeshStandardMaterial({ roughness: 0.7 }), Math.max(1, meshes.leaves.length));
    meshes.leaves.forEach((l, i) => mesh.setColorAt(i, new Color(l.color)));
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    return mesh;
  }, [meshes]);
  const tmp = useMemo(() => ({ m: new Matrix4(), q: new Quaternion(), p: new Vector3(), s: new Vector3(), e: new Euler() }), []);
  useFrame(() => {
    const exterior = presentation.exterior;
    meshes.leaves.forEach((l, i) => {
      const open = doorOpenness?.(l.id) ?? 0;
      const k = open * open * (3 - 2 * open); // eased swing
      const hidden = l.y0 >= cutElevation - 0.01;
      // In cutaway, leaves on cut walls keep only the stub-height part (like the wall they sit in).
      const h = hidden ? 0 : l.cut && !exterior ? Math.min(l.height, palette.stub) : l.height;
      tmp.q.setFromEuler(tmp.e.set(0, l.base + l.swing * k * ((85 * Math.PI) / 180), 0));
      leafMesh.setMatrixAt(i, tmp.m.compose(tmp.p.set(...l.hinge), tmp.q, tmp.s.set(l.width, Math.max(1e-4, h), hidden ? 1e-4 : 1)));
    });
    leafMesh.instanceMatrix.needsUpdate = true;
  });

  const apartments = layout.config.apartments;
  const plates = apartments.flatMap((a) => {
    const c = layout.architecture?.connections.find((x) => x.id === `${a.id}:entrance`);
    if (!c) return [];
    const w = layout.architecture!.walls.find((x) => x.openings.some((o) => o.id === c.id));
    const side = w && w.rooms[1] && !rooms(layout).get(w.rooms[1])?.apartment ? 1 : -1;
    const pos: [number, number, number] =
      c.axis === 'x'
        ? [c.position[0] + 0.7, c.position[1] + 1.75, (w?.center ?? c.position[2]) + side * ((w?.thickness ?? 0.12) / 2 + 0.01)]
        : [c.position[0], c.position[1] + 2.25, c.position[2]];
    return [{ id: a.id, text: a.number, pos, floorId: a.floorId, base: c.position[1] }];
  });

  return (
    <group ref={root}>
      {layout.floors.map((f) => (
        <group key={f.id} name={`arch-floor:${f.id}`}>
          {meshes.out
            .filter((m) => m.group.startsWith(`${f.id}:`))
            .map((m) => (
              <primitive key={m.mesh.uuid} object={m.mesh} />
            ))}
          {plates
            .filter((p) => p.floorId === f.id)
            .map((p) => (
              <Plate key={p.id} text={p.text} position={p.pos} color={palette.plate} stubY={p.base + palette.stub - 0.12} presentation={presentation} />
            ))}
        </group>
      ))}
      {meshes.out
        .filter((m) => m.group.startsWith('ext:'))
        .map((m) => (
          <primitive key={m.mesh.uuid} object={m.mesh} />
        ))}
      {meshes.leaves.length > 0 && <primitive object={leafMesh} />}
      {layout.config.exterior.neighbors.map((n, i) => (
        <Neighbor key={i} n={n} atmos={atmos} P={palette} />
      ))}
    </group>
  );
}

const roomCache = new WeakMap<WorldLayout, Map<string, WorldLayout['config']['floors'][number]['rooms'][number]>>();
function rooms(layout: WorldLayout) {
  let m = roomCache.get(layout);
  if (!m) roomCache.set(layout, (m = new Map(layout.config.floors.flatMap((f) => f.rooms.map((r) => [r.id, r] as const)))));
  return m;
}

/** Slab finish textures (gạch bông cement tiles, terrazzo, plain tiles, concrete) drawn on canvas from the palette. */
const finishCache = new Map<string, CanvasTexture>();
export function finishTexture(pattern: string, colors: string[]): CanvasTexture {
  const key = `${pattern}|${colors.join(',')}`;
  let t = finishCache.get(key);
  if (t) return t;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const [a, b, d] = [colors[0] ?? '#cccccc', colors[1] ?? '#aaaaaa', colors[2] ?? colors[1] ?? '#999999'];
  g.fillStyle = a;
  g.fillRect(0, 0, 128, 128);
  if (pattern === 'gach-bong') {
    // Cement tile: quarter-flower motif in each corner + central rosette, thin grout lines.
    g.fillStyle = b;
    for (const [x, y] of [
      [0, 0],
      [128, 0],
      [0, 128],
      [128, 128],
    ] as const) {
      g.beginPath();
      g.arc(x, y, 34, 0, Math.PI * 2);
      g.fill();
    }
    g.fillStyle = d;
    g.save();
    g.translate(64, 64);
    for (let i = 0; i < 4; i++) {
      g.rotate(Math.PI / 2);
      g.beginPath();
      g.ellipse(0, -20, 9, 20, 0, 0, Math.PI * 2);
      g.fill();
    }
    g.restore();
    g.fillStyle = a;
    g.beginPath();
    g.arc(64, 64, 7, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = 'rgba(60,50,40,0.35)';
    g.lineWidth = 2;
    g.strokeRect(0, 0, 128, 128);
  } else if (pattern === 'terrazzo') {
    let s = 12345;
    for (let i = 0; i < 260; i++) {
      s = (Math.imul(s, 1103515245) + 12345) >>> 0;
      g.fillStyle = i % 3 ? b : d;
      g.globalAlpha = 0.55;
      g.fillRect(s % 128, (s >>> 8) % 128, 1 + (s % 3), 1 + ((s >>> 4) % 3));
    }
    g.globalAlpha = 1;
  } else if (pattern === 'tile') {
    g.fillStyle = b;
    g.fillRect(0, 0, 64, 64);
    g.fillRect(64, 64, 64, 64);
    g.strokeStyle = 'rgba(60,50,40,0.25)';
    g.lineWidth = 2;
    g.strokeRect(0, 0, 64, 64);
    g.strokeRect(64, 64, 64, 64);
  } else {
    let s = 777;
    for (let i = 0; i < 400; i++) {
      s = (Math.imul(s, 1103515245) + 12345) >>> 0;
      g.fillStyle = b;
      g.globalAlpha = 0.25;
      g.fillRect(s % 128, (s >>> 8) % 128, 3, 3);
    }
    g.globalAlpha = 1;
  }
  t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.wrapS = t.wrapT = RepeatWrapping;
  t.anisotropy = 4;
  finishCache.set(key, t);
  return t;
}

const glowUniform = { value: 0 };
/** Window glass whose glow follows the light level of the room behind it (per-vertex room index -> levels texture). */
function windowGlass(glow: string, levels: Texture | undefined, roomCount: number): MeshStandardMaterial {
  const m = new MeshStandardMaterial({ vertexColors: true, roughness: 0.2, transparent: true, opacity: 0.7, emissive: new Color(glow), emissiveIntensity: 1 });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.roomLevels = { value: levels ?? null };
    sh.uniforms.roomCount = { value: Math.max(1, roomCount) };
    sh.uniforms.glowK = glowUniform;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aRoom;\nvarying float vRoom;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRoom = aRoom;');
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>\nvarying float vRoom;\nuniform float glowK;\nuniform float roomCount;\n${levels ? 'uniform sampler2D roomLevels;' : ''}`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>\nfloat lvl = vRoom < 0.0 ? 0.0 : ${levels ? 'texture2D(roomLevels, vec2((vRoom + 0.5) / roomCount, 0.5)).r' : '1.0'};\ntotalEmissiveRadiance *= lvl * glowK;`,
      );
  };
  m.customProgramCacheKey = () => `windowGlass:${levels ? 1 : 0}`;
  return m;
}
