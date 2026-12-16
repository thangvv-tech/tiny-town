import type { Vec3 } from '@scene-kit/asset-core';
import type { NavGraph } from './nav.ts';
import type { Floor, Room, WorldConfig } from './schema.ts';
import { pointInPolygon, polygonOf, type Point2 } from './topology.ts';

/** Procedural construction from canonical room-edge topology. */
export type WallKind = 'wall' | 'railing' | 'shopfront' | 'parapet';
export interface Opening {
  id: string;
  kind: 'door' | 'window';
  /** Metres from `WallPiece.points[0]`, along the segment. */
  at: number;
  width: number;
  sill: number;
  height: number;
  style: string;
}
export interface WallPiece {
  key: string;
  floorId: string;
  /** Compatibility fields for axis-aligned consumers. */
  axis: 'x' | 'z';
  line: number;
  center: number;
  from: number;
  to: number;
  /** Segment endpoints on the room boundary, ordered along canonical line direction. */
  points: [Point2, Point2];
  /** Centre displacement along the segment's left normal. Exterior walls move outward. */
  normalOffset: number;
  y0: number;
  height: number;
  thickness: number;
  kind: WallKind;
  finish?: string;
  /** Rooms on right/left of `points[0] -> points[1]`; null denotes outdoors. */
  rooms: [string | null, string | null];
  exterior: boolean;
  cut: boolean;
  faceRoom: string | null;
  openings: Opening[];
}
export interface StairFlight { key: string; floorId: string; stairwell: string; from: Vec3; to: Vec3; width: number; riser: number }
export interface Landing { key: string; floorId: string; min: Vec3; max: Vec3 }
export interface RampSurface { id: string; floorId: string; lower: Vec3; upper: Vec3; width: number; length: number; railing: boolean }
export interface Architecture {
  ramps: RampSurface[];
  walls: WallPiece[];
  flights: StairFlight[];
  landings: Landing[];
  elevators: { id: string; floorId: string; min: Vec3; max: Vec3; doorId: string }[];
  connections: { id: string; floorId: string; position: Vec3; axis: 'x' | 'z'; rooms: [string, string | null]; kind: 'door' | 'open' }[];
}

interface RoomRect { room: Room; floor: Floor; x0: number; x1: number; z0: number; z1: number; y: number; laneZ: number }
interface EdgeRecord {
  room: Room;
  rect: RoomRect;
  a: Point2;
  b: Point2;
  kind: string;
  set: boolean;
  interior: 1 | -1;
  thickness?: number;
}
interface LineGroup { u: Point2; n: Point2; offset: number; edges: EdgeRecord[] }
interface Atom {
  floor: Floor;
  a: Point2;
  b: Point2;
  rooms: [string | null, string | null];
  kind: WallKind;
  thickness: number;
  finish?: string;
  normalOffset: number;
  y0: number;
  height: number;
}

const EPS = 1e-4;
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const dot = (a: Point2, b: Point2) => a[0] * b[0] + a[1] * b[1];
const cross = (a: Point2, b: Point2) => a[0] * b[1] - a[1] * b[0];
const sub = (a: Point2, b: Point2): Point2 => [a[0] - b[0], a[1] - b[1]];
const add = (a: Point2, b: Point2, k = 1): Point2 => [r3(a[0] + b[0] * k), r3(a[1] + b[1] * k)];
const length = (a: Point2) => Math.hypot(a[0], a[1]);
const pointOn = (a: Point2, u: Point2, t: number): Point2 => add(a, u, t);
const strength: Record<string, number> = { none: 0, open: 0, parapet: 1, railing: 2, shopfront: 3, wall: 4 };
const same = (a: number, b: number) => Math.abs(a - b) < EPS;

