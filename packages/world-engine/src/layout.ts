import type { AssetRegistry, InteractionPoint, Vec3 } from '@scene-kit/asset-core';
import { buildArchitecture, stairOpenings, type Architecture } from './architecture.ts';
import { NavGraph } from './nav.ts';
import { expandUnits } from './templates.ts';
import { WorldConfig, type Floor, type PlacedObject, type Room } from './schema.ts';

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
export function buildWorld(input: unknown, registry: AssetRegistry, options?: { draftIssues?: string[] }): WorldLayout {
  const issues: string[] = [];
  const config = expandUnits(WorldConfig.parse(input), issues);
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

  const pieces: Piece[] = [];
  const slabs: SlabBox[] = [];
  const lights: LightSpec[] = [];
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
  const laneOf = (room: Room) => room.laneZ ?? config.laneZ;
  const floorsByElev = [...config.floors].sort((a, b) => a.elevation - b.elevation);
  for (let i = 0; procedural && i + 1 < floorsByElev.length; i++) {
    const [a, b] = [floorsByElev[i]!, floorsByElev[i + 1]!];
    if (Math.abs(a.elevation + a.height - b.elevation) > EPS)
      issues.push(`${b.id}: elevation ${b.elevation} != ${a.id} elevation + height (${a.elevation + a.height})`);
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

      // Slab (floor surface + structure), minus stair openings.
      for (const [i, [x0, z0, x1, z1]] of subtractRects([0, 0, w, d], [...room.slabOpenings, ...(stairHoles.get(room.id) ?? [])]).entries()) {
        slabs.push({
          key: `${room.id}:slab:${i}`,
          floorId: floor.id,
          roomId: room.id,
          min: [origin[0] + x0, origin[1] - floor.slab, origin[2] + z0],
          max: [origin[0] + x1, origin[1], origin[2] + z1],
          material: room.floorMaterial ?? null,
        });
        if (room.floorMaterial && !registry.has(room.floorMaterial)) issues.push(`${room.id}: unknown floor material ${room.floorMaterial}`);
      }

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
      pieces.push({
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
        pieces.push({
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
    if (ends[0] && ends[1]) nav.connect(ends[0], ends[1]);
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

  // Reachability from the main entrance (first room = lobby): all rooms, floors and anchors must connect.
  const unreachable = nav.unreachableFrom(rooms[0]?.centerNode ?? '');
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
    architecture,
    bounds,
  };
}

function footprint(w: number, d: number, yaw: number): [number, number] {
  const c = Math.abs(Math.cos(yaw));
  const s = Math.abs(Math.sin(yaw));
  return [(w * c + d * s) / 2, (w * s + d * c) / 2];
}
