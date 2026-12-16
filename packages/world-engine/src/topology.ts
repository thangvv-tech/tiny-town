import type { Floor, Room, VoidSpec, WorldConfig } from './schema.ts';

export type Point2 = [number, number];
const EPS = 1e-6;
const cross = (a: Point2, b: Point2, c: Point2) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
const on = (a: Point2, b: Point2, p: Point2) => Math.abs(cross(a, b, p)) < EPS && p[0] >= Math.min(a[0], b[0]) - EPS && p[0] <= Math.max(a[0], b[0]) + EPS && p[1] >= Math.min(a[1], b[1]) - EPS && p[1] <= Math.max(a[1], b[1]) + EPS;
export const segmentsIntersect = (a: Point2, b: Point2, c: Point2, d: Point2) => {
  const ab = cross(a, b, c), ac = cross(a, b, d), ca = cross(c, d, a), cb = cross(c, d, b);
  return ((ab > EPS && ac < -EPS) || (ab < -EPS && ac > EPS)) && ((ca > EPS && cb < -EPS) || (ca < -EPS && cb > EPS)) || on(a, b, c) || on(a, b, d) || on(c, d, a) || on(c, d, b);
};
export const polygonOf = (room: Room): Point2[] => room.polygon ? room.polygon.map((p) => [p[0], p[1]]) : [[room.position[0], room.position[2]], [room.position[0] + room.size[0], room.position[2]], [room.position[0] + room.size[0], room.position[2] + room.size[2]], [room.position[0], room.position[2] + room.size[2]]];
export const pointInPolygon = (p: Point2, poly: Point2[]) => {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!, b = poly[j]!;
    if (on(a, b, p)) return true;
    if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
};
export function polygonIssues(id: string, poly: Point2[]): string[] {
  const issues: string[] = [];
  if (new Set(poly.map((p) => `${p[0]},${p[1]}`)).size !== poly.length) issues.push(`${id}: polygon has duplicate vertices`);
  for (let i = 0; i < poly.length; i++) for (let j = i + 1; j < poly.length; j++) {
    if (Math.abs(i - j) <= 1 || (i === 0 && j === poly.length - 1)) continue;
    if (segmentsIntersect(poly[i]!, poly[(i + 1) % poly.length]!, poly[j]!, poly[(j + 1) % poly.length]!)) issues.push(`${id}: polygon self-intersects`);
  }
  return issues;
}
function polygonsOverlap(a: Point2[], b: Point2[]) {
  const strictInside = (p: Point2, poly: Point2[]) => pointInPolygon(p, poly) && !poly.some((_, i) => on(poly[i]!, poly[(i + 1) % poly.length]!, p));
  for (let i = 0; i < a.length; i++) for (let j = 0; j < b.length; j++) {
    const a0 = a[i]!, a1 = a[(i + 1) % a.length]!, b0 = b[j]!, b1 = b[(j + 1) % b.length]!;
    const proper = cross(a0, a1, b0) * cross(a0, a1, b1) < -EPS && cross(b0, b1, a0) * cross(b0, b1, a1) < -EPS;
    if (proper) return true;
  }
  return strictInside(a[0]!, b) || strictInside(b[0]!, a);
}
export function validateTopology(config: WorldConfig, issues: string[]) {
  for (const floor of config.floors) {
    for (const room of floor.rooms) issues.push(...polygonIssues(room.id, polygonOf(room)));
    for (let i = 0; i < floor.rooms.length; i++) for (let j = i + 1; j < floor.rooms.length; j++) {
      const a = floor.rooms[i]!, b = floor.rooms[j]!;
      if (polygonsOverlap(polygonOf(a), polygonOf(b))) issues.push(`${a.id}: overlaps ${b.id}`);
    }
  }
  const byId = new Map(config.floors.map((f) => [f.id, f]));
  for (const link of config.verticalLinks) if (link.type === 'ramp') {
    const [lowerId, upperId] = link.floors;
    const lower = byId.get(lowerId), upper = byId.get(upperId);
    if (!lower || !upper) { issues.push(`ramp ${link.id}: unknown floor ${!lower ? lowerId : upperId}`); continue; }
    const floorOrder = config.floors.filter((floor) => floor.buildingId === lower.buildingId).sort((a, b) => a.elevation - b.elevation);
    const lowerIndex = floorOrder.findIndex((floor) => floor.id === lowerId), upperIndex = floorOrder.findIndex((floor) => floor.id === upperId);
    if (lower.buildingId !== upper.buildingId || upperIndex !== lowerIndex + 1)
      issues.push(`ramp ${link.id}: floors ${lowerId} and ${upperId} must be consecutive in the same building`);
    const contained = (floor: Floor) => floor.rooms.some((room) => link.footprint.every((point) => pointInPolygon(point, polygonOf(room))));
    if (!contained(lower)) issues.push(`ramp ${link.id}: footprint must be inside a room on lower floor ${lowerId}`);
    if (!contained(upper)) issues.push(`ramp ${link.id}: footprint must be inside a room on upper floor ${upperId}`);
    const bottom = link.footprint[link.bottomEdge]!, top = link.footprint[(link.bottomEdge + 2) % 4]!;
    const length = Math.hypot(top[0] - bottom[0], top[1] - bottom[1]);
    const slope = Math.abs(upper.elevation - lower.elevation) / length;
    if (slope > link.maxSlope) issues.push(`ramp ${link.id}: slope ${slope.toFixed(4)} exceeds max ${link.maxSlope}`);
  }
  for (const floor of config.floors) for (const hole of floor.voids) {
    for (const id of hole.spansFloors ?? [floor.id]) if (!byId.has(id)) issues.push(`void ${hole.id}: unknown floor ${id}`);
    for (const id of hole.spansFloors ?? []) {
      const peer = byId.get(id)!;
      const found = peer.voids.find((v) => v.id === hole.id);
      if (!found || JSON.stringify(found.polygon) !== JSON.stringify(hole.polygon)) issues.push(`void ${hole.id}: inconsistent polygon on floor ${id}`);
    }
  }
}
export function voidBounds(voids: VoidSpec[]): [number, number, number, number][] {
  return voids.map((v) => [Math.min(...v.polygon.map((p) => p[0])), Math.min(...v.polygon.map((p) => p[1])), Math.max(...v.polygon.map((p) => p[0])), Math.max(...v.polygon.map((p) => p[1]))]);
}