function canonicalDirection(a: Point2, b: Point2): Point2 {
  const d = sub(b, a);
  const l = length(d) || 1;
  let u: Point2 = [d[0] / l, d[1] / l];
  if (u[0] < -EPS || (Math.abs(u[0]) <= EPS && u[1] < 0)) u = [-u[0], -u[1]];
  return u;
}
function edgeKind(room: Room, a: Point2, b: Point2): { kind: string; set: boolean } {
  const [x0, z0] = [room.position[0], room.position[2]];
  const [x1, z1] = [x0 + room.size[0], z0 + room.size[2]];
  const e = room.edges;
  const side = Math.abs(a[1] - z0) < EPS && Math.abs(b[1] - z0) < EPS ? 'back'
    : Math.abs(a[1] - z1) < EPS && Math.abs(b[1] - z1) < EPS ? 'front'
      : Math.abs(a[0] - x0) < EPS && Math.abs(b[0] - x0) < EPS ? 'left'
        : Math.abs(a[0] - x1) < EPS && Math.abs(b[0] - x1) < EPS ? 'right' : null;
  const value = side ? e[side] : undefined;
  return { kind: value ?? 'wall', set: value !== undefined };
}
function polygonArea(poly: Point2[]) {
  return poly.reduce((sum, a, i) => sum + cross(a, poly[(i + 1) % poly.length]!), 0) / 2;
}
function roomPair(rooms: [string | null, string | null]) { return [...rooms].sort((a, b) => (a ?? '').localeCompare(b ?? '')).join('|'); }
function axisFields(a: Point2, b: Point2, offset: number) {
  const horizontal = Math.abs(a[1] - b[1]) < EPS;
  const axis: 'x' | 'z' = horizontal ? 'x' : 'z';
  const line = horizontal ? a[1] : a[0];
  const center = horizontal ? line + offset : line - offset;
  return { axis, line: r3(line), center: r3(center), from: r3(horizontal ? a[0] : a[1]), to: r3(horizontal ? b[0] : b[1]) };
}
function wallKey(floor: Floor, a: Point2, b: Point2, rooms: [string | null, string | null], ordinal: number) {
  if (Math.abs(a[1] - b[1]) < EPS) return `${floor.id}:x@${r3(a[1])}:${r3(a[0])}`;
  if (Math.abs(a[0] - b[0]) < EPS) return `${floor.id}:z@${r3(a[0])}:${r3(a[1])}`;
  return `${floor.id}:${roomPair(rooms)}:${ordinal}`;
}

export function stairOpenings(config: WorldConfig): Map<string, [number, number, number, number][]> {
  const out = new Map<string, [number, number, number, number][]>();
  for (const group of stairGroups(config).values())
    for (const { room } of group.slice(1)) out.set(room.id, [[0, 0, room.size[0], room.size[2] - config.structure.stairLanding]]);
  return out;
}
function stairSettings(config: WorldConfig, stairwell: string) {
  const link = config.verticalLinks.find((candidate) => candidate.type === 'stairs' && candidate.stairwell === stairwell);
  return { riser: link?.type === 'stairs' ? link.stairs.riser : config.structure.stairRiser, width: link?.type === 'stairs' ? (link.stairs.width ?? config.structure.stairWidth) : config.structure.stairWidth };
}
function stairGroups(config: WorldConfig) {
  const groups = new Map<string, { room: Room; floor: Floor }[]>();
  for (const floor of config.floors) for (const room of floor.rooms)
    if (room.stairwell) groups.set(room.stairwell, [...(groups.get(room.stairwell) ?? []), { room, floor }]);
  for (const group of groups.values()) group.sort((a, b) => a.floor.elevation - b.floor.elevation);
  return groups;
}

