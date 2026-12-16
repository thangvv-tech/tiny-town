import { describe, expect, it } from 'vitest';
import { buildWorld } from '@scene-kit/world-engine';
import { registry } from './helpers.ts';

const cfg = {
  id: 'void-shape', name: 'Void shape', construction: 'procedural', laneZ: 0.5,
  module: { width: 1, wall: 'architecture.kenney-furniture.wall', window: 'architecture.kenney-furniture.wall-window', doorway: 'architecture.kenney-furniture.wall-doorway', door: 'architecture.kenney-furniture.doorway-front', floorTile: 'architecture.kenney-furniture.floor-full', slabMaterial: 'materials.polyhaven.concrete-floor-02' },
  floors: [{ id: 'f1', elevation: 0, height: 3, slab: 0.2, voids: [{ id: 'atrium', polygon: [[1, 1], [3, 1], [2, 3]] }], rooms: [{ id: 'room', type: 'living', position: [0, 0, 0], size: [4, 2.7, 4] }], doors: [] }],
  exterior: { objects: [], lights: [], neighbors: [], spots: [], street: {} },
};

describe('polygon slab voids', () => {
  it('emits outline plus non-rectangular hole and keeps nav outside', () => {
    const layout = buildWorld(cfg, registry(), { draftIssues: [] });
    expect(layout.slabs).toMatchObject([{ polygon: [[0, 0], [4, 0], [4, 4], [0, 4]], holes: [[[1, 1], [3, 1], [2, 3]]] }]);
    expect(layout.nav.node('room').position).not.toEqual([2, 0, 2]);
  });
});
