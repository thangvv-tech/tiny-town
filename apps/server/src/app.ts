import Fastify from 'fastify';
import cors from '@fastify/cors';
import { LiveEvent } from '@scene-kit/asset-core';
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
  let agentState: { worldId: string; state: unknown; observations: Record<string, unknown>; events: unknown[]; receivedAt: number } | null = null;
  let stopMock: (() => void) | null = null;
  if (opts.mockLive) stopMock = new MockLiveEventSource('server-mock', opts.mockIntervalMs ?? 5000, opts.mockContent).start(broadcast);
  app.addHook('onClose', async () => stopMock?.());

  app.get('/api/health', async () => ({ ok: true, clients: clients.size }));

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
    if (!clients.size) return reply.code(503).send({ error: 'game not connected' });
    const cmds = Array.isArray(body.data) ? body.data : [body.data];
    for (const c of clients) for (const cmd of cmds) c(cmd, 'command');
    return { delivered: clients.size, commands: cmds.length };
  });

  app.post('/api/agents/state', async (req, reply) => {
    const body = z
      .object({
        worldId: z.string().min(1).max(100),
        state: z.unknown(),
        observations: z.record(z.string(), z.unknown()),
        events: z.array(z.unknown()).max(500),
      })
      .safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'invalid state' });
    // Keep recent command results across pushes so slow pollers still see them.
    const events = [...(agentState?.events ?? []), ...body.data.events].slice(-200);
    agentState = { ...body.data, events, receivedAt: Date.now() };
    return { ok: true };
  });

  app.get('/api/agents/state', async (_req, reply) => agentState ?? reply.code(404).send({ error: 'no state yet (is the game open?)' }));

  app.get('/api/agents/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const obs = agentState?.observations[id];
    if (!obs) return reply.code(404).send({ error: `no agent ${id}` });
    return {
      observation: obs,
      events: agentState!.events.filter((e) => (e as { agent?: string }).agent === id).slice(-20),
      receivedAt: agentState!.receivedAt,
    };
  });

  /** Server-sent events stream consumed by the game. */
  app.get('/api/live/stream', (req, reply) => {
    reply.raw.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
    reply.raw.write(': connected\n\n');
    const send = (data: unknown, event?: string) => reply.raw.write(`${event ? `event: ${event}\n` : ''}data: ${JSON.stringify(data)}\n\n`);
    clients.add(send);
    const ping = setInterval(() => reply.raw.write(': ping\n\n'), 15000);
    req.raw.on('close', () => {
      clearInterval(ping);
      clients.delete(send);
    });
  });

  return app;
}