export function buildArchitecture(
  config: WorldConfig,
  nav: NavGraph,
  laneNodes: Map<string, { x: number; id: string }[]>,
  attachToLane: (nodeId: string, p: Vec3) => void,
  issues: string[],
): Architecture {
  const walls: WallPiece[] = [];
  const ramps: Architecture['ramps'] = [];
  const flights: StairFlight[] = [];
  const landings: Landing[] = [];
  const elevators: Architecture['elevators'] = [];
  const connections: Architecture['connections'] = [];
  const rects = new Map<string, RoomRect>();
  for (const floor of config.floors) for (const room of floor.rooms) {
    const x0 = room.position[0], z0 = room.position[2];
    rects.set(room.id, { room, floor, x0, x1: x0 + room.size[0], z0, z1: z0 + room.size[2], y: floor.elevation + room.position[1], laneZ: z0 + (room.laneZ ?? config.laneZ) });
  }

  for (const floor of config.floors) {
    const groups: LineGroup[] = [];
    for (const room of floor.rooms) {
      const rect = rects.get(room.id)!;
      const poly = polygonOf(room);
      const winding: 1 | -1 = polygonArea(poly) >= 0 ? 1 : -1;
      for (let i = 0; i < poly.length; i++) {
        const a = poly[i]!, b = poly[(i + 1) % poly.length]!;
        const u = canonicalDirection(a, b), n: Point2 = [-u[1], u[0]], offset = dot(n, a);
        const { kind, set } = edgeKind(room, a, b);
        const aligned = dot(sub(b, a), u) >= 0 ? 1 : -1;
        const edge: EdgeRecord = { room, rect, a, b, kind, set, interior: (winding * aligned) as 1 | -1, thickness: room.edgeThickness[String(i)] };
        let group = groups.find((g) => Math.abs(cross(g.u, u)) < EPS && Math.abs(g.offset - offset) < EPS);
        if (!group) groups.push((group = { u, n, offset, edges: [] }));
        group.edges.push(edge);
      }
    }

    const atoms: Atom[] = [];
    for (const group of groups) {
      const origin: Point2 = [group.n[0] * group.offset, group.n[1] * group.offset];
      const cuts = [...new Set(group.edges.flatMap((e) => [dot(group.u, e.a), dot(group.u, e.b)]).map((v) => Math.round(v / EPS) * EPS))].sort((a, b) => a - b);
      for (let i = 0; i + 1 < cuts.length; i++) {
        const [t0, t1] = [cuts[i]!, cuts[i + 1]!];
        if (t1 - t0 < EPS) continue;
        const mid = (t0 + t1) / 2;
        const covering = group.edges.filter((e) => {
          const lo = Math.min(dot(group.u, e.a), dot(group.u, e.b));
          const hi = Math.max(dot(group.u, e.a), dot(group.u, e.b));
          return mid > lo - EPS && mid < hi + EPS;
        });
        const byRoom = new Map<string, EdgeRecord>();
        for (const edge of covering) byRoom.set(edge.room.id, edge);
        if (byRoom.size > 2) {
          issues.push(`${floor.id}: more than two rooms share wall interval at ${r3(mid)}`);
          continue;
        }
        if (!byRoom.size) continue;
        const sides: [EdgeRecord | undefined, EdgeRecord | undefined] = [undefined, undefined];
        for (const edge of byRoom.values()) sides[edge.interior > 0 ? 1 : 0] = edge;
        if (sides[0] && sides[1] && ((sides[0].kind === 'open' && (sides[1].kind === 'open' || !sides[1].set)) || (sides[1].kind === 'open' && !sides[0].set))) {
          const a = pointOn(origin, group.u, t0), b = pointOn(origin, group.u, t1);
          addConnection(`open:${[sides[0].room.id, sides[1].room.id].sort().join('|')}@${r3(group.offset)}`, floor, a, b, sides[0].rect, sides[1].rect, 'open');
          continue;
        }
        const exterior = !sides[0] || !sides[1];
        const owner = sides[0] ?? sides[1]!;
        const override = config.wallOverrides.find((o) => roomPair(o.rooms) === roomPair([sides[0]?.room.id ?? null, sides[1]?.room.id ?? null]));
        const declared = [sides[0]?.kind, sides[1]?.kind].filter((v): v is string => !!v && v !== 'open');
        let kind = declared.sort((a, b) => strength[b]! - strength[a]!)[0] ?? 'none';
        if (exterior && kind === 'wall' && !owner.set && (owner.room.type === 'balcony' || owner.room.type === 'terrace')) kind = 'railing';
        if (override?.kind) kind = override.kind;
        if (kind === 'none') continue;
        const thickness = override?.thickness ?? Math.max(...[...byRoom.values()].map((edge) => edge.thickness ?? (kind === 'railing' ? 0.06 : exterior ? config.structure.exteriorWall : config.structure.interiorWall)));
        const a = pointOn(origin, group.u, t0), b = pointOn(origin, group.u, t1);
        atoms.push({
          floor, a, b, rooms: [sides[0]?.room.id ?? null, sides[1]?.room.id ?? null], kind: kind as WallKind, thickness,
          finish: override?.finish, normalOffset: exterior ? -(owner.interior * thickness) / 2 : 0,
          y0: owner.rect.y, height: kind === 'parapet' ? config.structure.parapet : kind === 'railing' ? config.structure.railing : Math.max(...[...byRoom.values()].map((e) => e.room.size[1])),
        });
      }
    }

    atoms.sort((a, b) => a.a[0] - b.a[0] || a.a[1] - b.a[1] || a.b[0] - b.b[0]);
    const merged: Atom[] = [];
    for (const atom of atoms) {
      const previous = merged.at(-1);
      if (previous && Math.abs(cross(sub(previous.b, previous.a), sub(atom.b, atom.a))) < EPS && same(previous.b[0], atom.a[0]) && same(previous.b[1], atom.a[1]) && roomPair(previous.rooms) === roomPair(atom.rooms) && previous.rooms[0] === atom.rooms[0] && previous.rooms[1] === atom.rooms[1] && previous.kind === atom.kind && previous.thickness === atom.thickness && previous.finish === atom.finish && previous.normalOffset === atom.normalOffset && previous.height === atom.height && previous.y0 === atom.y0) previous.b = atom.b;
      else merged.push(atom);
    }
    const ordinals = new Map<string, number>();
    for (const atom of merged) {
      const pair = roomPair(atom.rooms), ordinal = ordinals.get(pair) ?? 0;
      ordinals.set(pair, ordinal + 1);
      const fields = axisFields(atom.a, atom.b, atom.normalOffset);
      walls.push({
        key: wallKey(floor, atom.a, atom.b, atom.rooms, ordinal), floorId: floor.id, ...fields, points: [atom.a, atom.b], normalOffset: atom.normalOffset,
        y0: atom.y0, height: atom.height, thickness: atom.thickness, kind: atom.kind, finish: atom.finish, rooms: atom.rooms, exterior: atom.rooms.includes(null),
        cut: fields.axis === 'x' && !!atom.rooms[0] && (atom.kind === 'wall' || atom.kind === 'shopfront' || atom.kind === 'railing'), faceRoom: fields.axis === 'x' ? atom.rooms[1] : atom.rooms[0], openings: [],
      });
    }

    for (const [index, door] of floor.doors.entries()) {
      const id = door.id ?? `${floor.id}:door${index}`;
      const [aId, bId] = door.between;
      const A = rects.get(aId), B = bId === 'exterior' ? null : rects.get(bId);
      if (!A || (bId !== 'exterior' && !B)) { issues.push(`door ${id}: unknown room ${!A ? aId : bId}`); continue; }
      // Site-space portals may join an exterior wall from another building floor at same elevation.
      const crossFloor = !!B && (floor.buildingId === 'site' || B.floor.buildingId === 'site');
      const candidates = walls.filter((wall) => (B ? (crossFloor ? (wall.rooms.includes(aId) || wall.rooms.includes(bId)) : wall.floorId === floor.id && wall.rooms.includes(aId) && wall.rooms.includes(bId)) : wall.floorId === floor.id && wall.exterior && wall.rooms.includes(aId)));
      const piece = candidates.find((wall) => containsDoor(wall, door.at, door.width));
      if (!piece) {
        const open = B && connections.find((connection) => connection.floorId === floor.id && connection.kind === 'open' && connection.rooms.includes(aId) && connection.rooms.includes(bId));
        if (!open) { issues.push(`door ${id}: no wall between ${aId} and ${bId} spans ${door.at} (width ${door.width})`); continue; }
        addConnection(id, floor, [open.position[0], open.position[2]], [open.position[0], open.position[2]], A, B, 'door');
        continue;
      }
      const at = doorOffset(piece, door.at);
      if (piece.openings.some((o) => Math.abs(o.at - at) < (o.width + door.width) / 2 - EPS)) issues.push(`door ${id}: overlaps another opening`);
      piece.openings.push({ id, kind: 'door', at, width: door.width, sill: 0, height: Math.min(door.height, piece.height - 0.1), style: door.style });
      const p = pointAt(piece, at);
      if (B && B.floor.id !== floor.id) {
        const node = (rect: RoomRect) => {
          const nodeId = `${id}:${rect.room.id}`;
          nav.addNode(nodeId, [p[0], rect.y, p[1]], rect.floor.id, rect.room.id);
          laneNodes.get(rect.room.id)!.push({ x: p[0], id: nodeId });
          return nodeId;
        };
        nav.connect(node(A), node(B), { kind: 'door' });
        connections.push({ id, floorId: floor.id, position: [p[0], A.y, p[1]], axis: piece.axis, rooms: [A.room.id, B.room.id], kind: 'door' });
      } else addConnection(id, floor, p, p, A, B ?? null, 'door');
    }
  }

  for (const rect of rects.values()) for (const [index, window] of rect.room.windows.entries()) {
    const axis = window.side === 'front' || window.side === 'back' ? 'x' : 'z';
    const coordinate = (axis === 'x' ? rect.x0 : rect.z0) + window.at;
    const boundary = window.side === 'front' ? rect.z1 : window.side === 'back' ? rect.z0 : window.side === 'left' ? rect.x0 : rect.x1;
    const piece = walls.find((wall) => wall.floorId === rect.floor.id && wall.kind === 'wall' && wall.rooms.includes(rect.room.id) && wall.axis === axis && Math.abs(wall.line - boundary) < EPS && containsDoor(wall, coordinate, window.width));
    if (!piece) { issues.push(`${rect.room.id}.windows[${index}]: no ${window.side} wall spans it`); continue; }
    const at = doorOffset(piece, coordinate);
    if (piece.openings.some((o) => Math.abs(o.at - at) < (o.width + window.width) / 2 - EPS)) issues.push(`${rect.room.id}.windows[${index}]: overlaps another opening`);
    piece.openings.push({ id: `${rect.room.id}:win${index}`, kind: 'window', at, width: window.width, sill: window.sill, height: window.height, style: window.style });
  }

  for (const link of config.verticalLinks) if (link.type === 'ramp') {
    const [lowerId, upperId] = link.floors;
    const lo = config.floors.find((floor) => floor.id === lowerId), hi = config.floors.find((floor) => floor.id === upperId);
    if (!lo || !hi) continue;
    const poly = link.footprint;
    const bottomA = poly[link.bottomEdge]!, bottomB = poly[(link.bottomEdge + 1) % 4]!;
    const topA = poly[(link.bottomEdge + 2) % 4]!, topB = poly[(link.bottomEdge + 3) % 4]!;
    const midpoint = (a: Point2, b: Point2): Point2 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const low = midpoint(bottomA, bottomB), high = midpoint(topA, topB);
    const lowerRoom = lo.rooms.find((room) => poly.every((point) => pointInPolygon(point, polygonOf(room))));
    const upperRoom = hi.rooms.find((room) => poly.every((point) => pointInPolygon(point, polygonOf(room))));
    if (!lowerRoom || !upperRoom) continue;
    const lowerRect = rects.get(lowerRoom.id)!, upperRect = rects.get(upperRoom.id)!;
    const lowerPoint: Vec3 = [low[0], lowerRect.y, low[1]], upperPoint: Vec3 = [high[0], upperRect.y, high[1]];
    ramps.push({ id: link.id, floorId: lowerId, lower: lowerPoint, upper: upperPoint, width: Math.hypot(bottomB[0] - bottomA[0], bottomB[1] - bottomA[1]), length: Math.hypot(high[0] - low[0], high[1] - low[1]), railing: link.railing });
  }

  for (const [sw, group] of stairGroups(config)) for (let i = 0; i + 1 < group.length; i++) {
    const lo = rects.get(group[i]!.room.id)!, hi = rects.get(group[i + 1]!.room.id)!;
    const settings = stairSettings(config, sw);
    if (Math.abs(lo.x0 - hi.x0) > EPS || Math.abs(lo.x1 - hi.x1) > EPS || Math.abs(lo.z0 - hi.z0) > EPS || Math.abs(lo.z1 - hi.z1) > EPS) { issues.push(`stairwell ${sw}: ${lo.room.id} and ${hi.room.id} must share the same footprint`); continue; }
    if (lo.z1 - lo.z0 < config.structure.stairLanding + config.structure.stairMidLanding + 2) issues.push(`stairwell ${sw}: ${lo.room.id} is too shallow for a U-stair`);
    const xm = (lo.x0 + lo.x1) / 2, xL = r3((lo.x0 + xm) / 2), xR = r3((xm + lo.x1) / 2), width = settings.width ?? xm - lo.x0 - 0.12;
    const yMid = r3((lo.y + hi.y) / 2), zA = r3(lo.z1 - config.structure.stairLanding), zM = r3(lo.z0 + config.structure.stairMidLanding), zMid = r3(lo.z0 + config.structure.stairMidLanding / 2), key = `${sw}:${lo.floor.id}`;
    flights.push({ key: `${key}:up`, floorId: lo.floor.id, stairwell: sw, from: [xL, lo.y, zA], to: [xL, yMid, zM], width, riser: settings.riser });
    flights.push({ key: `${key}:down`, floorId: lo.floor.id, stairwell: sw, from: [xR, yMid, zM], to: [xR, hi.y, zA], width, riser: settings.riser });
    landings.push({ key: `${key}:mid`, floorId: lo.floor.id, min: [lo.x0, yMid - 0.15, lo.z0], max: [lo.x1, yMid, zM] });
    const node = (suffix: string, p: Vec3, rect: RoomRect) => { const id = `stair:${key}:${suffix}`; nav.addNode(id, p, rect.floor.id, rect.room.id); return id; };
    const A = node('a', [xL, lo.y, zA], lo); attachToLane(A, [xL, lo.y, zA]);
    const chain = [A, node('b', [xL, yMid, zM], lo), node('c', [xL, yMid, zMid], lo), node('d', [xR, yMid, zMid], lo), node('e', [xR, yMid, zM], lo)];
    const D = node('f', [xR, hi.y, zA], hi); attachToLane(D, [xR, hi.y, zA]);
    [...chain, D].forEach((id, k, all) => k && nav.connect(all[k - 1]!, id, { kind: 'stairs', linkId: key }));
  }

  for (const link of config.verticalLinks) if (link.type === 'elevator' && link.floors) {
    for (const floorId of link.floors) {
      const floor = config.floors.find((f) => f.id === floorId);
      const room = floor?.rooms.find((r) => r.id === `elevator:${link.id}:${floorId}`);
      const door = room && floor?.doors.find((d) => d.id === `${link.id}:${floorId}:door`);
      if (!floor || !room || !door) continue;
      const x0 = room.position[0], z0 = room.position[2];
      elevators.push({ id: link.id, floorId, min: [x0 + 0.08, floor.elevation + 0.03, z0 + 0.08], max: [x0 + room.size[0] - 0.08, floor.elevation + Math.min(room.size[1], 2.3), z0 + room.size[2] - 0.08], doorId: door.id! });
    }
  }
  return { ramps, walls, flights, landings, elevators, connections };

  function pointAt(wall: WallPiece, distance: number): Point2 {
    const d = sub(wall.points[1], wall.points[0]), l = length(d) || 1;
    return add(wall.points[0], [d[0] / l, d[1] / l], distance);
  }
  function doorOffset(wall: WallPiece, coordinate: number) {
    const [a, b] = wall.points;
    return Math.abs(a[1] - b[1]) < EPS ? coordinate - Math.min(a[0], b[0]) : Math.abs(a[0] - b[0]) < EPS ? coordinate - Math.min(a[1], b[1]) : coordinate;
  }
  function containsDoor(wall: WallPiece, coordinate: number, width: number) {
    return containsDistance(wall, doorOffset(wall, coordinate), width);
  }
  function containsDistance(wall: WallPiece, distance: number, width: number) {
    const l = length(sub(wall.points[1], wall.points[0]));
    return distance >= width / 2 - EPS && distance <= l - width / 2 + EPS;
  }
  function addConnection(id: string, floor: Floor, a: Point2, b: Point2, A: RoomRect, B: RoomRect | null, kind: 'door' | 'open') {
    if (nav.has(id)) return;
    const p: Vec3 = [r3((a[0] + b[0]) / 2), A.y, r3((a[1] + b[1]) / 2)];
    const axis: 'x' | 'z' = Math.abs(a[1] - b[1]) <= Math.abs(a[0] - b[0]) ? 'x' : 'z';
    nav.addNode(id, p, floor.id, null);
    connections.push({ id, floorId: floor.id, position: p, axis, rooms: [A.room.id, B?.room.id ?? null], kind });
    for (const rect of [A, B]) {
      if (!rect) continue;
      const laneId = `${id}:${rect.room.id}`;
      nav.addNode(laneId, [p[0], rect.y, r3(rect.laneZ)], rect.floor.id, rect.room.id);
      laneNodes.get(rect.room.id)!.push({ x: p[0], id: laneId });
      nav.connect(id, laneId, { kind });
    }
  }
}
