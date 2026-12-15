import { afterAll, describe, expect, it } from 'vitest';
import { buildWorld } from '@scene-kit/world-engine';
import { Simulation } from '@scene-kit/simulation-engine';
import { openDb } from '../apps/server/src/db.ts';
import { buildServer } from '../apps/server/src/app.ts';
import { configuredWorld, registry, residents } from './helpers.ts';

process.env.LOG_LEVEL = 'silent';
const db = openDb(':memory:');
const app = buildServer(db);
afterAll(() => app.close());

describe('server', () => {
  it('health', async () => {
    const r = await app.inject('/api/health');
    expect(r.json().ok).toBe(true);
  });

  it('stores and returns simulation snapshots', async () => {
    const sim = new Simulation(buildWorld(configuredWorld(), registry()), residents(), { seed: 'srv' });
    for (let i = 0; i < 100; i++) sim.stepOnce();
    const post = await app.inject({ method: 'POST', url: '/api/snapshots', payload: { snapshot: sim.snapshot() } });
    expect(post.statusCode).toBe(200);
    const get = await app.inject('/api/snapshots/latest?worldId=ktt-404');
    expect(get.json().snapshot).toEqual(sim.snapshot());
    expect((await app.inject('/api/snapshots/latest?worldId=nope')).statusCode).toBe(404);
  });

  it('validates input at the boundary', async () => {
    expect((await app.inject({ method: 'POST', url: '/api/snapshots', payload: { snapshot: { version: 2 } } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: '/api/live/events', payload: { type: 'x' } })).statusCode).toBe(400);
    const ok = await app.inject({
      method: 'POST',
      url: '/api/live/events',
      payload: { id: 'e', source: 't', type: 'like', userId: 'u', username: 'n', timestamp: 1, payload: {} },
    });
    expect(ok.statusCode).toBe(200);
  });
});
