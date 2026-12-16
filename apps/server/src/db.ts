import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

/** SQLite via Node's built-in node:sqlite (no native addon to compile). */
export function openDb(path: string) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS snapshots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      world_id TEXT NOT NULL,
      tick INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      data TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS snapshots_world ON snapshots(world_id, id);
    CREATE TABLE IF NOT EXISTS prefabs (
      id TEXT PRIMARY KEY,
      data TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS world_drafts (
      id TEXT PRIMARY KEY,
      data TEXT NOT NULL,
      revision INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS live_events (
      id TEXT PRIMARY KEY,
      source TEXT NOT NULL,
      type TEXT NOT NULL,
      user_id TEXT NOT NULL,
      ts INTEGER NOT NULL,
      data TEXT NOT NULL
    );
  `);
  const columns = db.prepare('PRAGMA table_info(prefabs)').all() as { name: string }[];
  if (!columns.some((column) => column.name === 'revision')) db.exec('ALTER TABLE prefabs ADD COLUMN revision INTEGER NOT NULL DEFAULT 1');
  const createPrefab = db.prepare('INSERT INTO prefabs (id, data, revision) VALUES (?, ?, 1) ON CONFLICT(id) DO NOTHING');
  const updatePrefab = db.prepare('UPDATE prefabs SET data = ?, revision = revision + 1 WHERE id = ? AND revision = ?');
  const getPrefab = db.prepare('SELECT data, revision FROM prefabs WHERE id = ?');
  const listPrefabs = db.prepare('SELECT id, revision FROM prefabs ORDER BY id');
  const createWorldDraft = db.prepare('INSERT INTO world_drafts (id, data, revision) VALUES (?, ?, 1) ON CONFLICT(id) DO NOTHING');
  const updateWorldDraft = db.prepare('UPDATE world_drafts SET data = ?, revision = revision + 1 WHERE id = ? AND revision = ?');
  const getWorldDraft = db.prepare('SELECT data, revision FROM world_drafts WHERE id = ?');
  const insertSnap = db.prepare('INSERT INTO snapshots (world_id, tick, data) VALUES (?, ?, ?)');
  const latestSnap = db.prepare('SELECT id, tick, created_at, data FROM snapshots WHERE world_id = ? ORDER BY id DESC LIMIT 1');
  const prune = db.prepare('DELETE FROM snapshots WHERE world_id = ? AND id NOT IN (SELECT id FROM snapshots WHERE world_id = ? ORDER BY id DESC LIMIT 20)');
  const insertEvent = db.prepare('INSERT OR IGNORE INTO live_events (id, source, type, user_id, ts, data) VALUES (?, ?, ?, ?, ?, ?)');
  return {
    db,
    saveWorldDraft(id: string, world: unknown, expectedRevision: number | null): number | null {
      const data = JSON.stringify(world);
      const result = expectedRevision === null ? createWorldDraft.run(id, data) : updateWorldDraft.run(data, id, expectedRevision);
      return result.changes === 1 ? (expectedRevision ?? 0) + 1 : null;
    },
    getWorldDraft(id: string): { world: unknown; revision: number } | null {
      const row = getWorldDraft.get(id) as { data: string; revision: number } | undefined;
      return row ? { world: JSON.parse(row.data), revision: row.revision } : null;
    },
    savePrefab(id: string, prefab: unknown, expectedRevision: number | null): number | null {
      const data = JSON.stringify(prefab);
      const result = expectedRevision === null ? createPrefab.run(id, data) : updatePrefab.run(data, id, expectedRevision);
      return result.changes === 1 ? (expectedRevision ?? 0) + 1 : null;
    },
    getPrefab(id: string): { prefab: unknown; revision: number } | null {
      const row = getPrefab.get(id) as { data: string; revision: number } | undefined;
      return row ? { prefab: JSON.parse(row.data), revision: row.revision } : null;
    },
    listPrefabs(): { id: string; revision: number }[] {
      return listPrefabs.all() as { id: string; revision: number }[];
    },
    saveSnapshot(worldId: string, tick: number, data: unknown) {
      const r = insertSnap.run(worldId, tick, JSON.stringify(data));
      prune.run(worldId, worldId); // keep the last 20 per world
      return Number(r.lastInsertRowid);
    },
    latestSnapshot(worldId: string): { id: number; tick: number; createdAt: string; snapshot: unknown } | null {
      const row = latestSnap.get(worldId) as { id: number; tick: number; created_at: string; data: string } | undefined;
      return row ? { id: row.id, tick: row.tick, createdAt: row.created_at, snapshot: JSON.parse(row.data) } : null;
    },
    recordEvent(e: { id: string; source: string; type: string; userId: string; timestamp: number }) {
      insertEvent.run(e.id, e.source, e.type, e.userId, e.timestamp, JSON.stringify(e));
    },
    close: () => db.close(),
  };
}
export type Db = ReturnType<typeof openDb>;
