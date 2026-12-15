import type { Vec3 } from '@scene-kit/asset-core';
import type { NavGraph } from './nav.ts';
import type { Floor, Room, WorldConfig } from './schema.ts';

/**
 * Procedural construction from room topology (pure data, no rendering):
 * - every room edge becomes part of a wall line; edges shared by two rooms merge into one interior wall,
 *   unshared edges become exterior walls placed outside the room rectangle;
 * - doors/windows become openings on those walls; doors and `open` edges become nav connections;
 * - rooms tagged with the same `stairwell` on consecutive floors get a U-stair (two flights + mid landing).
 * Visibility (cutaway) is a rendering concern: walls only carry a `cut` hint (they hide rooms behind them).
 */

export type WallKind = 'wall' | 'railing' | 'shopfront' | 'parapet';
export interface Opening {
  id: string;
  kind: 'door' | 'window';
  at: number; // world coordinate along the wall axis (centre)
  width: number;
  sill: number;
  height: number;
  style: string;
}
export interface WallPiece {
  key: string;
  floorId: string;
  axis: 'x' | 'z'; // direction the wall runs
  line: number; // room boundary (world z for axis x, world x for axis z)
  center: number; // wall centre across its thickness
  from: number;
  to: number;
  y0: number;
  height: number;
  thickness: number;
  kind: WallKind;
  rooms: [string | null, string | null]; // rooms on the negative / positive side of the line
  exterior: boolean;
  /** Camera-facing wall (runs along X with a room behind it): cut down in cutaway views. */
  cut: boolean;
  /** Room whose face of this wall the default camera sees (null = building facade). */
  faceRoom: string | null;
  openings: Opening[];
}
export interface StairFlight {
  key: string;
  floorId: string;
  stairwell: string;
  from: Vec3; // bottom centre of the flight
  to: Vec3; // top centre
  width: number;
}
export interface Landing {
  key: string;
  floorId: string;
  min: Vec3;
  max: Vec3;
}
export interface Architecture {
  walls: WallPiece[];
  flights: StairFlight[];
  landings: Landing[];
  /** Door/open-edge connections, for validation and the circulation debug view. */
  connections: { id: string; floorId: string; position: Vec3; axis: 'x' | 'z'; rooms: [string, string | null]; kind: 'door' | 'open' }[];
}

interface RoomRect {
  room: Room;
  floor: Floor;
  x0: number;
  x1: number;
  z0: number;
  z1: number;
  y: number;
  laneZ: number; // world
}

const EPS = 1e-3;
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const STRENGTH: Record<string, number> = { none: 0, open: 0, parapet: 1, railing: 2, shopfront: 3, wall: 4 };

export function stairOpenings(config: WorldConfig): Map<string, [number, number, number, number][]> {
  const out = new Map<string, [number, number, number, number][]>();
  for (const group of stairGroups(config).values()) {
    for (const { room } of group.slice(1)) out.set(room.id, [[0, 0, room.size[0], room.size[2] - config.structure.stairLanding]]);
  }
  return out;
}

function stairGroups(config: WorldConfig) {
  const groups = new Map<string, { room: Room; floor: Floor }[]>();
  for (const floor of config.floors)
    for (const room of floor.rooms) if (room.stairwell) groups.set(room.stairwell, [...(groups.get(room.stairwell) ?? []), { room, floor }]);
  for (const g of groups.values()) g.sort((a, b) => a.floor.elevation - b.floor.elevation);
  return groups;
}

