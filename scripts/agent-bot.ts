/**
 * Example out-of-process AI controller (rule-based, no LLM). Shows the loop any agent uses:
 * observe (GET /api/agents/:id) -> decide -> act (POST /api/agents/commands) -> read results (events).
 * Replace `decide` with an LLM call; use GET /api/agents/schema as its tool definition.
 *
 *   pnpm dev:server & pnpm dev   # game open in a browser
 *   node scripts/agent-bot.ts mai [http://127.0.0.1:4040]
 */
const [agent = 'mai', base = 'http://127.0.0.1:4040', worldId, sessionId] = process.argv.slice(2);
if (!worldId || !sessionId) throw new Error('Usage: node scripts/agent-bot.ts <agent> <base-url> <worldId> <sessionId>');
const scope = new URLSearchParams({ worldId, sessionId });
const api = async (path: string, body?: unknown) => {
  const res = await fetch(base + path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {});
  if (!res.ok) throw new Error(`${path}: ${res.status} ${await res.text()}`);
  return res.json();
};

type Obs = {
  hour: number;
  self: { command: unknown; queued: number; room: string | null };
  here: { slots: { id: string; action: string }[]; people: { name: string }[] } | null;
  rooms: { id: string; type: string }[];
};
const pick = <T>(xs: T[]) => xs[Math.floor(Math.random() * xs.length)];

function decide(o: Obs): unknown[] {
  if (o.self.command || o.self.queued) return []; // still busy
  const greet = o.here?.people.length ? [{ agent, type: 'say', text: `Chào ${o.here.people[0]!.name}!` }] : [];
  const seat = o.here?.slots.find((s) => s.action === 'sit');
  if (seat && Math.random() < 0.5) return [...greet, { agent, type: 'goto', target: seat.id }, { agent, type: 'wait', seconds: 20, queue: true }];
  const room = pick(o.rooms.filter((r) => r.id !== o.self.room));
  return room ? [...greet, { agent, type: 'goto', target: room.id }] : [];
}

await api(`/api/agents/commands?${scope}`, { agent, type: 'control', mode: 'ai' });
console.log(`controlling ${agent}; Ctrl+C to stop (agent stays in ai mode, send mode "routine" to release)`);
for (;;) {
  const { observation, events } = await api(`/api/agents/${encodeURIComponent(agent)}?${scope}`);
  const cmds = decide(observation);
  if (cmds.length) {
    await api(`/api/agents/commands?${scope}`, cmds);
    console.log(`${observation.hour.toFixed(2)}h @${observation.self.room}:`, JSON.stringify(cmds));
  }
  for (const e of events.slice(-1)) console.log('  last result:', JSON.stringify(e));
  await new Promise((r) => setTimeout(r, 2000));
}
