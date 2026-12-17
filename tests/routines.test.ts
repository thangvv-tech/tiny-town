import { describe, expect, it } from 'vitest';
import { buildWorld, NavGraph, type WorldLayout } from '@scene-kit/world-engine';
import { Simulation, blockAt, Routines } from '@scene-kit/simulation-engine';
import { configuredWorld, readJson, registry, residents } from './helpers.ts';

const layout = () => buildWorld(configuredWorld(), registry());
const routine = (activity: Record<string, unknown>, when?: Record<string, unknown>) => ({ activities: { target: { duration: [1, 1], ...activity } }, schedules: { resident: [{ from: 0, to: 24, weights: { target: 1 }, when }] } });
const targetNode = (sim: Simulation) => sim.agents.find((agent) => agent.id === 'lan')!.path.at(-1) ?? sim.agents.find((agent) => agent.id === 'lan')!.node;

function targetSimulation(activity: Record<string, unknown>, opts: { events?: string[]; startHour?: number; stepWhen?: Record<string, unknown> } = {}) {
  return new Simulation(layout(), residents(), { seed: 'routine-target', startHour: opts.startHour ?? 8, routines: routine(activity, opts.stepWhen), worldEvents: opts.events });
}

function runUntilDecision(sim: Simulation) {
  for (let i = 0; i < 50; i++) sim.stepOnce();
}

describe('routines', () => {
  it('resolves every target kind deterministically and respects apartments', () => {
    const world = layout();
    const cases = [
      [{ room: 'pho' }, 'pho'],
      [{ unit: 'apt-201' }, 'f2-aptA-'],
      [{ building: 'building-0' }, undefined],
      [{ spaceKind: 'shop' }, undefined],
      [{ node: 'pho' }, 'pho'],
    ] as const;
    for (const [target, room] of cases) {
      const sim = targetSimulation({ target });
      runUntilDecision(sim);
      const node = targetNode(sim);
      expect(world.nav.has(node)).toBe(true);
      expect(room ? world.nav.node(node).roomId!.startsWith(room) : true).toBe(true);
      expect(world.nav.node(node).roomId).not.toMatch(/^f\d+-apt(?!A-)/);
    }
  });

  it('gates routine steps with time, day, probability, and world-event conditions', () => {
    const denied = targetSimulation({ target: { room: 'pho' }, when: { time: [9, 10], days: [1], probability: 1, event: 'market' } }, { startHour: 8 });
    runUntilDecision(denied);
    expect(denied.agents.find((agent) => agent.id === 'lan')!.intent).not.toBe('target');
    const allowed = targetSimulation({ target: { room: 'pho' }, when: { time: [8, 9], days: [0], probability: 1, event: 'market' } }, { events: ['market'] });
    runUntilDecision(allowed);
    expect(allowed.agents.find((agent) => agent.id === 'lan')!.intent).toBe('target');
    const probability = targetSimulation({ target: { room: 'pho' } }, { stepWhen: { probability: 0 } });
    runUntilDecision(probability);
    expect(probability.agents.find((agent) => agent.id === 'lan')!.intent).not.toBe('target');
    const scheduleEvent = targetSimulation({ target: { room: 'pho' } }, { events: ['market'], stepWhen: { time: [8, 9], days: [0], probability: 1, event: 'market' } });
    runUntilDecision(scheduleEvent);
    expect(scheduleEvent.agents.find((agent) => agent.id === 'lan')!.intent).toBe('target');
    const missingScheduleEvent = targetSimulation({ target: { room: 'pho' } }, { stepWhen: { event: 'market' } });
    runUntilDecision(missingScheduleEvent);
    expect(missingScheduleEvent.agents.find((agent) => agent.id === 'lan')!.intent).not.toBe('target');
  });

  it('keeps legacy KTT roles on their 24-hour configured schedule', () => {
    const routines = Routines.parse(readJson('configs/characters/routines.json'));
    const watched = new Set(['lan', 'bac-tam', 'co-huong']);
    const roster = residents() as { id: string; role: 'resident' | 'guard' | 'visitor' }[];
    const schedule = Array.from({ length: 24 }, (_, hour) => roster.filter((resident) => watched.has(resident.id)).map((resident) => ({ id: resident.id, weights: blockAt(routines, resident.role, hour)?.weights ?? {} })));
    expect(schedule).toMatchSnapshot();
  });

  it('uses elevator wait plus per-floor traversal duration', () => {
    const world = layout();
    const nav = new NavGraph();
    nav.addNode('home', [0, 0, 0], 'f1', 'home');
    nav.addNode('lift', [0, 6, 0], 'f3', 'public');
    nav.connect('home', 'lift', { kind: 'elevator', traversal: { waitSeconds: 2, secondsPerFloor: 3 } });
    const tiny = {
      ...world,
      nav,
      rooms: [
        { id: 'home', floorId: 'f1', type: 'apartment', label: 'Home', min: [0, 0, 0], max: [1, 1, 1], centerNode: 'home' },
        { id: 'public', floorId: 'f3', type: 'lobby', label: 'Lift', min: [0, 6, 0], max: [1, 7, 1], centerNode: 'lift' },
      ],
      slots: [],
      config: {
        ...world.config,
        simulation: { ...world.config.simulation, entry: 'home', exits: ['home'], visitorHome: 'home' },
        floors: [
          { ...world.config.floors[0]!, id: 'f1', elevation: 0, rooms: [{ ...world.config.floors[0]!.rooms[0]!, id: 'home', apartment: 'home', spots: [] }] },
          { ...world.config.floors[0]!, id: 'f3', elevation: 6, rooms: [{ ...world.config.floors[0]!.rooms[0]!, id: 'public', apartment: undefined, spots: [] }] },
        ],
      },
    } as WorldLayout;
    const sim = new Simulation(tiny, [{ id: 'r', name: 'R', seed: 'r', role: 'resident', home: 'home', control: 'ai' }], { seed: 'lift', step: 0.1 });
    expect(sim.command({ agent: 'r', type: 'goto', target: 'lift' }).ok).toBe(true);
    for (let i = 0; i < 79; i++) sim.stepOnce();
    expect(sim.agents[0]!.state).toBe('WALKING');
    sim.stepOnce();
    expect(sim.agents[0]!.node).toBe('lift');
    expect(sim.agents[0]!.state).toBe('IDLE');
  });
});
