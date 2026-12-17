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
    const obs = sim.observe('co-huong')!;
    expect(obs.rooms.some((r) => r.id === 'pho')).toBe(true);
    expect(obs.rooms.some((r) => r.id.startsWith('f2-aptA-'))).toBe(false); // someone else's apartment
    sim.command({ agent: 'co-huong', type: 'control', mode: 'ai' });
    const seat = layout.slots.find((s) => s.roomId === 'pho' && s.action === 'sit')!;
    expect(sim.command({ agent: 'co-huong', type: 'goto', target: seat.id, id: 'eat' }).ok).toBe(true);
    run(120);
    expect(results).toContainEqual(expect.objectContaining({ agent: 'co-huong', id: 'eat', status: 'done' }));
    const huong = sim.agents.find((a) => a.id === 'co-huong')!;
    expect(huong.slot).toBe(seat.id);
    run(600); // routine would have moved her long ago
    expect(huong.slot).toBe(seat.id);
    expect(sim.observe('co-huong')!.here!.room.id).toBe('pho');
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
    expect(sim.command({ agent: 'lan', type: 'goto', target: 'f4-aptA-bed' }).ok).toBe(false);
    expect(sim.command({ agent: 'lan', type: 'goto', target: 'nowhere' }).reason).toMatch(/unknown target/);
    const privateDoor = layout.architecture!.connections.find((c) => c.rooms.includes('f4-aptA-living') && c.rooms.includes('f4-hall-left'))!;
    expect(sim.command({ agent: 'lan', type: 'goto', target: privateDoor.id }).ok).toBe(false);
    expect(sim.command({ agent: 'ghost', type: 'wait', seconds: 1 }).ok).toBe(false);
    expect(() => sim.command({ agent: 'lan', type: 'fly' })).toThrow();
    expect(lan.node).toBe(before);
    expect(sim.state().agents.find((a) => a.id === 'lan')!.room).toBe('lobby');
  });

  it('releases an occupied slot before moving within the same room', () => {
    const { sim, run } = make();
    sim.command({ agent: 'co-huong', type: 'control', mode: 'ai' });
    const seat = layout.slots.find((s) => s.roomId === 'pho' && s.action === 'sit')!;
    sim.command({ agent: 'co-huong', type: 'goto', target: seat.id });
    run(120);
    expect(sim.reservations.get(seat.id)).toBe('co-huong');
    expect(sim.command({ agent: 'co-huong', type: 'goto', target: 'pho' }).ok).toBe(true);
    run(10);
    expect(sim.reservations.get(seat.id)).not.toBe('co-huong'); // owner released the slot (someone else may hold it)
    expect(sim.agents.find((a) => a.id === 'co-huong')!.slot).toBeNull();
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
    expect(sim.command({ agent: 'co-huong', type: 'activity', activity: 'eatOut', id: 'pho' }).ok).toBe(true);
    sim.command({ agent: 'co-huong', type: 'wait', seconds: 5, queue: true, id: 'w' });
    const copy = make();
    copy.sim.restore(sim.snapshot());
    expect(copy.sim.agents.find((a) => a.id === 'co-huong')!.queue).toHaveLength(1);
    run(120);
    expect(results.filter((r) => r.agent === 'co-huong').map((r) => r.status)).toEqual(['done', 'done']);
    expect(commandJsonSchema()).toHaveProperty('oneOf');
  });
});

