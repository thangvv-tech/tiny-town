import { describe, expect, it } from 'vitest';
import { buildWorld } from '@scene-kit/world-engine';
import { commandJsonSchema, Simulation, type ResidentDef, type SimEvent } from '@scene-kit/simulation-engine';
import { buildServer } from '../apps/server/src/app.ts';
import { openDb } from '../apps/server/src/db.ts';
import { configuredWorld, readJson, registry, residents } from './helpers.ts';

const layout = buildWorld(configuredWorld(), registry());
const make = () => {
  const sim = new Simulation(layout, residents() as ResidentDef[], { seed: 'ctl', startHour: 10, routines: readJson('configs/characters/routines.json') });
  const results: Extract<SimEvent, { type: 'command' }>[] = [];
  sim.on((e) => e.type === 'command' && results.push(e));
  const run = (seconds: number) => {
    for (let i = 0; i < seconds / sim.step; i++) sim.stepOnce();
  };
  return { sim, results, run };
};

describe('AI agent control', () => {
  it('ai agent walks to a public slot, uses it, and holds until commanded', () => {
    const { sim, results, run } = make();
    const obs = sim.observe('mai')!;
    expect(obs.rooms.some((r) => r.id === 'pho')).toBe(true);
    expect(obs.rooms.some((r) => r.id.startsWith('apt-201'))).toBe(false); // someone else's apartment
    sim.command({ agent: 'mai', type: 'control', mode: 'ai' });
    const seat = layout.slots.find((s) => s.roomId === 'pho' && s.action === 'sit')!;
    expect(sim.command({ agent: 'mai', type: 'goto', target: seat.id, id: 'eat' }).ok).toBe(true);
    run(120);
    expect(results).toContainEqual(expect.objectContaining({ agent: 'mai', id: 'eat', status: 'done' }));
    const mai = sim.agents.find((a) => a.id === 'mai')!;
    expect(mai.slot).toBe(seat.id);
    run(600); // routine would have moved her long ago
    expect(mai.slot).toBe(seat.id);
    expect(sim.observe('mai')!.here!.room.id).toBe('pho');
  });

  it('queues commands, interrupts walks, rejects bad targets without teleporting', () => {
    const { sim, results, run } = make();
    sim.command({ agent: 'lan', type: 'control', mode: 'ai' });
    sim.command({ agent: 'lan', type: 'goto', target: 'terrace', id: 'a' });
    run(1);
    expect(sim.command({ agent: 'lan', type: 'goto', target: 'lobby', id: 'b' }).ok).toBe(true); // interrupts 'a'
    sim.command({ agent: 'lan', type: 'wait', seconds: 3, id: 'c', queue: true });
    sim.command({ agent: 'lan', type: 'say', text: 'Chào bác Tâm!' });
    run(120);
    const mine = results.filter((r) => r.agent === 'lan').map((r) => `${r.id}:${r.status}`);
    expect(mine).toEqual(['a:failed', 'b:done', 'c:done']);
    const lan = sim.agents.find((a) => a.id === 'lan')!;
    const before = lan.node;
    expect(sim.command({ agent: 'lan', type: 'goto', target: 'apt-401-bedroom' }).ok).toBe(false);
    expect(sim.command({ agent: 'lan', type: 'goto', target: 'nowhere' }).reason).toMatch(/unknown target/);
    const privateDoor = layout.architecture!.connections.find((c) => c.id === 'apt-401:entrance')!;
    expect(sim.command({ agent: 'lan', type: 'goto', target: privateDoor.id }).ok).toBe(false);
    expect(sim.command({ agent: 'ghost', type: 'wait', seconds: 1 }).ok).toBe(false);
    expect(() => sim.command({ agent: 'lan', type: 'fly' })).toThrow();
    expect(lan.node).toBe(before);
    expect(sim.state().agents.find((a) => a.id === 'lan')!.room).toBe('lobby');
  });

  it('releases an occupied slot before moving within the same room', () => {
    const { sim, run } = make();
    sim.command({ agent: 'mai', type: 'control', mode: 'ai' });
    const seat = layout.slots.find((s) => s.roomId === 'pho' && s.action === 'sit')!;
    sim.command({ agent: 'mai', type: 'goto', target: seat.id });
    run(120);
    expect(sim.reservations.get(seat.id)).toBe('mai');
    expect(sim.command({ agent: 'mai', type: 'goto', target: 'pho' }).ok).toBe(true);
    run(10);
    expect(sim.reservations.has(seat.id)).toBe(false);
    expect(sim.agents.find((a) => a.id === 'mai')!.slot).toBeNull();
  });

  it('rejects unavailable activities and discards stale reservations on restore', () => {
    const { sim } = make();
    const results: SimEvent[] = [];
    sim.on((e) => results.push(e));
    const all = layout.slots.filter((s) => layout.rooms.some((r) => r.id === s.roomId && r.type === 'shop') && ['sit', 'eat'].includes(s.action));
    for (const slot of all) sim.reservations.set(slot.id, 'someone');
    const result = sim.command({ agent: 'mai', type: 'activity', activity: 'eatOut', id: 'eat' });
    expect(result.ok).toBe(false);
    expect(results).toContainEqual(expect.objectContaining({ type: 'command', id: 'eat', status: 'failed' }));
    const saved = sim.snapshot();
    saved.reservations[all[0]!.id] = 'mai';
    const copy = make();
    copy.sim.restore(saved);
    expect(copy.sim.reservations.has(all[0]!.id)).toBe(false);
  });

  it('runs routine activities on demand and survives snapshot round-trip', () => {
    const { sim, results, run } = make();
    expect(sim.command({ agent: 'duc', type: 'activity', activity: 'eatOut', id: 'pho' }).ok).toBe(true);
    sim.command({ agent: 'duc', type: 'wait', seconds: 5, queue: true, id: 'w' });
    const copy = make();
    copy.sim.restore(sim.snapshot());
    expect(copy.sim.agents.find((a) => a.id === 'duc')!.queue).toHaveLength(1);
    run(200);
    expect(results.filter((r) => r.agent === 'duc').map((r) => r.status)).toEqual(['done', 'done']);
    expect(commandJsonSchema()).toHaveProperty('oneOf');
  });
});

describe('agent HTTP relay', () => {
  it('validates commands, needs a connected game, serves pushed state', async () => {
    const app = buildServer(openDb(':memory:'));
    expect((await app.inject('/api/agents/schema')).json().command).toBeTruthy();
    expect((await app.inject({ method: 'POST', url: '/api/agents/commands', payload: { agent: 'mai', type: 'fly' } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: '/api/agents/commands', payload: { agent: 'mai', type: 'wait', seconds: 1 } })).statusCode).toBe(503);
    const { sim } = make();
    sim.command({ agent: 'mai', type: 'wait', seconds: 0.1, id: 'x' });
    const events: SimEvent[] = [];
    sim.on((e) => events.push(e));
    sim.stepOnce();
    sim.stepOnce();
    const push = await app.inject({
      method: 'POST',
      url: '/api/agents/state',
      payload: { worldId: 'ktt-404', state: sim.state(), observations: { mai: sim.observe('mai') }, events },
    });
    expect(push.statusCode).toBe(200);
    const mai = (await app.inject('/api/agents/mai')).json();
    expect(mai.observation.self.id).toBe('mai');
    expect(mai.events).toContainEqual(expect.objectContaining({ id: 'x', status: 'done' }));
    expect((await app.inject('/api/agents/nobody')).statusCode).toBe(404);
    await app.close();
  });
});
