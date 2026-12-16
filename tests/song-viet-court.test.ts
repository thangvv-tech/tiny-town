import { describe, expect, it } from 'vitest';
import { buildWorld } from '@scene-kit/world-engine';
import { Simulation } from '@scene-kit/simulation-engine';
import { loadResidents, loadWorld, readJson, registry } from './helpers.ts';

const config = () => loadWorld('song-viet-court');
const layout = () => buildWorld(config(), registry(), { draftIssues: [] });

function pathUses(layout: ReturnType<typeof buildWorld>, path: string[], kind: 'elevator') {
  return path.some((id, index) => index > 0 && layout.nav.edgeMeta(path[index - 1]!, id).kind === kind);
}

describe('Song Viet Court', () => {
  it('compiles real game config with zero validation errors', () => {
    const errors: string[] = [];
    const world = buildWorld(config(), registry(), { draftIssues: errors });
    expect(errors).toEqual([]);
    expect(world.architecture).toBeTruthy();
    const walls = world.architecture!.walls;
    expect(new Set(walls.map((wall) => wall.key)).size).toBe(walls.length);
    expect(walls.filter((wall) => wall.rooms[0] && wall.rooms[1])).not.toHaveLength(0);
    expect(walls.some((wall) => Math.abs(wall.points[0][0] - wall.points[1][0]) > 1e-3 && Math.abs(wall.points[0][1] - wall.points[1][1]) > 1e-3)).toBe(true);
    for (const floorId of ['a-2', 'a-3', 'a-4']) expect(world.slabs.some((slab) => slab.floorId === floorId && slab.holes?.some((hole) => hole.length === 4))).toBe(true);
    const elevatorPath = world.nav.findPath('a-lift:a-1', 'a-lift:a-4')!;
    expect(pathUses(world, elevatorPath, 'elevator')).toBe(true);
    expect(world.nav.findPath('a-gallery-4', 'b-lobby')).toBeTruthy();
    expect(world.nav.findPath('a-lobby', 'a-angled-room')).toBeTruthy();
    expect(world.config.connections).toEqual([]);
    expect(world.config.entry).not.toMatch(/^ext:/);
    for (const edge of world.nav.allNodes().flatMap((node) => world.nav.neighbors(node.id).map((to) => [node.id, to] as const)).filter(([from, to]) => from < to)) {
      const from = world.nav.node(edge[0]);
      const to = world.nav.node(edge[1]);
      if (from.roomId !== to.roomId && from.roomId && to.roomId) expect(['door', 'open', 'stairs', 'elevator']).toContain(world.nav.edgeMeta(...edge).kind);
    }
  });

  it('runs real residents and routines for 24 hours', () => {
    const world = layout();
    const sim = new Simulation(world, loadResidents('song-viet-court'), {
      seed: 'song-viet-24h', startHour: 0, minutesPerSecond: 1, routines: readJson('configs/characters/routines-song-viet-court.json'), worldEvents: ['market'],
    });
    const reached = new Set<string>();
    let elevatorTraversals = 0;
    let crossBuildingTrips = 0;
    let recovered = 0;
    const recoveryReasons: string[] = [];
    sim.on((event) => { if (event.type === 'recovered') { recovered++; recoveryReasons.push(event.reason); } });
    for (let i = 0; i < 14_400; i++) {
      const before = new Map(sim.agents.map((agent) => [agent.id, agent.node]));
      sim.stepOnce();
      for (const agent of sim.agents) {
        const from = before.get(agent.id)!;
        const to = agent.node;
        if (from === to) continue;
        const edge = world.nav.edgeMeta(from, to);
        if (edge.kind === 'elevator') elevatorTraversals++;
        const fromRoom = world.nav.node(from).roomId;
        const toRoom = world.nav.node(to).roomId;
        const fromBuilding = fromRoom && world.config.floors.find((floor) => floor.id === world.rooms.find((room) => room.id === fromRoom)?.floorId)?.buildingId;
        const toBuilding = toRoom && world.config.floors.find((floor) => floor.id === world.rooms.find((room) => room.id === toRoom)?.floorId)?.buildingId;
        if (fromBuilding && toBuilding && fromBuilding !== toBuilding) crossBuildingTrips++;
        if (agent.intent) reached.add(agent.id);
      }
    }
    expect(reached.size).toBe(sim.agents.length);
    expect(elevatorTraversals).toBeGreaterThan(0);
    expect(crossBuildingTrips).toBeGreaterThan(0);
    expect(recoveryReasons).toEqual([]);
  });
});
