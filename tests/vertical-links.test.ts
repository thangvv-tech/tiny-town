import { describe, expect, it } from 'vitest';
import { buildWorld } from '@scene-kit/world-engine';
import { registry } from './helpers.ts';
import { Simulation } from '@scene-kit/simulation-engine';

const cfg = {
  id: 'elevator', name: 'Elevator', construction: 'procedural', laneZ: 0.5,
  module: { width: 1, wall: 'architecture.kenney-furniture.wall', window: 'architecture.kenney-furniture.wall-window', doorway: 'architecture.kenney-furniture.wall-doorway', door: 'architecture.kenney-furniture.doorway-front', floorTile: 'architecture.kenney-furniture.floor-full', slabMaterial: 'materials.polyhaven.concrete-floor-02' },
  verticalLinks: [{ id: 'lift', type: 'elevator', shaft: [[0, 0], [1, 0], [1, 1], [0, 1]], floors: ['f1', 'f2'], doorEdge: 1, traversal: { waitSeconds: 2, secondsPerFloor: 5 } }],
  floors: ['f1', 'f2'].map((id, i) => ({ id, elevation: i * 3, height: 3, slab: 0.2, rooms: [{ id: `room-${id}`, type: 'lobby', position: [1, 0, 0], size: [3, 2.7, 1] }], doors: [] })),
  exterior: { objects: [], lights: [], neighbors: [], spots: [], street: {} },
};

describe('vertical links', () => {
  it('builds elevator shaft holes and traversal edges', () => {
    const layout = buildWorld(cfg, registry(), { draftIssues: [] });
    expect(layout.slabs.find((s) => s.floorId === 'f2' && s.roomId === 'elevator:lift:f2')?.holes).toBeTruthy();
    const path = layout.nav.findPath('room-f1', 'room-f2')!;
    expect(path.some((id, i) => i && layout.nav.edgeMeta(path[i - 1]!, id).kind === 'elevator')).toBe(true);
    expect(layout.nav.edgeMeta('lift:f1', 'lift:f2')).toMatchObject({ kind: 'elevator', traversal: { waitSeconds: 2, secondsPerFloor: 5 } });
  });
});

const rampCfg = (overrides: Record<string, unknown> = {}) => ({
  ...cfg,
  floors: cfg.floors.map((floor) => ({ ...floor, rooms: [{ ...floor.rooms[0], position: [0, 0, 0], size: [40, 2.7, 40] }] })),
  verticalLinks: [{ id: 'ramp1', type: 'ramp', floors: ['f1', 'f2'], footprint: [[1, 0.2], [2, 0.2], [2, 36.2], [1, 36.2]], bottomEdge: 0, ...overrides }],
});

describe('ramps', () => {
  it('compiles ramp hole, connected nav edge, and simulation traversal speed', () => {
    const layout = buildWorld(rampCfg(), registry(), { draftIssues: [] });
    expect(layout.slabs.find((slab) => slab.floorId === 'f2' && slab.roomId === 'room-f2')?.holes).toContainEqual([[1, 0.2], [2, 0.2], [2, 36.2], [1, 36.2]]);
    const path = layout.nav.findPath('room-f1', 'room-f2')!;
    const index = path.findIndex((node, i) => i > 0 && layout.nav.edgeMeta(path[i - 1]!, node).kind === 'ramp');
    expect(index).toBeGreaterThan(0);
    expect(layout.nav.edgeMeta(path[index - 1]!, path[index]!)).toMatchObject({ kind: 'ramp', linkId: 'ramp1', traversal: { speed: 1.04 } });
    const sim = new Simulation(layout, [{ id: 'a', name: 'A', seed: 'a', role: 'visitor', home: 'room-f1' }], { seed: 'ramp', step: 0.1 });
    const agent = sim.agents[0]!;
    const rampFrom = path[index - 1]!, rampTo = path[index]!;
    agent.node = rampFrom;
    agent.position = [...layout.nav.node(rampFrom).position];
    agent.path = [rampFrom, rampTo];
    agent.pathIndex = 0;
    agent.segT = 0;
    agent.state = 'WALKING';
    const startTick = sim.tick;
    const from = layout.nav.node(rampFrom).position, to = layout.nav.node(rampTo).position;
    const distance = Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]);
    while (agent.node !== rampTo && sim.tick < 1000) sim.advance(0.1);
    expect(Math.abs((sim.tick - startTick) * 0.1 - distance / 1.04)).toBeLessThanOrEqual(0.1);
  });

  it('reports too-steep and non-consecutive ramps', () => {
    const steepIssues: string[] = [];
    buildWorld(rampCfg({ maxSlope: 0.01 }), registry(), { draftIssues: steepIssues });
    expect(steepIssues.some((issue) => issue.includes('slope') && issue.includes('exceeds max'))).toBe(true);
    const skippedIssues: string[] = [];
    const skipped = rampCfg();
    skipped.floors = [skipped.floors[0]!, skipped.floors[1]!, { ...skipped.floors[1]!, id: 'f3', elevation: 6, rooms: [{ ...skipped.floors[1]!.rooms[0]!, id: 'room-f3' }] }];
    skipped.verticalLinks = [{ id: 'ramp1', type: 'ramp', floors: ['f1', 'f3'], footprint: [[1, 0.2], [2, 0.2], [2, 36.2], [1, 36.2]], bottomEdge: 0 }];
    buildWorld(skipped, registry(), { draftIssues: skippedIssues });
    expect(skippedIssues.some((issue) => issue.includes('consecutive'))).toBe(true);
  });
});
