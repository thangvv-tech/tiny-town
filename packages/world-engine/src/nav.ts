import type { Vec3 } from '@scene-kit/asset-core';

export interface NavNode {
  id: string;
  position: Vec3;
  floorId: string | null;
  roomId: string | null;
}
export interface NavEdgeMeta {
  kind: 'walk' | 'door' | 'open' | 'stairs' | 'elevator' | 'ramp' | 'path';
  linkId?: string;
  traversal?: { waitSeconds?: number; secondsPerFloor?: number; speed?: number };
}

const dist = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** Undirected waypoint graph with deterministic A*. */
export class NavGraph {
  private nodes = new Map<string, NavNode>();
  private adj = new Map<string, string[]>();
  private meta = new Map<string, NavEdgeMeta>();
  private edgeKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

  addNode(id: string, position: Vec3, floorId: string | null, roomId: string | null) {
    if (this.nodes.has(id)) throw new Error(`duplicate nav node ${id}`);
    this.nodes.set(id, { id, position, floorId, roomId });
    this.adj.set(id, []);
  }

  connect(a: string, b: string, meta: NavEdgeMeta = { kind: 'walk' }) {
    const la = this.adj.get(a);
    const lb = this.adj.get(b);
    if (!la || !lb) throw new Error(`connect: unknown node ${la ? b : a}`);
    if (!la.includes(b)) la.push(b);
    if (!lb.includes(a)) lb.push(a);
    this.meta.set(this.edgeKey(a, b), meta);
  }

  edgeMeta(a: string, b: string): NavEdgeMeta {
    return this.meta.get(this.edgeKey(a, b)) ?? { kind: 'walk' };
  }

  has(id: string) {
    return this.nodes.has(id);
  }
  node(id: string): NavNode {
    const n = this.nodes.get(id);
    if (!n) throw new Error(`unknown nav node ${id}`);
    return n;
  }
  neighbors(id: string): readonly string[] {
    return this.adj.get(id) ?? [];
  }
  get size() {
    return this.nodes.size;
  }
  allNodes(): NavNode[] {
    return [...this.nodes.values()];
  }
  edges(): [string, string][] {
    const out: [string, string][] = [];
    for (const [a, list] of this.adj) for (const b of list) if (a < b) out.push([a, b]);
    return out;
  }

  /** A* shortest path (inclusive of start and goal), or null if unreachable. */
  findPath(start: string, goal: string, canVisit: (node: NavNode) => boolean = () => true): string[] | null {
    if (!this.nodes.has(start) || !this.nodes.has(goal)) return null;
    const goalPos = this.node(goal).position;
    const g = new Map<string, number>([[start, 0]]);
    const f = new Map<string, number>([[start, dist(this.node(start).position, goalPos)]]);
    const came = new Map<string, string>();
    const open = new Set([start]);
    while (open.size) {
      let cur = '';
      let best = Infinity;
      for (const id of open) {
        const v = f.get(id)!;
        if (v < best || (v === best && id < cur)) {
          best = v;
          cur = id;
        }
      }
      if (cur === goal) {
        const path = [cur];
        while (came.has(path[0]!)) path.unshift(came.get(path[0]!)!);
        return path;
      }
      open.delete(cur);
      for (const n of this.adj.get(cur)!) {
        if (!canVisit(this.node(n))) continue;
        const cand = g.get(cur)! + dist(this.node(cur).position, this.node(n).position);
        if (cand < (g.get(n) ?? Infinity)) {
          came.set(n, cur);
          g.set(n, cand);
          f.set(n, cand + dist(this.node(n).position, goalPos));
          open.add(n);
        }
      }
    }
    return null;
  }

  unreachableFrom(start: string): string[] {
    if (!this.nodes.has(start)) return [...this.nodes.keys()];
    const seen = new Set([start]);
    const stack = [start];
    while (stack.length) for (const n of this.adj.get(stack.pop()!)!) if (!seen.has(n) && seen.add(n)) stack.push(n);
    return [...this.nodes.keys()].filter((k) => !seen.has(k));
  }
}