export function buildArchitecture(
  config: WorldConfig,
  nav: NavGraph,
  laneNodes: Map<string, { x: number; id: string }[]>,
  attachToLane: (nodeId: string, p: Vec3) => void,
  issues: string[],
): Architecture {
  const s = config.structure;
  const walls: WallPiece[] = [];
  const flights: StairFlight[] = [];
  const landings: Landing[] = [];
  const connections: Architecture['connections'] = [];
  const rects = new Map<string, RoomRect>();
  for (const floor of config.floors)
    for (const room of floor.rooms) {
      const x0 = room.position[0];
      const z0 = room.position[2];
      rects.set(room.id, {
        room,
        floor,
        x0,
        x1: x0 + room.size[0],
        z0,
        z1: z0 + room.size[2],
        y: floor.elevation + room.position[1],
        laneZ: z0 + (room.laneZ ?? config.laneZ),
      });
    }

  for (const floor of config.floors) {
    const rs = floor.rooms.map((r) => rects.get(r.id)!);
    // Edge records: along `axis` at `line`, covering [a, b]; side = which side of the line the room is on.
    for (const axis of ['x', 'z'] as const) {
      const edges: { line: number; a: number; b: number; rr: RoomRect; side: 'neg' | 'pos'; kind: string; set: boolean }[] = [];
      for (const rr of rs) {
        const e = rr.room.edges;
        if (axis === 'x') {
          edges.push({ line: rr.z0, a: rr.x0, b: rr.x1, rr, side: 'pos', kind: e.back ?? 'wall', set: !!e.back });
          edges.push({ line: rr.z1, a: rr.x0, b: rr.x1, rr, side: 'neg', kind: e.front ?? 'wall', set: !!e.front });
        } else {
          edges.push({ line: rr.x0, a: rr.z0, b: rr.z1, rr, side: 'pos', kind: e.left ?? 'wall', set: !!e.left });
          edges.push({ line: rr.x1, a: rr.z0, b: rr.z1, rr, side: 'neg', kind: e.right ?? 'wall', set: !!e.right });
        }
      }
      const lines = [...new Set(edges.map((e) => r3(e.line)))];
      for (const line of lines) {
        const onLine = edges.filter((e) => Math.abs(e.line - line) < EPS);
        const cuts = [...new Set(onLine.flatMap((e) => [r3(e.a), r3(e.b)]))].sort((p, q) => p - q);
        let open: { a: number; b: number; neg: RoomRect; pos: RoomRect } | null = null;
        let cur: WallPiece | null = null;
        const flushOpen = () => {
          if (open) addOpenConnection(axis, line, open.a, open.b, open.neg, open.pos);
          open = null;
        };
        for (let i = 0; i + 1 < cuts.length; i++) {
          const [a, b] = [cuts[i]!, cuts[i + 1]!];
          const mid = (a + b) / 2;
          const neg = onLine.find((e) => e.side === 'neg' && e.a < mid && mid < e.b);
          const pos = onLine.find((e) => e.side === 'pos' && e.a < mid && mid < e.b);
          if (!neg && !pos) {
            cur = null;
            flushOpen();
            continue;
          }
          // `open` wins over a default edge; an explicitly declared edge on the other side wins over `open`.
          if (neg && pos && ((neg.kind === 'open' && (pos.kind === 'open' || !pos.set)) || (pos.kind === 'open' && !neg.set))) {
            cur = null;
            if (open && open.neg === neg.rr && open.pos === pos.rr && Math.abs(open.b - a) < EPS) open.b = b;
            else {
              flushOpen();
              open = { a, b, neg: neg.rr, pos: pos.rr };
            }
            continue;
          }
          flushOpen();
          const kinds = [neg?.kind, pos?.kind].filter((k): k is string => !!k && k !== 'open');
          const kind = kinds.sort((p, q) => STRENGTH[q]! - STRENGTH[p]!)[0] ?? 'none';
          if (kind === 'none') {
            cur = null;
            continue;
          }
          const exterior = !neg || !pos;
          const t = exterior ? s.exteriorWall : s.interiorWall;
          const center = !exterior ? line : neg ? line + t / 2 : line - t / 2;
          const y0 = (neg ?? pos)!.rr.y;
          const roomH = Math.max(neg?.rr.room.size[1] ?? 0, pos?.rr.room.size[1] ?? 0);
          const height = kind === 'parapet' ? s.parapet : kind === 'railing' ? s.railing : roomH;
          const rooms: [string | null, string | null] = [neg?.rr.room.id ?? null, pos?.rr.room.id ?? null];
          if (
            cur &&
            Math.abs(cur.to - a) < EPS &&
            cur.kind === kind &&
            cur.rooms[0] === rooms[0] &&
            cur.rooms[1] === rooms[1] &&
            Math.abs(cur.height - height) < EPS
          ) {
            cur.to = b;
            continue;
          }
          cur = {
            key: `${floor.id}:${axis}@${line}:${a}`,
            floorId: floor.id,
            axis,
            line,
            center,
            from: a,
            to: b,
            y0,
            height,
            thickness: kind === 'railing' ? 0.06 : t,
            kind: kind as WallKind,
            rooms,
            exterior,
            cut: axis === 'x' && !!neg && (kind === 'wall' || kind === 'shopfront' || kind === 'railing'),
            faceRoom: axis === 'x' ? (pos?.rr.room.id ?? null) : (neg?.rr.room.id ?? null),
            openings: [],
          };
          walls.push(cur);
        }
        flushOpen();
      }
    }

    // Doors: an opening on the wall between the two rooms (or the room and the outside) + nav through it.
    for (const [di, d] of floor.doors.entries()) {
      const id = d.id ?? `${floor.id}:door${di}`;
      const [aId, bId] = d.between;
      const A = rects.get(aId);
      const B = bId === 'exterior' ? null : rects.get(bId);
      if (!A || (bId !== 'exterior' && !B)) {
        issues.push(`door ${id}: unknown room ${!A ? aId : bId}`);
        continue;
      }
      const piece = walls.find(
        (w) =>
          w.floorId === floor.id &&
          w.from + d.width / 2 - EPS <= d.at &&
          d.at <= w.to - d.width / 2 + EPS &&
          (B ? w.rooms.includes(aId) && w.rooms.includes(bId) : w.exterior && w.rooms.includes(aId)) &&
          w.kind !== 'railing',
      );
      const openEdge = B && sharedOpen(A, B, d.at);
      if (!piece && !openEdge) {
        issues.push(`door ${id}: no wall between ${aId} and ${bId} spans ${d.at} (width ${d.width})`);
        continue;
      }
      if (piece) {
        if (piece.openings.some((o) => Math.abs(o.at - d.at) < (o.width + d.width) / 2)) issues.push(`door ${id}: overlaps another opening`);
        piece.openings.push({ id, kind: 'door', at: d.at, width: d.width, sill: 0, height: Math.min(d.height, piece.height - 0.1), style: d.style });
      }
      const axis = piece?.axis ?? (Math.abs(A.z1 - B!.z0) < EPS || Math.abs(B!.z1 - A.z0) < EPS ? 'x' : 'z');
      const line = piece?.line ?? (axis === 'x' ? (Math.abs(A.z1 - B!.z0) < EPS ? A.z1 : A.z0) : Math.abs(A.x1 - B!.x0) < EPS ? A.x1 : A.x0);
      connect(id, axis, line, d.at, A, B ?? null, 'door');
    }
  }

  // Windows on the room's own walls.
  for (const rr of rects.values())
    for (const [wi, w] of rr.room.windows.entries()) {
      const axis = w.side === 'front' || w.side === 'back' ? 'x' : 'z';
      const line = w.side === 'front' ? rr.z1 : w.side === 'back' ? rr.z0 : w.side === 'left' ? rr.x0 : rr.x1;
      const at = (axis === 'x' ? rr.x0 : rr.z0) + w.at;
      const piece = walls.find(
        (p) =>
          p.axis === axis &&
          Math.abs(p.line - line) < EPS &&
          p.rooms.includes(rr.room.id) &&
          p.from + w.width / 2 - EPS <= at &&
          at <= p.to - w.width / 2 + EPS,
      );
      if (!piece || piece.kind !== 'wall') {
        issues.push(`${rr.room.id}.windows[${wi}]: no ${w.side} wall spans it`);
        continue;
      }
      if (piece.openings.some((o) => Math.abs(o.at - at) < (o.width + w.width) / 2)) issues.push(`${rr.room.id}.windows[${wi}]: overlaps another opening`);
      piece.openings.push({ id: `${rr.room.id}:win${wi}`, kind: 'window', at, width: w.width, sill: w.sill, height: w.height, style: w.style });
    }

  // U-stairs between consecutive rooms of each stairwell.
  for (const [sw, group] of stairGroups(config)) {
    for (let i = 0; i + 1 < group.length; i++) {
      const lo = rects.get(group[i]!.room.id)!;
      const hi = rects.get(group[i + 1]!.room.id)!;
      if (Math.abs(lo.x0 - hi.x0) > EPS || Math.abs(lo.x1 - hi.x1) > EPS || Math.abs(lo.z0 - hi.z0) > EPS || Math.abs(lo.z1 - hi.z1) > EPS) {
        issues.push(`stairwell ${sw}: ${lo.room.id} and ${hi.room.id} must share the same footprint`);
        continue;
      }
      if (lo.z1 - lo.z0 < s.stairLanding + s.stairMidLanding + 2) issues.push(`stairwell ${sw}: ${lo.room.id} is too shallow for a U-stair`);
      const xm = (lo.x0 + lo.x1) / 2;
      const xL = r3((lo.x0 + xm) / 2);
      const xR = r3((xm + lo.x1) / 2);
      const w = xm - lo.x0 - 0.12;
      const yMid = r3((lo.y + hi.y) / 2);
      const zA = r3(lo.z1 - s.stairLanding);
      const zM = r3(lo.z0 + s.stairMidLanding);
      const zMid = r3(lo.z0 + s.stairMidLanding / 2);
      const key = `${sw}:${lo.floor.id}`;
      flights.push({ key: `${key}:up`, floorId: lo.floor.id, stairwell: sw, from: [xL, lo.y, zA], to: [xL, yMid, zM], width: w });
      flights.push({ key: `${key}:down`, floorId: lo.floor.id, stairwell: sw, from: [xR, yMid, zM], to: [xR, hi.y, zA], width: w });
      landings.push({ key: `${key}:mid`, floorId: lo.floor.id, min: [lo.x0, yMid - 0.15, lo.z0], max: [lo.x1, yMid, zM] });
      const n = (suffix: string, p: Vec3, rr: RoomRect) => {
        const id = `stair:${key}:${suffix}`;
        nav.addNode(id, p, rr.floor.id, rr.room.id);
        return id;
      };
      const A = n('a', [xL, lo.y, zA], lo);
      attachToLane(A, [xL, lo.y, zA]);
      const chain = [A, n('b', [xL, yMid, zM], lo), n('c', [xL, yMid, zMid], lo), n('d', [xR, yMid, zMid], lo), n('e', [xR, yMid, zM], lo)];
      const D = n('f', [xR, hi.y, zA], hi);
      attachToLane(D, [xR, hi.y, zA]);
      [...chain, D].forEach((id, k, all) => k && nav.connect(all[k - 1]!, id));
    }
  }

  return { walls, flights, landings, connections };

  function sharedOpen(A: RoomRect, B: RoomRect, at: number) {
    const xShared = Math.abs(A.z1 - B.z0) < EPS || Math.abs(B.z1 - A.z0) < EPS;
    const kindA = xShared
      ? Math.abs(A.z1 - B.z0) < EPS
        ? A.room.edges.front
        : A.room.edges.back
      : Math.abs(A.x1 - B.x0) < EPS
        ? A.room.edges.right
        : A.room.edges.left;
    const kindB = xShared
      ? Math.abs(A.z1 - B.z0) < EPS
        ? B.room.edges.back
        : B.room.edges.front
      : Math.abs(A.x1 - B.x0) < EPS
        ? B.room.edges.left
        : B.room.edges.right;
    const [lo, hi] = xShared ? [Math.max(A.x0, B.x0), Math.min(A.x1, B.x1)] : [Math.max(A.z0, B.z0), Math.min(A.z1, B.z1)];
    return (kindA === 'open' || kindB === 'open') && lo < at && at < hi;
  }

  function addOpenConnection(axis: 'x' | 'z', line: number, a: number, b: number, neg: RoomRect, pos: RoomRect) {
    const at = axis === 'x' ? r3((a + b) / 2) : r3(Math.max(a, Math.min(b, (neg.laneZ + pos.laneZ) / 2)));
    connect(`open:${neg.room.id}|${pos.room.id}@${r3(line)}`, axis, line, at, neg, pos, 'open');
  }

  /** Door node on the wall line, joined to each room's lane. */
  function connect(id: string, axis: 'x' | 'z', line: number, at: number, A: RoomRect, B: RoomRect | null, kind: 'door' | 'open') {
    const y = A.y;
    const pos: Vec3 = axis === 'x' ? [r3(at), y, r3(line)] : [r3(line), y, r3(at)];
    if (nav.has(id)) return;
    nav.addNode(id, pos, A.floor.id, null);
    connections.push({ id, floorId: A.floor.id, position: pos, axis, rooms: [A.room.id, B?.room.id ?? null], kind });
    for (const rr of [A, B]) {
      if (!rr) continue;
      if (axis === 'x') {
        const laneId = `${id}:${rr.room.id}`;
        nav.addNode(laneId, [r3(at), y, r3(rr.laneZ)], rr.floor.id, rr.room.id);
        laneNodes.get(rr.room.id)!.push({ x: at, id: laneId });
        nav.connect(id, laneId);
      } else {
        // Side walls: the opening sits where this room's lane meets the wall.
        if (Math.abs(rr.laneZ - at) < 0.05) {
          laneNodes.get(rr.room.id)!.push({ x: line + (rr.x0 >= line - EPS ? 0.01 : -0.01), id });
        } else {
          const laneId = `${id}:${rr.room.id}`;
          nav.addNode(laneId, [r3(line + (rr.x0 >= line - EPS ? 0.3 : -0.3)), y, r3(rr.laneZ)], rr.floor.id, rr.room.id);
          laneNodes.get(rr.room.id)!.push({ x: line + (rr.x0 >= line - EPS ? 0.3 : -0.3), id: laneId });
          nav.connect(id, laneId);
        }
      }
    }
  }
}
