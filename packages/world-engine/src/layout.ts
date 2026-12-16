import type { AssetRegistry, InteractionPoint, Vec3 } from '@scene-kit/asset-core';
import { buildArchitecture, stairOpenings, type Architecture } from './architecture.ts';
import { NavGraph } from './nav.ts';
import { expandUnits } from './templates.ts';
import { Room as RoomSchema, WorldConfig, type Floor, type PlacedObject, type Room } from './schema.ts';
import { pointInPolygon, polygonOf, validateTopology } from './topology.ts';

export interface Piece {
  key: string;
  assetId: string;
  position: Vec3; // world
  rotation: Vec3;
  scale: Vec3;
  tint?: string;
  floorId: string | null; // null = exterior
  roomId: string | null;
  role: 'wall' | 'object' | 'exterior';
}
export interface SlabBox {
  key: string;
  floorId: string;
  roomId: string;
  min: Vec3;
  max: Vec3;
  material: string | null;
  /** World x/z loops; renderer extrudes outline minus holes. Omit for box fast path. */
  polygon?: [number, number][];
  holes?: [number, number][][];
}
export interface LightSpec {
  key: string;
  floorId: string;
  roomId: string;
  position: Vec3;
  color: string;
  intensity: number;
  distance: number;
  castShadow: boolean;
}
export interface SignSpec {
  key: string;
  floorId: string;
  roomId: string;
  text: string;
  position: Vec3;
  width: number;
  color: string;
  flicker: boolean;
}
export interface InteractionSlot {
  id: string;
  ownerKey: string;
  floorId: string;
  roomId: string;
  assetId: string;
  action: InteractionPoint['action'];
  animation: string;
  position: Vec3; // world, where the character root goes
  yaw: number; // world facing
  nodeId: string; // nav node to stand on before snapping into the pose
}
export interface RoomInfo {
  id: string;
  floorId: string;
  type: Room['type'];
  label: string;
  min: Vec3;
  max: Vec3;
  centerNode: string;
}
export interface WorldLayout {
  config: WorldConfig;
  pieces: Piece[];
  slabs: SlabBox[];
  lights: LightSpec[];
  signs: SignSpec[];
  slots: InteractionSlot[];
  rooms: RoomInfo[];
  floors: { id: string; name: string; elevation: number; height: number; kind: Floor['kind'] }[];
  nav: NavGraph;
  entries: string[];
  exits: string[];
  /** Procedural walls/openings/stairs (null for legacy module construction). */
  architecture: Architecture | null;
  bounds: { min: Vec3; max: Vec3 };
}

export class WorldValidationError extends Error {
  readonly issues: string[];
  constructor(issues: string[]) {
    super(`Invalid world config:\n - ${issues.join('\n - ')}`);
    this.issues = issues;
  }
}

const EPS = 1e-3;
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const rotY = (p: Vec3, yaw: number): Vec3 => [p[0] * Math.cos(yaw) + p[2] * Math.sin(yaw), p[1], -p[0] * Math.sin(yaw) + p[2] * Math.cos(yaw)];
const add = (a: Vec3, b: Vec3): Vec3 => [r3(a[0] + b[0]), r3(a[1] + b[1]), r3(a[2] + b[2])];

/** Subtracts axis-aligned rect holes from a rect; returns remaining rects. Rects: [x0, z0, x1, z1]. */
export function subtractRects(base: [number, number, number, number], holes: [number, number, number, number][]): [number, number, number, number][] {
  let parts = [base];
  for (const h of holes) {
    const next: typeof parts = [];
    for (const [x0, z0, x1, z1] of parts) {
      const hx0 = Math.max(x0, h[0]);
      const hz0 = Math.max(z0, h[1]);
      const hx1 = Math.min(x1, h[2]);
      const hz1 = Math.min(z1, h[3]);
      if (hx0 >= hx1 - EPS || hz0 >= hz1 - EPS) {
        next.push([x0, z0, x1, z1]);
        continue;
      }
      if (hx0 > x0 + EPS) next.push([x0, z0, hx0, z1]);
      if (hx1 < x1 - EPS) next.push([hx1, z0, x1, z1]);
      if (hz0 > z0 + EPS) next.push([hx0, z0, hx1, hz0]);
      if (hz1 < z1 - EPS) next.push([hx0, hz1, hx1, z1]);
    }
    parts = next;
  }
  return parts;
}

