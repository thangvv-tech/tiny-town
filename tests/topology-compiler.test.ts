import { describe, expect, it } from 'vitest';
import { buildWorld } from '@scene-kit/world-engine';
import { configuredWorld, registry } from './helpers.ts';

const reg = registry();
const room = (id: string, x: number, z: number, w: number, d: number, more: Record<string, unknown> = {}) => ({ id, type: 'living', position: [x, 0, z], size: [w, 2.7, d], ...more });
const config = (rooms: unknown[], doors: unknown[] = [], extra: Record<string, unknown> = {}) => ({
  id: 'topology-compiler', name: 'Topology compiler', construction: 'procedural', laneZ: 0.5,
  module: { width: 1, wall: 'architecture.kenney-furniture.wall', window: 'architecture.kenney-furniture.wall-window', doorway: 'architecture.kenney-furniture.wall-doorway', door: 'architecture.kenney-furniture.doorway-front', floorTile: 'architecture.kenney-furniture.floor-full', slabMaterial: 'materials.polyhaven.concrete-floor-02' },
  floors: [{ id: 'f1', elevation: 0, height: 3, slab: 0.2, rooms, doors }], exterior: { objects: [], lights: [], neighbors: [], spots: [], street: {} }, ...extra,
});
const compile = (value: unknown) => buildWorld(value, reg, { draftIssues: [] });
const shared = (layout: ReturnType<typeof compile>, a: string, b: string) => layout.architecture!.walls.filter((w) => w.rooms.includes(a) && w.rooms.includes(b));

describe('canonical polygon topology compiler', () => {
  it('emits one exact shared wall', () => {
    const layout = compile(config([room('a', 0, 0, 3, 2), room('b', 3, 0, 3, 2)]));
    expect(shared(layout, 'a', 'b')).toHaveLength(1);
  });

  it('splits partial shared overlap into two shared segments and exterior remainder', () => {
    const layout = compile(config([room('a', 0, 0, 4, 4), room('b', 4, 0, 2, 1.5), room('c', 4, 1.5, 2, 1.5)]));
    expect(shared(layout, 'a', 'b')).toHaveLength(1);
    expect(shared(layout, 'a', 'c')).toHaveLength(1);
    expect(layout.architecture!.walls.filter((w) => w.exterior && w.rooms.includes('a') && Math.abs(w.points[0][0] - 4) < 1e-4)).toHaveLength(1);
  });

  it('handles L-shaped polygons and rectangle adjacency', () => {
    const l = room('l', 0, 0, 3, 3, { polygon: [[0, 0], [3, 0], [3, 1], [1, 1], [1, 3], [0, 3]] });
    const layout = compile(config([l, room('r', 1, 1, 2, 2)]));
    expect(shared(layout, 'l', 'r')).toHaveLength(2);
  });

  it('handles 45 degree shared edges', () => {
    const a = room('a', 0, 0, 2, 2, { polygon: [[0, 0], [4, 4], [0, 4]] });
    const b = room('b', 0, 0, 2, 2, { polygon: [[0, 0], [4, 0], [4, 4]] });
    const layout = compile(config([a, b]));
    expect(shared(layout, 'a', 'b')).toHaveLength(1);
    expect(shared(layout, 'a', 'b')[0]!.points).toEqual([[0, 0], [4, 4]]);
  });

  it('resolves conflicting edge thickness to max', () => {
    const layout = compile(config([room('a', 0, 0, 3, 2, { edgeThickness: { 1: 0.18 } }), room('b', 3, 0, 3, 2, { edgeThickness: { 3: 0.3 } })]));
    expect(shared(layout, 'a', 'b')).toMatchObject([{ thickness: 0.3 }]);
  });

  it('applies thickness override without merging adjacent values', () => {
    const layout = compile(config([room('a', 0, 0, 3, 2), room('b', 3, 0, 3, 2)], [], { wallOverrides: [{ rooms: ['a', 'b'], thickness: 0.3 }] }));
    expect(shared(layout, 'a', 'b')).toMatchObject([{ thickness: 0.3 }]);
  });

  it('makes an angled door nav portal', () => {
    const a = room('a', 0, 0, 2, 2, { polygon: [[0, 0], [4, 4], [0, 4]] });
    const b = room('b', 0, 0, 2, 2, { polygon: [[0, 0], [4, 0], [4, 4]] });
    const layout = compile(config([a, b], [{ id: 'angled-door', between: ['a', 'b'], at: 2.828, width: 0.8, height: 2.1, style: 'wood' }]));
    expect(layout.architecture!.connections.find((c) => c.id === 'angled-door')).toBeTruthy();
    expect(layout.nav.findPath('a', 'b')).toBeTruthy();
  });

  it('keeps KTT canonical wall snapshot stable', () => {
    const walls = buildWorld(configuredWorld(), reg).architecture!.walls;
    expect(walls).toHaveLength(149); // Legacy rectangle baseline: 149 walls; canonical output preserves count.
    expect(walls.map((w) => w.key)).toMatchSnapshot();
  });
});