describe('agent session isolation', () => {
  it('requires session identifiers and isolates commands and state across connected worlds', async () => {
    const app = buildServer(openDb(':memory:'));
    const address = await app.listen({ host: '127.0.0.1', port: 0 });
    const a = new AbortController();
    const b = new AbortController();
    try {
      const streamA = await fetch(`${address}/api/live/stream?sessionId=session-a&worldId=world-a`, { signal: a.signal });
      const streamB = await fetch(`${address}/api/live/stream?sessionId=session-b&worldId=world-b`, { signal: b.signal });
      const readerA = streamA.body!.getReader();
      const readerB = streamB.body!.getReader();
      await readerA.read(); await readerB.read();
      const payload = { agent: 'mai', type: 'wait', seconds: 1 };
      expect((await app.inject({ method: 'POST', url: '/api/agents/commands', payload })).statusCode).toBe(400);
      expect((await app.inject({ method: 'POST', url: '/api/agents/commands?sessionId=session-a&worldId=world-b', payload })).statusCode).toBe(404);
      expect((await app.inject({ method: 'POST', url: '/api/agents/commands?sessionId=session-a&worldId=world-a', payload })).json().delivered).toBe(1);
      expect(new TextDecoder().decode((await readerA.read()).value)).toContain('"agent":"mai"');
      for (const [sessionId, worldId] of [['session-a', 'world-a'], ['session-b', 'world-b']]) {
        expect((await app.inject({ method: 'POST', url: '/api/agents/state', payload: { sessionId, worldId, state: { worldId }, observations: { mai: { worldId } }, events: [{ agent: 'mai', worldId }] } })).statusCode).toBe(200);
      }
      const stateA = (await app.inject('/api/agents/mai?sessionId=session-a&worldId=world-a')).json();
      const stateB = (await app.inject('/api/agents/mai?sessionId=session-b&worldId=world-b')).json();
      expect(stateA.observation.worldId).toBe('world-a');
      expect(stateB.observation.worldId).toBe('world-b');
      expect(stateA.events).toEqual([{ agent: 'mai', worldId: 'world-a' }]);
      expect(stateB.events).toEqual([{ agent: 'mai', worldId: 'world-b' }]);
      a.abort();
      await expect.poll(async () => (await app.inject('/api/agents/sessions')).json()).toHaveLength(1);
      const replacement = new AbortController();
      const reconnected = await fetch(`${address}/api/live/stream?sessionId=session-a&worldId=world-a`, { signal: replacement.signal });
      expect(reconnected.status).toBe(200);
      await reconnected.body!.getReader().read();
      await expect.poll(async () => (await app.inject('/api/agents/sessions')).json()).toHaveLength(2);
      replacement.abort();
      await expect.poll(async () => (await app.inject('/api/agents/sessions')).json()).toEqual([{ worldId: 'world-b', sessionId: 'session-b', receivedAt: expect.any(Number) }]);
      expect((await app.inject({ method: 'POST', url: '/api/agents/commands?sessionId=session-a&worldId=world-a', payload })).statusCode).toBe(404);
      expect((await app.inject('/api/agents/state?sessionId=session-a&worldId=world-a')).statusCode).toBe(404);
      b.abort();
    } finally { a.abort(); b.abort(); await app.close(); }
  });
});

describe('agent HTTP relay', () => {
  it('validates commands, needs a connected game, serves pushed state', async () => {
    const app = buildServer(openDb(':memory:'));
    expect((await app.inject('/api/agents/schema')).json().command).toBeTruthy();
    expect((await app.inject({ method: 'POST', url: '/api/agents/commands', payload: { agent: 'mai', type: 'fly' } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: '/api/agents/commands?sessionId=missing&worldId=ktt-404', payload: { agent: 'mai', type: 'wait', seconds: 1 } })).statusCode).toBe(404);
    const address = await app.listen({ host: '127.0.0.1', port: 0 });
    const stream = new AbortController();
    const response = await fetch(`${address}/api/live/stream?sessionId=test&worldId=ktt-404`, { signal: stream.signal });
    await response.body!.getReader().read();
    const { sim } = make();
    sim.command({ agent: 'mai', type: 'wait', seconds: 0.1, id: 'x' });
    const events: SimEvent[] = [];
    sim.on((e) => events.push(e));
    sim.stepOnce();
    sim.stepOnce();
    const push = await app.inject({
      method: 'POST',
      url: '/api/agents/state',
      payload: { sessionId: 'test', worldId: 'ktt-404', state: sim.state(), observations: { mai: sim.observe('mai') }, events },
    });
    expect(push.statusCode).toBe(200);
    const mai = (await app.inject('/api/agents/mai?sessionId=test&worldId=ktt-404')).json();
    expect(mai.observation.self.id).toBe('mai');
    expect(mai.events).toContainEqual(expect.objectContaining({ id: 'x', status: 'done' }));
    expect((await app.inject('/api/agents/nobody?sessionId=test&worldId=ktt-404')).statusCode).toBe(404);
    stream.abort();
    await app.close();
  });
});
