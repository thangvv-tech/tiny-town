import Fastify from 'fastify';
import cors from '@fastify/cors';
import { AssetRegistry, LiveEvent } from '@scene-kit/asset-core';
import { ApartmentTemplate, WorldConfig, WorldConfigSession, WorldDesignSession } from '@scene-kit/world-engine';
import { readFileSync } from 'node:fs';
import sharedProps from '../../../configs/props.json' with { type: 'json' };
import { AgentCommand, commandJsonSchema, MockLiveEventSource, SimSnapshot } from '@scene-kit/simulation-engine';
import { z } from 'zod';
import type { Db } from './db.ts';

export function buildServer(db: Db, opts: { mockLive?: boolean; mockIntervalMs?: number; mockContent?: { names?: string[]; comments?: string[] } } = {}) {
  const app = Fastify({ logger: { level: process.env.LOG_LEVEL ?? 'info' }, bodyLimit: 2 * 1024 * 1024 });
  void app.register(cors, { origin: [/^http:\/\/localhost:\d+$/, /^http:\/\/127\.0\.0\.1:\d+$/] });

  /** SSE subscribers; `event` = SSE event name (default `message` = live event, `command` = agent command). */
  const clients = new Set<(data: unknown, event?: string) => void>();
  const broadcast = (e: LiveEvent) => {
    db.recordEvent(e);
    for (const c of clients) c(e);
  };
  /** Latest world state pushed by the running game (the simulation runs in the game client). */
  const identity = z.object({ sessionId: z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/), worldId: z.string().min(1).max(100) });
  type Identity = z.infer<typeof identity>;
  const key = (id: Identity) => JSON.stringify([id.worldId, id.sessionId]);
  const sessions = new Map<string, (data: unknown, event?: string) => void>();
  const states = new Map<
    string,
    { worldId: string; sessionId: string; state: unknown; observations: Record<string, unknown>; events: unknown[]; receivedAt: number }
  >();
  const pendingCmds = new Map<string, { cmd: unknown; id: string | undefined; sentAt: number }[]>();
  let stopMock: (() => void) | null = null;
  if (opts.mockLive) stopMock = new MockLiveEventSource('server-mock', opts.mockIntervalMs ?? 5000, opts.mockContent).start(broadcast);
  app.addHook('onClose', async () => stopMock?.());

  app.get('/api/health', async () => ({ ok: true, clients: clients.size }));

  const prefabId = z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/);
  const prefabRegistry = new AssetRegistry(JSON.parse(readFileSync(new URL('../../../assets/manifests/registry.json', import.meta.url), 'utf8')));
  app.get('/api/world-drafts/:id', async (req, reply) => {
    const id = prefabId.safeParse((req.params as { id: string }).id);
    if (!id.success) return reply.code(400).send({ error: 'invalid draft id' });
    return db.getWorldDraft(id.data) ?? reply.code(404).send({ error: 'draft not found' });
  });
  app.put('/api/world-drafts/:id', async (req, reply) => {
    const id = prefabId.safeParse((req.params as { id: string }).id);
    const body = z.object({ world: WorldConfig, expectedRevision: z.number().int().positive().nullable() }).safeParse(req.body);
    if (!id.success || !body.success) return reply.code(400).send({ error: 'invalid world draft' });
    try {
      new WorldConfigSession(body.data.world, prefabRegistry).compile();
    } catch (error) {
      return reply.code(400).send({ error: error instanceof Error ? error.message : String(error) });
    }
    const revision = db.saveWorldDraft(id.data, body.data.world, body.data.expectedRevision);
    if (revision === null) return reply.code(409).send({ error: 'world draft revision conflict' });
    return { ok: true, revision };
  });
  app.get('/api/prefabs', async () => ({ prefabs: db.listPrefabs() }));
  app.get('/api/prefabs/:id', async (req, reply) => {
    const id = prefabId.safeParse((req.params as { id: string }).id);
    if (!id.success) return reply.code(400).send({ error: 'invalid prefab id' });
    const prefab = db.getPrefab(id.data);
    return prefab === null ? reply.code(404).send({ error: 'prefab not found' }) : prefab;
  });
  app.put('/api/prefabs/:id', async (req, reply) => {
    const id = prefabId.safeParse((req.params as { id: string }).id);
    if (!id.success) return reply.code(400).send({ error: 'invalid prefab id' });
    const body = z.object({ prefab: ApartmentTemplate, expectedRevision: z.number().int().positive().nullable() }).safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'invalid prefab', issues: body.error.issues });
    const validation = WorldDesignSession.fromJSON(body.data.prefab).validateForRuntime(prefabRegistry, sharedProps);
    if (!validation.valid) return reply.code(400).send({ error: 'prefab validation failed', validation });
    const revision = db.savePrefab(id.data, body.data.prefab, body.data.expectedRevision);
    if (revision === null) return reply.code(409).send({ error: 'prefab revision conflict' });
    return { ok: true, id: id.data, revision };
  });

  app.post('/api/snapshots', async (req, reply) => {
    const body = z.object({ snapshot: SimSnapshot }).safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'invalid snapshot', issues: body.error.issues.slice(0, 5) });
    const id = db.saveSnapshot(body.data.snapshot.worldId, body.data.snapshot.tick, body.data.snapshot);
    return { id };
  });

  app.get('/api/snapshots/latest', async (req, reply) => {
    const q = z.object({ worldId: z.string().min(1).max(100) }).safeParse(req.query);
    if (!q.success) return reply.code(400).send({ error: 'worldId required' });
    const snap = db.latestSnapshot(q.data.worldId);
    return snap ?? reply.code(404).send({ error: 'no snapshot' });
  });

  /** Inject a live event (future TikTok adapter posts here). */
  app.post('/api/live/events', async (req, reply) => {
    const e = LiveEvent.safeParse(req.body);
    if (!e.success) return reply.code(400).send({ error: 'invalid live event', issues: e.error.issues.slice(0, 5) });
    broadcast(e.data);
    return { delivered: clients.size };
  });

  /* ---- AI agent control: commands relay to the game, observations come back from it ---- */

  app.get('/api/agents/schema', async () => ({ command: commandJsonSchema() }));

  app.post('/api/agents/commands', async (req, reply) => {
    const body = z.union([AgentCommand, z.array(AgentCommand).max(50)]).safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'invalid command', issues: body.error.issues.slice(0, 5) });
    const target = identity.safeParse(req.query);
    if (!target.success) return reply.code(400).send({ error: 'sessionId and worldId required' });
    const client = sessions.get(key(target.data));
    if (!client) return reply.code(404).send({ error: 'game session not connected' });
    const cmds = Array.isArray(body.data) ? body.data : [body.data];
    const sessionKey = key(target.data);
    const pending = pendingCmds.get(sessionKey) ?? [];
    for (const cmd of cmds) {
      client(cmd, 'command');
      pending.push({ cmd, id: (cmd as { id?: string }).id, sentAt: Date.now() });
    }
    pendingCmds.set(sessionKey, pending);
    return { delivered: 1, commands: cmds.length };
  });

  app.post('/api/agents/state', async (req, reply) => {
    const body = z
      .object({
        ...identity.shape,
        state: z.unknown(),
        observations: z.record(z.string(), z.unknown()),
        events: z.array(z.unknown()).max(500),
      })
      .safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'invalid state' });
    const id = key(body.data);
    if (!sessions.has(id)) return reply.code(404).send({ error: 'game session not connected' });
    const events = [...(states.get(id)?.events ?? []), ...body.data.events].slice(-200);
    states.set(id, { ...body.data, events, receivedAt: Date.now() });
    // Clear pending commands that the game reported completing (any status).
    const ackedIds = new Set(body.data.events.map((e) => (e as { id?: string }).id).filter(Boolean));
    if (ackedIds.size) {
      const p = pendingCmds.get(id);
      if (p)
        pendingCmds.set(
          id,
          p.filter((c) => !c.id || !ackedIds.has(c.id)),
        );
    }
    return { ok: true };
  });

  app.get('/api/agents/sessions', async () =>
    Array.from(sessions.keys(), (entry) => {
      const [worldId, sessionId] = JSON.parse(entry) as [string, string];
      return { worldId, sessionId, receivedAt: states.get(entry)?.receivedAt ?? null };
    }),
  );

  app.get('/api/agents/commands/pending', async (req, reply) => {
    const target = identity.safeParse(req.query);
    if (!target.success) return reply.code(400).send({ error: 'sessionId and worldId required' });
    const now = Date.now();
    const TIMEOUT_MS = 30_000;
    return (pendingCmds.get(key(target.data)) ?? []).map((p) => ({ ...p, ageMs: now - p.sentAt, timedOut: now - p.sentAt > TIMEOUT_MS }));
  });

  app.get('/api/agents/state', async (req, reply) => {
    const target = identity.safeParse(req.query);
    if (!target.success) return reply.code(400).send({ error: 'sessionId and worldId required' });
    return states.get(key(target.data)) ?? reply.code(404).send({ error: 'no state for session' });
  });

  app.get('/api/agents/:id', async (req, reply) => {
    const target = identity.safeParse(req.query);
    if (!target.success) return reply.code(400).send({ error: 'sessionId and worldId required' });
    const { id } = req.params as { id: string };
    const state = states.get(key(target.data));
    const obs = state?.observations[id];
    if (!state || !obs) return reply.code(404).send({ error: `no agent ${id}` });
    return { observation: obs, events: state.events.filter((e) => (e as { agent?: string }).agent === id).slice(-20), receivedAt: state.receivedAt };
  });

  /** Server-sent events stream consumed by the game. */
  app.get('/api/live/stream', (req, reply) => {
    const target = identity.safeParse(req.query);
    if (!target.success) return reply.code(400).send({ error: 'sessionId and worldId required' });
    const sessionKey = key(target.data);
    if (sessions.has(sessionKey)) return reply.code(409).send({ error: 'session already connected' });
    reply.raw.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
    reply.raw.write(': connected\n\n');
    const send = (data: unknown, event?: string) => reply.raw.write(`${event ? `event: ${event}\n` : ''}data: ${JSON.stringify(data)}\n\n`);
    clients.add(send);
    sessions.set(sessionKey, send);
    const ping = setInterval(() => reply.raw.write(': ping\n\n'), 15000);
    req.raw.on('close', () => {
      clearInterval(ping);
      clients.delete(send);
      if (sessions.get(sessionKey) === send) {
        sessions.delete(sessionKey);
        states.delete(sessionKey);
        pendingCmds.delete(sessionKey);
      }
    });
  });

  return app;
}
