import { describe, expect, it } from 'vitest';
import { buildWorld } from '@scene-kit/world-engine';
import { MockLiveEventSource, Simulation } from '@scene-kit/simulation-engine';
import { configuredWorld, registry, residents } from './helpers.ts';

const layout = buildWorld(configuredWorld(), registry());
const make = (seed = 's') => new Simulation(layout, residents(), { seed, startHour: 8 });

describe('simulation', () => {
  it('is deterministic for the same seed', () => {
    const a = make();
    const b = make();
    for (let i = 0; i < 3000; i++) {
      a.stepOnce();
      b.stepOnce();
    }
    expect(a.snapshot()).toEqual(b.snapshot());
    const c = make('other');
    for (let i = 0; i < 3000; i++) c.stepOnce();
    expect(c.snapshot().agents).not.toEqual(a.snapshot().agents);
  });

  it('restores a snapshot and continues identically', () => {
    const a = make();
    for (let i = 0; i < 1500; i++) a.stepOnce();
    const snap = JSON.parse(JSON.stringify(a.snapshot()));
    const b = make('ignored');
    b.restore(snap);
    for (let i = 0; i < 1500; i++) {
      a.stepOnce();
      b.stepOnce();
    }
    expect(b.snapshot()).toEqual(a.snapshot());
  });

  it('runs 2 sim-hours with unique reservations and all states used', () => {
    const sim = make('long');
    const states = new Set<string>();
    let recovered = 0;
    sim.on((e) => {
      if (e.type === 'state') states.add(e.to);
      if (e.type === 'recovered') recovered++;
    });
    for (let i = 0; i < 72000; i++) {
      sim.stepOnce();
      const slots = sim.agents.map((a) => a.slot).filter(Boolean);
      if (new Set(slots).size !== slots.length) throw new Error('two agents share a slot');
    }
    // Longer stair routes may exceed the fixed 90-second watchdog and re-home agents.
    expect(recovered).toBeGreaterThan(0);
    for (const s of ['IDLE', 'WALKING', 'SITTING', 'RESTING']) expect(states, s).toContain(s);
  });

  it('keeps walking agents on navigation edges (never through walls)', () => {
    const sim = make('nav');
    for (let i = 0; i < 6000; i++) {
      sim.stepOnce();
      for (const a of sim.agents) {
        if (a.state !== 'WALKING') continue;
        const from = layout.nav.node(a.path[a.pathIndex]!).position;
        const to = layout.nav.node(a.path[a.pathIndex + 1]!).position;
        const cross = Math.hypot(a.position[0] - from[0] - (to[0] - from[0]) * a.segT, a.position[2] - from[2] - (to[2] - from[2]) * a.segT);
        expect(cross).toBeLessThan(1e-6);
        expect(layout.nav.neighbors(a.path[a.pathIndex]!)).toContain(a.path[a.pathIndex + 1]);
      }
    }
  });

  it('pauses, scales speed and bounds catch-up', () => {
    const sim = make();
    sim.pause();
    sim.advance(10);
    expect(sim.tick).toBe(0);
    sim.resume();
    sim.setSpeed(2);
    sim.advance(1);
    expect(sim.tick).toBe(20);
    sim.advance(1000); // huge hitch is clamped
    expect(sim.tick).toBeLessThanOrEqual(20 + 50);
  });

  it('handles live events and rejects malformed ones', () => {
    const sim = make();
    const join = { id: '1', source: 'test', type: 'join', userId: 'u1', username: 'viewer', timestamp: 0, payload: {} };
    expect(sim.handleLiveEvent(join)).toBe(true);
    expect(sim.agents.some((a) => a.id === 'visitor:u1' && a.role === 'visitor')).toBe(true);
    expect(sim.handleLiveEvent(join)).toBe(false); // already present
    expect(sim.handleLiveEvent({ ...join, id: '2', type: 'comment', payload: { text: 'xin chào' } })).toBe(true);
    expect(sim.agents.find((a) => a.id === 'visitor:u1')!.bubble?.text).toBe('xin chào');
    expect(sim.handleLiveEvent({ ...join, id: '3', type: 'unknown' })).toBe(false);
    expect(() => sim.handleLiveEvent({ type: 'join' })).toThrow();
  });

  it('visitors leave and despawn', () => {
    const sim = make();
    sim.handleLiveEvent({ id: '1', source: 't', type: 'join', userId: 'v', username: 'v', timestamp: 0, payload: {} });
    for (let i = 0; i < 6000 && sim.agents.some((a) => a.role === 'visitor'); i++) sim.stepOnce();
    expect(sim.agents.some((a) => a.role === 'visitor')).toBe(false);
  });

  it('mock live source is deterministic', () => {
    expect(new MockLiveEventSource('a').generate(20)).toEqual(new MockLiveEventSource('a').generate(20));
  });
});
