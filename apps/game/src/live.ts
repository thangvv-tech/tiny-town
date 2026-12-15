import { commandJsonSchema, MockLiveEventSource, SimSnapshot, type SimEvent, type Simulation } from '@scene-kit/simulation-engine';
import { useUi } from './store.ts';
import liveConfig from '../../../configs/presentation/live.json';

/** Live events: server SSE (/api/live/stream) when available, otherwise an in-browser mock source. */
export function connectLive(sim: Simulation): () => void {
  const log = useUi.getState().log;
  const handle = (raw: unknown) => {
    if (!useUi.getState().liveEnabled) return;
    try {
      const ok = sim.handleLiveEvent(raw);
      const e = raw as { type: string; username: string; payload?: { text?: string } };
      log(`${ok ? '•' : '○'} ${e.username}: ${e.type}${e.payload?.text ? ` "${e.payload.text}"` : ''}`);
    } catch (err) {
      log(`rejected live event: ${(err as Error).message.slice(0, 80)}`);
    }
  };
  let stopMock: (() => void) | null = null;
  const es = new EventSource('/api/live/stream');
  es.onopen = () => {
    stopMock?.();
    stopMock = null;
    useUi.getState().set({ server: 'online' });
  };
  es.onmessage = (m) => handle(JSON.parse(m.data));
  es.addEventListener('command', (m) => command(JSON.parse(m.data)));

  // AI agent control. Commands: server relay (POST /api/agents/commands) or `window.sceneAgents` in this page.
  const command = (raw: unknown) => {
    try {
      const r = sim.command(raw);
      if (!r.ok) log(`AI command failed: ${r.reason}`);
      return r;
    } catch (err) {
      log(`rejected AI command: ${(err as Error).message.slice(0, 80)}`);
      return { ok: false, reason: (err as Error).message };
    }
  };
  const events: SimEvent[] = []; // recent results, for window.sceneAgents.events()
  const unsent: SimEvent[] = []; // results not yet acknowledged by the server
  let sending = false;
  const offEvents = sim.on((e) => {
    if (e.type !== 'command') return;
    if (events.push(e) > 200) events.shift();
    if (unsent.push(e) > 200) unsent.shift();
  });
  Object.assign(window, {
    sceneAgents: { command, observe: (id: string) => sim.observe(id), state: () => sim.state(), schema: commandJsonSchema, events: () => [...events] },
  });
  // Push perception to the server once a second so out-of-process agents can poll it.
  const push = setInterval(() => {
    if (useUi.getState().server !== 'online' || sending) return;
    sending = true;
    const count = unsent.length;
    const observations = Object.fromEntries(sim.agents.map((a) => [a.id, sim.observe(a.id)]));
    void fetch('/api/agents/state', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ worldId: sim.layout.config.id, state: sim.state(), observations, events: unsent.slice(0, count) }),
    })
      .then((res) => {
        if (res.ok) unsent.splice(0, count);
      })
      .catch(() => {})
      .finally(() => {
        sending = false;
      });
  }, 1000);
  es.onerror = () => {
    useUi.getState().set({ server: 'offline' });
    if (!stopMock) {
      log('server offline: using local mock live events');
      stopMock = new MockLiveEventSource('browser-mock', 5000, liveConfig.mock).start(handle);
    }
  };
  return () => {
    es.close();
    stopMock?.();
    clearInterval(push);
    offEvents();
  };
}

/** Persists the simulation to the local server (SQLite). Silently disabled when the server is down. */
export async function restoreSnapshot(sim: Simulation): Promise<boolean> {
  try {
    const res = await fetch(`/api/snapshots/latest?worldId=${encodeURIComponent(sim.layout.config.id)}`);
    if (!res.ok) return false;
    sim.restore(SimSnapshot.parse((await res.json()).snapshot));
    useUi.getState().log(`restored snapshot (tick ${sim.tick})`);
    return true;
  } catch {
    return false;
  }
}

export async function saveSnapshot(sim: Simulation): Promise<boolean> {
  try {
    const res = await fetch('/api/snapshots', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ snapshot: sim.snapshot() }),
    });
    return res.ok;
  } catch {
    return false;
  }
}
