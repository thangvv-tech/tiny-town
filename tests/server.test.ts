import { afterAll, describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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

  it('saves a validated world draft separately from production configuration', async () => {
    const world = configuredWorld();
    const put = await app.inject({ method: 'PUT', url: '/api/world-drafts/preview-1', payload: { world, expectedRevision: null } });
    expect(put.statusCode).toBe(200);
    expect(put.json().revision).toBe(1);
    expect((await app.inject('/api/world-drafts/preview-1')).json().world.id).toBe(world.id);
    expect((await app.inject({ method: 'PUT', url: '/api/world-drafts/preview-1', payload: { world, expectedRevision: null } })).statusCode).toBe(409);
  });

  it('persists prefab updates and rejects invalid prefab requests', async () => {
    const prefab = { label: 'Studio', width: 4, depth: 4, rooms: [{ key: 'main', type: 'living', x: 0, z: 0, w: 4, d: 4 }], entrance: { room: 'main', at: 2 } };
    expect((await app.inject('/api/prefabs/flat-1')).statusCode).toBe(404);
    expect((await app.inject({ method: 'PUT', url: '/api/prefabs/flat-1', payload: { prefab } })).statusCode).toBe(400);
    const create = await app.inject({ method: 'PUT', url: '/api/prefabs/flat-1', payload: { prefab, expectedRevision: null } });
    expect(create.statusCode).toBe(200);
    expect(create.json().revision).toBe(1);
    expect((await app.inject({ method: 'PUT', url: '/api/prefabs/flat-1', payload: { prefab, expectedRevision: null } })).statusCode).toBe(409);
    expect((await app.inject('/api/prefabs')).json().prefabs).toContainEqual({ id: 'flat-1', revision: 1 });
    let response = await app.inject('/api/prefabs/flat-1');
    expect(response.json().prefab.label).toBe('Studio');
    expect(response.json().revision).toBe(1);
    const update = await app.inject({ method: 'PUT', url: '/api/prefabs/flat-1', payload: { prefab: { ...prefab, label: 'Updated' }, expectedRevision: 1 } });
    expect(update.statusCode).toBe(200);
    expect(update.json().revision).toBe(2);
    expect((await app.inject({ method: 'PUT', url: '/api/prefabs/flat-1', payload: { prefab, expectedRevision: 1 } })).statusCode).toBe(409);
    response = await app.inject('/api/prefabs/flat-1');
    expect(response.json().prefab.label).toBe('Updated');
    expect((await app.inject({ method: 'PUT', url: '/api/prefabs/flat-1', payload: { prefab: {} } })).statusCode).toBe(400);
    const invalid = { ...prefab, rooms: [{ ...prefab.rooms[0], x: 10 }] };
    expect((await app.inject({ method: 'PUT', url: '/api/prefabs/flat-1', payload: { prefab: invalid, expectedRevision: 2 } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'PUT', url: '/api/prefabs/bad%20name', payload: { prefab } })).statusCode).toBe(400);
    expect((await app.inject('/api/prefabs/flat-1')).json().prefab.label).toBe('Updated');
  });

  it('migrates legacy prefabs without losing rows', () => {
    const dir = mkdtempSync(join(tmpdir(), 'prefab-migration-'));
    const path = join(dir, 'db.sqlite');
    try {
      const old = new DatabaseSync(path);
      old.exec(`CREATE TABLE prefabs (id TEXT PRIMARY KEY, data TEXT NOT NULL); INSERT INTO prefabs VALUES ('legacy', '{"label":"saved"}')`);
      old.close();
      const migrated = openDb(path);
      expect(migrated.getPrefab('legacy')).toEqual({ prefab: { label: 'saved' }, revision: 1 });
      migrated.close();
      const reopened = openDb(path);
      expect(reopened.getPrefab('legacy')).toEqual({ prefab: { label: 'saved' }, revision: 1 });
      reopened.close();
    } finally { rmSync(dir, { recursive: true, force: true }); }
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
