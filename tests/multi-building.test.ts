import { describe, expect, it } from 'vitest';
import { buildWorld } from '@scene-kit/world-engine';
import { registry } from './helpers.ts';

const module = { width: 1, wall: 'architecture.kenney-furniture.wall', window: 'architecture.kenney-furniture.wall-window', doorway: 'architecture.kenney-furniture.wall-doorway', door: 'architecture.kenney-furniture.doorway-front', floorTile: 'architecture.kenney-furniture.floor-full', slabMaterial: 'materials.polyhaven.concrete-floor-02' };
const room = (id: string, x: number, z: number) => ({ id, type: 'lobby', position: [x, 0, z], size: [2, 2.7, 2] });

describe('multi-building topology', () => {
  it('rotates building polygon before door noding', () => {
    const layout = buildWorld({ id: 'rotated', name: 'Rotated', construction: 'procedural', laneZ: 1, module, buildings: [{ id: 'a', origin: [10, 0, 0], rotation: 90 }], floors: [{ id: 'f1', buildingId: 'a', elevation: 0, height: 3, slab: 0.2, rooms: [room('a', 0, 0), room('b', 0, 2)], doors: [{ between: ['a', 'b'], at: 1 }] }], exterior: { objects: [], lights: [], neighbors: [], spots: [], street: {} } }, registry());
    expect(layout.nav.findPath('a', 'b')).toBeTruthy();
    expect(layout.architecture!.walls.some((wall) => wall.floorId === 'f1' && wall.points.some((point) => point[0] === 10))).toBe(true);
  });

  it('validates independent elevation stacks per building', () => {
    const errors: string[] = [];
    buildWorld({ id: 'parallel-stacks', name: 'Parallel stacks', construction: 'procedural', laneZ: 1, module, buildings: [{ id: 'a' }, { id: 'b' }], floors: [
      { id: 'a1', buildingId: 'a', elevation: 0, height: 3, slab: 0.2, rooms: [room('a1', 0, 0)], doors: [] },
      { id: 'a2', buildingId: 'a', elevation: 3, height: 3, slab: 0.2, rooms: [room('a2', 0, 0)], doors: [] },
      { id: 'b1', buildingId: 'b', elevation: 0, height: 3, slab: 0.2, rooms: [room('b1', 5, 0)], doors: [] },
      { id: 'b2', buildingId: 'b', elevation: 3, height: 3, slab: 0.2, rooms: [room('b2', 5, 0)], doors: [] },
    ], exterior: { objects: [], lights: [], neighbors: [], spots: [], street: {} } }, registry(), { draftIssues: errors });
    expect(errors.filter((error) => error.includes('elevation'))).toEqual([]);
  });

  it('keeps rotated door interval on transformed shared edge', () => {
    const errors: string[] = [];
    buildWorld({ id: 'rotated-door', name: 'Rotated door', construction: 'procedural', laneZ: 1, module, buildings: [{ id: 'a', origin: [10, 0, 0], rotation: 90 }], floors: [{ id: 'f1', buildingId: 'a', elevation: 0, height: 3, slab: 0.2, rooms: [room('front', 0, 0), room('back', 0, 2)], doors: [{ between: ['front', 'back'], at: 1 }] }], exterior: { objects: [], lights: [], neighbors: [], spots: [], street: {} } }, registry(), { draftIssues: errors });
    expect(errors.filter((error) => error.includes('no wall between'))).toEqual([]);
  });

  it('routes building floor through site into another building', () => {
    const layout = buildWorld({ id: 'site-route', name: 'Site route', construction: 'procedural', laneZ: 1, module, buildings: [{ id: 'a', origin: [0, 0, 0], rotation: 0 }, { id: 'b', origin: [8, 0, 0], rotation: 0 }], floors: [
      { id: 'a1', buildingId: 'a', elevation: 0, height: 3, slab: 0.2, rooms: [room('a1', 0, 0)], doors: [] },
      { id: 'a2', buildingId: 'a', elevation: 3, height: 3, slab: 0.2, rooms: [room('a2', 0, 0)], doors: [] },
      { id: 'site', buildingId: 'site', elevation: 0, height: 3, slab: 0.2, rooms: [room('yard', 2, 0)], doors: [{ between: ['yard', 'a1'], at: 1 }, { between: ['yard', 'b1'], at: 1 }] },
      { id: 'b1', buildingId: 'b', elevation: 0, height: 3, slab: 0.2, rooms: [room('b1', 0, 0)], doors: [] },
    ], verticalLinks: [{ id: 'stairs', type: 'stairs', from: { room: 'a2', position: [1, 0, 1] }, to: { room: 'a1', position: [1, 0, 1] }, stairs: {} }], exterior: { objects: [], lights: [], neighbors: [], spots: [], street: {} } }, registry(), { draftIssues: [] });
    expect(layout.nav.findPath('a2', 'b1')).toBeTruthy();
  });
});