/** Validates config + asset references and produces a render/simulation-ready layout. Pure, deterministic. */
export function buildWorld(input: unknown, registry: AssetRegistry, options?: { draftIssues?: string[]; props?: WorldConfig['props'] }): WorldLayout {
  const issues: string[] = [];
  const parsed = WorldConfig.parse(input);
  const config = structuredClone(expandUnits(WorldConfig.parse({ ...parsed, props: { ...(options?.props ?? {}), ...parsed.props } }), issues));
  // Apply building pose before topology noding. Site floors stay world-space.
  const buildings = new Map(config.buildings.map((building) => [building.id, building]));
  for (const link of config.verticalLinks) {
    if (link.type !== 'elevator' || !link.shaft || !link.floors?.length) continue;
    const floor = config.floors.find((candidate) => candidate.id === link.floors![0]);
    const building = floor && buildings.get(floor.buildingId);
    if (!building || floor?.buildingId === 'site' || (!building.rotation && !building.origin.some(Boolean))) continue;
    const yaw = (building.rotation * Math.PI) / 180;
    link.shaft = link.shaft.map(([x, z]) => [
      Math.round((x * Math.cos(yaw) + z * Math.sin(yaw) + building.origin[0]) * 1000) / 1000,
      Math.round((-x * Math.sin(yaw) + z * Math.cos(yaw) + building.origin[2]) * 1000) / 1000,
    ]);
  }
  for (const floor of config.floors) {
    const building = buildings.get(floor.buildingId);
    if (!building || floor.buildingId === 'site' || (!building.rotation && !building.origin.some(Boolean))) continue;
    const yaw = (building.rotation * Math.PI) / 180;
    const transform = ([x, z]: [number, number]): [number, number] => [
      Math.round((x * Math.cos(yaw) + z * Math.sin(yaw) + building.origin[0]) * 1000) / 1000,
      Math.round((-x * Math.sin(yaw) + z * Math.cos(yaw) + building.origin[2]) * 1000) / 1000,
    ];
    const oldRooms = new Map(floor.rooms.map((room) => [room.id, structuredClone(room)]));
    for (const room of floor.rooms) {
      const old = oldRooms.get(room.id)!;
      const polygon = polygonOf(old).map(transform);
      const xs = polygon.map((point) => point[0]),
        zs = polygon.map((point) => point[1]);
      const x0 = Math.min(...xs),
        z0 = Math.min(...zs);
      room.polygon = polygon;
      room.position = [x0, room.position[1] + building.origin[1], z0];
      room.size = [Math.max(...xs) - x0, room.size[1], Math.max(...zs) - z0];
      const local = ([x, y, z]: Vec3): Vec3 => {
        const p = transform([old.position[0] + x, old.position[2] + z]);
        return [p[0] - x0, y, p[1] - z0];
      };
      room.objects.forEach((object) => {
        object.position = local(object.position);
        object.rotation[1] += yaw;
      });
      room.lights.forEach((light) => {
        light.position = local(light.position);
      });
      room.signs.forEach((sign) => {
        sign.position = local(sign.position);
      });
      room.spots.forEach((spot) => {
        spot.position = local(spot.position);
      });
      const lane = transform([old.position[0] + old.size[0] / 2, old.position[2] + (old.laneZ ?? config.laneZ)]);
      room.laneZ = lane[1] - z0;
    }
    floor.voids.forEach((voidSpec) => {
      voidSpec.polygon = voidSpec.polygon.map(transform);
    });
    for (const door of floor.doors) {
      const a = oldRooms.get(door.between[0]);
      if (!a) continue;
      const b = door.between[1] === 'exterior' ? undefined : oldRooms.get(door.between[1]);
      const candidates = polygonOf(a).flatMap((p, i) => {
        const q = polygonOf(a)[(i + 1) % polygonOf(a).length]!;
        return (b ? polygonOf(b) : []).some((u, j) => {
          const v = polygonOf(b!)[(j + 1) % polygonOf(b!).length]!;
          const cross = (x: [number, number], y: [number, number]) => x[0] * y[1] - x[1] * y[0];
          const d: [number, number] = [q[0] - p[0], q[1] - p[1]];
          const e: [number, number] = [v[0] - u[0], v[1] - u[1]];
          if (Math.abs(cross(d, e)) >= EPS || Math.abs(cross(d, [u[0] - p[0], u[1] - p[1]])) >= EPS) return false;
          const axis = Math.abs(d[0]) >= Math.abs(d[1]) ? 0 : 1;
          return Math.min(Math.max(p[axis], q[axis]), Math.max(u[axis], v[axis])) > Math.max(Math.min(p[axis], q[axis]), Math.min(u[axis], v[axis])) + EPS;
        }) || !b
          ? [[p, q] as [[number, number], [number, number]]]
          : [];
      });
      const edge = candidates.find(([p, q]) =>
        Math.abs(p[1] - q[1]) < EPS
          ? door.at >= Math.min(p[0], q[0]) - EPS && door.at <= Math.max(p[0], q[0]) + EPS
          : door.at >= Math.min(p[1], q[1]) - EPS && door.at <= Math.max(p[1], q[1]) + EPS,
      );
      if (!edge) continue;
      const [p, q] = edge;
      const localPoint: [number, number] = Math.abs(p[1] - q[1]) < EPS ? [door.at, p[1]] : [p[0], door.at];
      const point = transform(localPoint);
      const tp = transform(p),
        tq = transform(q);
      door.at = Math.abs(tp[1] - tq[1]) < EPS ? point[0] : point[1];
    }
  }
  // Elevator shafts are generated spaces so walls and portals use same topology compiler as rooms.
  for (const link of config.verticalLinks) {
    if (link.type !== 'elevator' || !link.shaft || !link.floors || link.doorEdge === undefined) continue;
    const xs = [...new Set(link.shaft.map((p) => p[0]))].sort((a, b) => a - b);
    const zs = [...new Set(link.shaft.map((p) => p[1]))].sort((a, b) => a - b);
    if (xs.length !== 2 || zs.length !== 2 || link.shaft.some(([x, z]) => !xs.includes(x) || !zs.includes(z))) {
      issues.push(`elevator ${link.id}: shaft must be a rectangular polygon`);
      continue;
    }
    const [x0, x1] = xs as [number, number],
      [z0, z1] = zs as [number, number];
    const polygon: [number, number][] = [
      [x0, z0],
      [x1, z0],
      [x1, z1],
      [x0, z1],
    ];
    for (const [index, floorId] of link.floors.entries()) {
      const floor = config.floors.find((f) => f.id === floorId);
      if (!floor) {
        issues.push(`elevator ${link.id}: unknown floor ${floorId}`);
        continue;
      }
      const id = `elevator:${link.id}:${floor.id}`;
      if (floor.rooms.some((r) => r.id === id)) continue;
      floor.rooms.push(
        RoomSchema.parse({
          id,
          type: 'elevator',
          position: [x0, 0, z0],
          size: [x1 - x0, floor.height - floor.slab, z1 - z0],
          polygon,
          laneZ: (z1 - z0) / 2,
          slabOpenings: index ? [[0, 0, x1 - x0, z1 - z0]] : [],
        }),
      );
      const a = polygon[link.doorEdge]!,
        b = polygon[(link.doorEdge + 1) % 4]!;
      const horizontal = Math.abs(a[1] - b[1]) < EPS;
      const shared = floor.rooms
        .filter((room) => room.id !== id)
        .find((room) => {
          const p = polygonOf(room);
          return p.some((q, i) => {
            const r = p[(i + 1) % p.length]!;
            return horizontal
              ? Math.abs(q[1] - a[1]) < EPS &&
                  Math.abs(r[1] - a[1]) < EPS &&
                  Math.max(Math.min(q[0], r[0]), Math.min(a[0], b[0])) < Math.min(Math.max(q[0], r[0]), Math.max(a[0], b[0])) - EPS
              : Math.abs(q[0] - a[0]) < EPS &&
                  Math.abs(r[0] - a[0]) < EPS &&
                  Math.max(Math.min(q[1], r[1]), Math.min(a[1], b[1])) < Math.min(Math.max(q[1], r[1]), Math.max(a[1], b[1])) - EPS;
          });
        });
      if (!shared) {
        issues.push(`elevator ${link.id}: ${floor.id} doorEdge has no adjacent room`);
        continue;
      }
      floor.doors.push({
        id: `${link.id}:${floor.id}:door`,
        between: [id, shared.id],
        at: horizontal ? (a[0] + b[0]) / 2 : (a[1] + b[1]) / 2,
        width: Math.min(0.9, Math.hypot(a[0] - b[0], a[1] - b[1]) - 0.1),
        height: 2.1,
        style: 'metal',
      });
    }
  }
  const procedural = config.construction === 'procedural';
  const need = (id: string, where: string) => {
    if (id.startsWith('proc:')) {
      if (!config.props[id.slice(5)]) issues.push(`${where}: unknown procedural prop "${id}"`);
    } else if (!registry.has(id)) issues.push(`${where}: unknown asset "${id}"`);
    else if (!registry.get(id).model) issues.push(`${where}: asset "${id}" has no model`);
  };
  const m = config.module;
  if (!procedural) for (const k of ['wall', 'window', 'doorway', 'door', 'floorTile'] as const) need(m[k], `module.${k}`);
  if (!registry.has(m.slabMaterial)) issues.push(`module.slabMaterial: unknown asset "${m.slabMaterial}"`);

  validateTopology(config, issues);
  const floorById = new Map(config.floors.map((floor) => [floor.id, floor]));
  for (const link of config.verticalLinks)
    if (link.type === 'ramp') {
      const [lowerId, upperId] = link.floors;
      const lower = floorById.get(lowerId),
        upper = floorById.get(upperId);
      if (!lower || !upper) {
        issues.push(`ramp ${link.id}: unknown floor ${!lower ? lowerId : upperId}`);
        continue;
      }
      const floorOrder = config.floors.filter((floor) => floor.buildingId === lower.buildingId).sort((a, b) => a.elevation - b.elevation);
      const lowerIndex = floorOrder.findIndex((floor) => floor.id === lowerId),
        upperIndex = floorOrder.findIndex((floor) => floor.id === upperId);
      if (lower.buildingId !== upper.buildingId || upperIndex !== lowerIndex + 1)
        issues.push(`ramp ${link.id}: floors ${lowerId} and ${upperId} must be consecutive in the same building`);
      const contained = (floor: Floor) => floor.rooms.some((room) => link.footprint.every((point) => pointInPolygon(point, polygonOf(room))));
      if (!contained(lower)) issues.push(`ramp ${link.id}: footprint must be inside a room on lower floor ${lowerId}`);
      if (!contained(upper)) issues.push(`ramp ${link.id}: footprint must be inside a room on upper floor ${upperId}`);
      const bottom = link.footprint[link.bottomEdge]!,
        top = link.footprint[(link.bottomEdge + 2) % 4]!;
      const length = Math.hypot(top[0] - bottom[0], top[1] - bottom[1]);
      const slope = Math.abs(upper.elevation - lower.elevation) / length;
      if (slope > link.maxSlope) issues.push(`ramp ${link.id}: slope ${slope.toFixed(4)} exceeds max ${link.maxSlope}`);
    }

  const pieces: Piece[] = [];
  const slabs: SlabBox[] = [];
  const lights: LightSpec[] = [];
  const buildingById = new Map(config.buildings.map((b) => [b.id, b]));
  const buildingOf = (floor: Floor) =>
    buildingById.get(floor.buildingId) ?? (floor.buildingId === 'site' ? { id: 'site', origin: [0, 0, 0] as Vec3, rotation: 0 } : undefined);
  const worldPoint = (_floor: Floor, p: Vec3): Vec3 => p;
  for (const floor of config.floors) if (!buildingOf(floor)) issues.push(`${floor.id}: unknown building ${floor.buildingId}`);
  const signs: SignSpec[] = [];
  const slots: InteractionSlot[] = [];
  const rooms: RoomInfo[] = [];
  const nav = new NavGraph();
  const roomById = new Map<string, { room: Room; floor: Floor; origin: Vec3 }>();
  const laneNodes = new Map<string, { x: number; id: string }[]>(); // per room
  const blockers = new Map<string, { key: string; x0: number; z0: number; x1: number; z1: number }[]>(); // per room, solid footprints

  const ids = new Set<string>();
  for (const f of config.floors) {
    if (ids.has(f.id)) issues.push(`duplicate id ${f.id}`);
    ids.add(f.id);
    for (const r of f.rooms) {
      if (ids.has(r.id)) issues.push(`duplicate id ${r.id}`);
      ids.add(r.id);
    }
  }

  const stairHoles = procedural ? stairOpenings(config) : new Map<string, [number, number, number, number][]>();
  const rampHoles = new Map<string, [number, number][][]>();
  for (const link of config.verticalLinks)
    if (link.type === 'ramp') {
      const upperId = link.floors[1];
      for (const floor of config.floors)
        if (floor.id === upperId)
          for (const room of floor.rooms)
            if (link.footprint.every((point) => pointInPolygon(point, polygonOf(room)))) {
              rampHoles.set(room.id, [...(rampHoles.get(room.id) ?? []), link.footprint]);
              break;
            }
    }
  const laneOf = (room: Room) => room.laneZ ?? config.laneZ;
  const floorsByBuilding = new Map<string, Floor[]>();
  for (const floor of config.floors) floorsByBuilding.set(floor.buildingId, [...(floorsByBuilding.get(floor.buildingId) ?? []), floor]);
  for (const floors of floorsByBuilding.values()) {
    const floorsByElev = [...floors].sort((a, b) => a.elevation - b.elevation);
    for (let i = 0; procedural && i + 1 < floorsByElev.length; i++) {
      const [a, b] = [floorsByElev[i]!, floorsByElev[i + 1]!];
      if (Math.abs(a.elevation + a.height - b.elevation) > EPS)
        issues.push(`${b.id}: elevation ${b.elevation} != ${a.id} elevation + height (${a.elevation + a.height})`);
    }
  }
  for (const floor of config.floors) {
    const fr = floor.rooms;
    for (let i = 0; i < fr.length; i++)
      for (let j = i + 1; j < fr.length; j++) {
        const [a, b] = [fr[i]!, fr[j]!];
        const ox = Math.min(a.position[0] + a.size[0], b.position[0] + b.size[0]) - Math.max(a.position[0], b.position[0]);
        const oz = Math.min(a.position[2] + a.size[2], b.position[2] + b.size[2]) - Math.max(a.position[2], b.position[2]);
        if (ox > EPS && oz > EPS) issues.push(`${floor.id}: rooms ${a.id} and ${b.id} overlap`);
      }
    for (const room of floor.rooms) {
      if (room.size.some((v) => v <= 0) || laneOf(room) < 0 || laneOf(room) > room.size[2]) issues.push(`${room.id}: invalid size or lane outside the room`);
      if (procedural && room.size[1] > floor.height - floor.slab + EPS) issues.push(`${room.id}: taller than its floor (${floor.height - floor.slab})`);
      const origin: Vec3 = [room.position[0], floor.elevation + room.position[1], room.position[2]];
      roomById.set(room.id, { room, floor, origin });
      const [w, h, d] = room.size;
      const min: Vec3 = origin;
      const max: Vec3 = [origin[0] + w, origin[1] + h, origin[2] + d];
      const laneZ = origin[2] + laneOf(room);
      const centerNode = room.id;
      nav.addNode(centerNode, [r3(origin[0] + w / 2), origin[1], r3(laneZ)], floor.id, room.id);
      laneNodes.set(room.id, [{ x: origin[0] + w / 2, id: centerNode }]);
      rooms.push({ id: room.id, floorId: floor.id, type: room.type, label: room.label ?? room.id, min, max, centerNode });

      // Slab = room outline minus floor voids and rectangular stair cuts. Renderer extrudes this shape directly.
      const outline = polygonOf(room);
      const holes = [...floor.voids.map((v) => v.polygon).filter((hole) => pointInPolygon(hole[0]!, outline)), ...(rampHoles.get(room.id) ?? [])];
      for (const [x0, z0, x1, z1] of [...room.slabOpenings, ...(stairHoles.get(room.id) ?? [])])
        holes.push([
          [origin[0] + x0, origin[2] + z0],
          [origin[0] + x1, origin[2] + z0],
          [origin[0] + x1, origin[2] + z1],
          [origin[0] + x0, origin[2] + z1],
        ]);
      slabs.push({
        key: `${room.id}:slab`,
        floorId: floor.id,
        roomId: room.id,
        min: [Math.min(...outline.map((p) => p[0])), origin[1] - floor.slab, Math.min(...outline.map((p) => p[1]))],
        max: [Math.max(...outline.map((p) => p[0])), origin[1], Math.max(...outline.map((p) => p[1]))],
        polygon: outline,
        holes,
        material: room.floorMaterial ?? null,
      });
      if (room.floorMaterial && !registry.has(room.floorMaterial)) issues.push(`${room.id}: unknown floor material ${room.floorMaterial}`);

      // Enclosed rooms on the roof (stair housing) get a roof cap.
      if (procedural && floor.kind === 'rooftop' && room.type !== 'rooftop')
        slabs.push({
          key: `${room.id}:cap`,
          floorId: floor.id,
          roomId: room.id,
          min: [origin[0], origin[1] + h, origin[2]],
          max: [origin[0] + w, origin[1] + h + 0.15, origin[2] + d],
          material: null,
        });
      if (!procedural) buildModuleWalls(room, floor, origin);

      for (const [i, l] of room.lights.entries()) {
        lights.push({
          key: `${room.id}:light:${i}`,
          floorId: floor.id,
          roomId: room.id,
          position: add(origin, l.position),
          color: l.color,
          intensity: l.intensity,
          distance: l.distance,
          castShadow: l.castShadow,
        });
      }
      for (const [i, sg] of room.signs.entries()) {
        signs.push({
          key: `${room.id}:sign:${i}`,
          floorId: floor.id,
          roomId: room.id,
          text: sg.text,
          position: add(origin, sg.position),
          width: sg.width,
          color: sg.color,
          flicker: sg.flicker,
        });
      }
      for (const s of room.spots) {
        const id = `${room.id}:${s.id}`;
        const p = add(origin, s.position);
        nav.addNode(id, p, floor.id, room.id);
        attachToLane(id, p);
      }

      room.objects.forEach((o, oi) => placeObject(o, oi, floor.id, room, origin));
    }
  }

  function buildModuleWalls(room: Room, floor: Floor, origin: Vec3) {
    const [w, h, d] = room.size;
    /** Legacy modules have no topology. Canonical owner prevents shared-edge duplicates. */
    const owns = (axis: 'x' | 'z', line: number, from: number, to: number) =>
      !floor.rooms.some((other) => {
        if (other.id >= room.id) return false;
        const ox0 = other.position[0],
          ox1 = ox0 + other.size[0],
          oz0 = other.position[2],
          oz1 = oz0 + other.size[2];
        return axis === 'x'
          ? (Math.abs(oz0 - line) < EPS || Math.abs(oz1 - line) < EPS) && Math.max(from, ox0) < Math.min(to, ox1) - EPS
          : (Math.abs(ox0 - line) < EPS || Math.abs(ox1 - line) < EPS) && Math.max(from, oz0) < Math.min(to, oz1) - EPS;
      });
    const addWall = (axis: 'x' | 'z', line: number, from: number, to: number, piece: Piece) => {
      if (owns(axis, line, from, to)) pieces.push(piece);
    };
    // Walls: modules of fixed width; stretched vertically to the interior height.
    const mod = registry.has(m.wall) ? registry.get(m.wall).dimensions : null;
    const sy = mod ? h / mod.height : 1;
    const asset = (s: string) => (s === 'window' ? m.window : s === 'doorway' || s === 'door' ? m.doorway : m.wall);
    const nBack = Math.round(w / m.width);
    if (Math.abs(nBack * m.width - w) > EPS) issues.push(`${room.id}: width ${w} is not a multiple of module ${m.width}`);
    const back = room.walls.back ?? Array(nBack).fill('wall');
    if (back.length !== nBack) issues.push(`${room.id}: walls.back needs ${nBack} entries`);
    back.forEach((spec, i) => {
      if (spec === 'none') return;
      const pos: Vec3 = [origin[0] + (i + 0.5) * m.width, origin[1], origin[2]];
      addWall('x', origin[2], pos[0] - m.width / 2, pos[0] + m.width / 2, {
        key: `${room.id}:back:${i}`,
        assetId: asset(spec),
        position: pos,
        rotation: [0, 0, 0],
        scale: [1, sy, 1],
        tint: room.wallTint,
        floorId: floor.id,
        roomId: room.id,
        role: 'wall',
      });
      if (spec === 'door')
        pieces.push({
          key: `${room.id}:back:${i}:door`,
          assetId: m.door,
          position: [pos[0], pos[1], pos[2] + 0.02],
          rotation: [0, 0, 0],
          scale: [1, 1, 1],
          floorId: floor.id,
          roomId: room.id,
          role: 'object',
        });
    });
    const nSide = Math.round(d / m.width);
    const laneModule = Math.min(nSide - 1, Math.floor(config.laneZ / m.width));
    for (const side of ['left', 'right'] as const) {
      const spec = room.walls[side];
      if (spec === 'none') continue;
      const x = side === 'left' ? origin[0] : origin[0] + w;
      for (let j = 0; j < nSide; j++) {
        const s = j === laneModule ? spec : spec === 'window' ? 'window' : 'wall';
        const pos: Vec3 = [x, origin[1], origin[2] + (j + 0.5) * m.width];
        addWall('z', x, pos[2] - m.width / 2, pos[2] + m.width / 2, {
          key: `${room.id}:${side}:${j}`,
          assetId: asset(s),
          position: pos,
          rotation: [0, Math.PI / 2, 0],
          scale: [1, sy, 1],
          tint: room.wallTint,
          floorId: floor.id,
          roomId: room.id,
          role: 'wall',
        });
      }
    }
  }

  function attachToLane(nodeId: string, p: Vec3) {
    const info = nav.node(nodeId);
    const rid = info.roomId!;
    const { origin } = roomById.get(rid)!;
    const laneZ = r3(origin[2] + laneOf(roomById.get(rid)!.room));
    if (Math.abs(p[2] - laneZ) < EPS) {
      laneNodes.get(rid)!.push({ x: p[0], id: nodeId });
      return;
    }
    const laneId = `${nodeId}:lane`;
    nav.addNode(laneId, [r3(p[0]), origin[1], laneZ], info.floorId, rid);
    laneNodes.get(rid)!.push({ x: p[0], id: laneId });
    nav.connect(laneId, nodeId);
  }

  function placeObject(o: PlacedObject, oi: number, floorId: string, room: Room, origin: Vec3) {
    const where = `${room.id}.objects[${oi}]`;
    need(o.assetId, where);
    const proc = o.assetId.startsWith('proc:') ? config.props[o.assetId.slice(5)] : undefined;
    if (!proc && !registry.has(o.assetId)) return;
    const entry = proc
      ? { dimensions: proc, collision: { type: proc.solid ? 'box' : 'none' }, interactionPoints: [] as InteractionPoint[] }
      : registry.get(o.assetId);
    const pos = add(origin, o.position);
    const key = `${room.id}:${o.id ?? oi}`;
    pieces.push({ key, assetId: o.assetId, position: pos, rotation: o.rotation, scale: o.scale, tint: o.tint, floorId, roomId: room.id, role: 'object' });
    // Footprint must stay inside the room.
    if (entry.dimensions) {
      const [hw, hd] = footprint(entry.dimensions.width * o.scale[0], entry.dimensions.depth * o.scale[2], o.rotation[1]);
      const [x, , z] = o.position;
      // Procedural walls straddle shared room edges: keep floor-standing furniture clear of half an interior wall
      // (thin wall-mounted / decorative pieces may sit on the wall face).
      const standing = entry.collision.type === 'box' && entry.dimensions.height > 0.15 && o.position[1] < 1;
      const tol = procedural && standing ? -config.structure.interiorWall / 2 + 0.01 : 0.05;
      if (x - hw < -tol || x + hw > room.size[0] + tol || z - hd < -tol || z + hd > room.size[2] + tol) {
        issues.push(`${where} (${o.assetId}) extends outside room ${room.id}`);
      }
      const [wx, , wz] = pos;
      // Wall/ceiling-mounted pieces (base above 1 m: fans, shelves, hoods) don't obstruct walking.
      const solid = entry.collision.type === 'box' && entry.dimensions.height > 0.15 && o.position[1] < 1;
      if (solid) {
        blockers.set(room.id, [...(blockers.get(room.id) ?? []), { key, x0: wx - hw, z0: wz - hd, x1: wx + hw, z1: wz + hd }]);
      }
      const lane = laneOf(room);
      if (solid && z - hd < lane + 0.25 && z + hd > lane - 0.25 && room.type !== 'stairwell') {
        issues.push(`${where} (${o.assetId}) blocks the walking lane at z=${lane}`);
      }
    }
    if (!o.interactive) return;
    for (const ip of entry.interactionPoints) {
      const yaw = o.rotation[1];
      const local = rotY([ip.position[0] * o.scale[0], ip.position[1] * o.scale[1], ip.position[2] * o.scale[2]], yaw);
      const world = add(pos, local);
      const id = `${key}:${ip.id}`;
      const ground: Vec3 = [world[0], origin[1], world[2]];
      nav.addNode(id, ground, floorId, room.id);
      attachToLane(id, ground);
      slots.push({
        id,
        ownerKey: key,
        floorId,
        roomId: room.id,
        assetId: o.assetId,
        action: ip.action,
        animation: ip.animation,
        position: world,
        yaw: yaw + ip.rotation[1],
        nodeId: id,
      });
    }
  }

  // Legacy doorways between horizontally adjacent rooms on the same floor.
  for (const floor of procedural ? [] : config.floors) {
    const sorted = [...floor.rooms].sort((a, b) => a.position[0] - b.position[0]);
    for (let i = 0; i + 1 < sorted.length; i++) {
      const a = sorted[i]!;
      const b = sorted[i + 1]!;
      const x = a.position[0] + a.size[0];
      if (Math.abs(x - b.position[0]) > EPS) continue;
      const partition = b.walls.left !== 'none' ? b.walls.left : a.walls.right;
      if (partition === 'wall' || partition === 'window') continue;
      const ra = roomById.get(a.id)!;
      const id = `${floor.id}:door@${r3(x)}`;
      nav.addNode(id, [r3(x), ra.origin[1], r3(ra.origin[2] + config.laneZ)], floor.id, null);
      laneNodes.get(a.id)!.push({ x: x - 0.01, id });
      laneNodes.get(b.id)!.push({ x: x + 0.01, id });
    }
  }

  for (const c of config.connections) {
    const ends = [c.from, c.to].map((e, i) => {
      const r = roomById.get(e.room);
      if (!r) {
        issues.push(`connection ${c.id}: unknown room ${e.room}`);
        return null;
      }
      const id = `${c.id}:${i ? 'to' : 'from'}`;
      const p = add(r.origin, e.position);
      nav.addNode(id, p, r.floor.id, e.room);
      attachToLane(id, p);
      return id;
    });
    if (ends[0] && ends[1]) nav.connect(ends[0], ends[1], { kind: c.type === 'path' ? 'path' : c.type });
  }
  for (const c of config.verticalLinks) {
    if (c.type === 'ramp') {
      const [lowerId, upperId] = c.floors;
      const lower = config.floors.find((floor) => floor.id === lowerId)!,
        upper = config.floors.find((floor) => floor.id === upperId)!;
      const point = (edge: number) => {
        const a = c.footprint[edge]!,
          b = c.footprint[(edge + 1) % 4]!;
        return [r3((a[0] + b[0]) / 2), r3((a[1] + b[1]) / 2)] as [number, number];
      };
      const bottom = point(c.bottomEdge),
        top = point((c.bottomEdge + 2) % 4);
      const findRoom = (floor: Floor) => floor.rooms.find((room) => c.footprint.every((p) => pointInPolygon(p, polygonOf(room))));
      const lowerRoom = findRoom(lower),
        upperRoom = findRoom(upper);
      if (!lowerRoom || !upperRoom) continue;
      const endpoints = [
        { id: `ramp:${c.id}:lower`, floor: lower, room: lowerRoom, p: bottom },
        { id: `ramp:${c.id}:upper`, floor: upper, room: upperRoom, p: top },
      ];
      for (const end of endpoints) {
        const origin = roomById.get(end.room.id)!.origin;
        const position: Vec3 = [end.p[0], origin[1], end.p[1]];
        nav.addNode(end.id, position, end.floor.id, end.room.id);
        attachToLane(end.id, position);
      }
      nav.connect(endpoints[0]!.id, endpoints[1]!.id, { kind: 'ramp', linkId: c.id, traversal: { speed: c.speed ?? 1.3 * 0.8 } });
    }
    if (c.type === 'elevator' && c.floors && c.shaft && c.doorEdge !== undefined) {
      const floors = c.floors.map((id) => config.floors.find((f) => f.id === id));
      if (floors.some((f) => !f)) {
        issues.push(`elevator ${c.id}: unknown floor`);
        continue;
      }
      const edge = [c.shaft[c.doorEdge]!, c.shaft[(c.doorEdge + 1) % c.shaft.length]!];
      const [a, b] = edge as [[number, number], [number, number]];
      const door: Vec3 = [(a[0] + b[0]) / 2, 0, (a[1] + b[1]) / 2];
      const nodes: string[] = [];
      for (const floor of floors as Floor[]) {
        const room = floor.rooms.find((r) => r.id === `elevator:${c.id}:${floor.id}`);
        if (!room) {
          issues.push(`elevator ${c.id}: ${floor.id} needs matching elevator shaft room`);
          continue;
        }
        const id = `${c.id}:${floor.id}`;
        const p = worldPoint(floor, [door[0], floor.elevation, door[2]]);
        nav.addNode(id, p, floor.id, room.id);
        attachToLane(id, p);
        nodes.push(id);
      }
      for (let i = 1; i < nodes.length; i++)
        nav.connect(nodes[i - 1]!, nodes[i]!, {
          kind: 'elevator',
          linkId: c.id,
          traversal: { waitSeconds: c.waitSeconds, secondsPerFloor: c.secondsPerFloor },
        });
      continue;
    }
    if (c.type === 'ramp' || !c.from || !c.to) continue;
    const ends = [c.from, c.to].map((e, i) => {
      const r = roomById.get(e.room);
      if (!r) {
        issues.push(`connection ${c.id}: unknown room ${e.room}`);
        return null;
      }
      const id = `${c.id}:${i ? 'to' : 'from'}`;
      const p = add(r.origin, e.position);
      nav.addNode(id, p, r.floor.id, e.room);
      attachToLane(id, p);
      return id;
    });
    if (ends[0] && ends[1]) nav.connect(ends[0], ends[1], { kind: c.type, linkId: c.id, traversal: c.traversal });
  }

  // Approach segments (lane -> interaction point) must not pass through other furniture.
  for (const slot of slots) {
    const p = nav.node(slot.nodeId).position;
    const { origin, room } = roomById.get(slot.roomId)!;
    const laneZ = origin[2] + laneOf(room);
    for (const b of blockers.get(slot.roomId) ?? []) {
      if (b.key === slot.ownerKey) continue;
      const [z0, z1] = [Math.min(p[2], laneZ), Math.max(p[2], laneZ)];
      if (p[0] > b.x0 + 0.05 && p[0] < b.x1 - 0.05 && z1 > b.z0 + 0.05 && z0 < b.z1 - 0.05) {
        issues.push(`slot ${slot.id}: approach from lane crosses ${b.key}`);
      }
    }
  }

  const architecture = procedural ? buildArchitecture(config, nav, laneNodes, attachToLane, issues) : null;
  if (architecture) {
    // Doorways must stay clear: no solid furniture within 0.7 m either side of a door.
    for (const c of architecture.connections) {
      if (c.kind !== 'door') continue;
      const [x, , z] = c.position;
      const [hx, hz] = c.axis === 'x' ? [0.45, 0.7] : [0.7, 0.45];
      for (const rid of c.rooms)
        for (const b of rid ? (blockers.get(rid) ?? []) : [])
          if (b.x0 < x + hx && b.x1 > x - hx && b.z0 < z + hz && b.z1 > z - hz) issues.push(`door ${c.id}: blocked by ${b.key}`);
    }
    // Every apartment needs an entrance from shared circulation (a door to a room outside the apartment).
    const apt = (rid: string | null) => (rid ? roomById.get(rid)?.room.apartment : undefined);
    for (const a of config.apartments) {
      if (!config.floors.some((f) => f.rooms.some((r) => r.apartment === a.id))) issues.push(`apartment ${a.id}: has no rooms`);
      else if (!architecture.connections.some((c) => c.kind === 'door' && c.rooms.some((r) => apt(r) === a.id) && c.rooms.some((r) => apt(r) !== a.id)))
        issues.push(`apartment ${a.id}: no entrance from shared circulation`);
    }
  }

  // Chain lane nodes left-to-right inside each room.
  for (const list of laneNodes.values()) {
    list.sort((p, q) => p.x - q.x || p.id.localeCompare(q.id));
    for (let i = 0; i + 1 < list.length; i++) if (list[i]!.id !== list[i + 1]!.id) nav.connect(list[i]!.id, list[i + 1]!.id);
  }

  for (const [oi, o] of config.exterior.objects.entries()) {
    need(o.assetId, `exterior.objects[${oi}]`);
    pieces.push({
      key: `ext:${o.id ?? oi}`,
      assetId: o.assetId,
      position: o.position,
      rotation: o.rotation,
      scale: o.scale,
      tint: o.tint,
      floorId: null,
      roomId: null,
      role: 'exterior',
    });
  }
  for (const s of config.exterior.spots) nav.addNode(`ext:${s.id}`, s.position, null, null);
  for (const s of config.exterior.spots) {
    for (const l of s.links) {
      const target = nav.has(l) ? l : nav.has(`ext:${l}`) ? `ext:${l}` : null;
      if (!target) issues.push(`exterior spot ${s.id}: unknown link ${l}`);
      else nav.connect(`ext:${s.id}`, target);
    }
  }

  // Validate connectivity from configured entry.
  const unreachable = config.entry ? nav.unreachableFrom(config.entry) : [];
  if (unreachable.length) issues.push(`unreachable nav nodes: ${unreachable.slice(0, 8).join(', ')}${unreachable.length > 8 ? '...' : ''}`);
  if (issues.length && !options?.draftIssues) throw new WorldValidationError(issues);
  options?.draftIssues?.push(...issues);

  const all = [...rooms.flatMap((r) => [r.min, r.max])];
  const bounds = {
    min: [0, 1, 2].map((k) => Math.min(...all.map((p) => p[k]!))) as Vec3,
    max: [0, 1, 2].map((k) => Math.max(...all.map((p) => p[k]!))) as Vec3,
  };
  return {
    config,
    pieces,
    slabs,
    lights,
    signs,
    slots,
    rooms,
    floors: config.floors.map((f) => ({ id: f.id, name: f.name ?? f.id, elevation: f.elevation, height: f.height, kind: f.kind })),
    nav,
    entries: config.entry && nav.has(config.entry) ? [config.entry] : [],
    exits: config.exits.filter((id) => nav.has(id)),
    architecture,
    bounds,
  };
}

function footprint(w: number, d: number, yaw: number): [number, number] {
  const c = Math.abs(Math.cos(yaw));
  const s = Math.abs(Math.sin(yaw));
  return [(w * c + d * s) / 2, (w * s + d * c) / 2];
}
