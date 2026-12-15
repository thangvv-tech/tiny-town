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
    CREATE TABLE IF NOT EXISTS live_events (
      id TEXT PRIMARY KEY,
      source TEXT NOT NULL,
      type TEXT NOT NULL,
      user_id TEXT NOT NULL,
      ts INTEGER NOT NULL,
      data TEXT NOT NULL
    );
  `);
  const insertSnap = db.prepare('INSERT INTO snapshots (world_id, tick, data) VALUES (?, ?, ?)');
  const latestSnap = db.prepare('SELECT id, tick, created_at, data FROM snapshots WHERE world_id = ? ORDER BY id DESC LIMIT 1');
  const prune = db.prepare('DELETE FROM snapshots WHERE world_id = ? AND id NOT IN (SELECT id FROM snapshots WHERE world_id = ? ORDER BY id DESC LIMIT 20)');
  const insertEvent = db.prepare('INSERT OR IGNORE INTO live_events (id, source, type, user_id, ts, data) VALUES (?, ?, ?, ?, ?, ?)');
  return {
    db,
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
