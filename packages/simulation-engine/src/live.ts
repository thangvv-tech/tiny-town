import { createRng, type LiveEvent } from '@scene-kit/asset-core';

/**
 * Generic boundary for live platforms (TikTok LIVE later). Phase 1 ships only this mock source;
 * a real adapter must emit the same LiveEvent shape.
 */
export interface LiveEventSource {
  readonly name: string;
  start(emit: (e: LiveEvent) => void): () => void;
}

const NAMES = ['viewer1', 'viewer2', 'viewer3'];
const COMMENTS = ['Xin chào!', 'Ở đây có gì vui?', 'Mọi người khỏe không?'];
const TYPES = ['join', 'like', 'like', 'comment', 'comment', 'gift'] as const;

/** Deterministic mock: same seed => same event sequence. `generate` is pure; `start` adds a timer. */
export class MockLiveEventSource implements LiveEventSource {
  readonly name = 'mock';
  private seed: string;
  private intervalMs: number;
  private names: string[];
  private comments: string[];
  constructor(seed = 'mock-live', intervalMs = 4000, content: { names?: string[]; comments?: string[] } = {}) {
    this.seed = seed;
    this.intervalMs = intervalMs;
    this.names = content.names?.length ? content.names : NAMES;
    this.comments = content.comments?.length ? content.comments : COMMENTS;
  }

  generate(count: number, startTs = 0): LiveEvent[] {
    const rng = createRng(this.seed);
    return Array.from({ length: count }, (_, i) => {
      const type = rng.pick(TYPES);
      const user = rng.pick(this.names);
      return {
        id: `${this.seed}-${i}`,
        source: this.name,
        type,
        userId: `u_${user}`,
        username: user,
        timestamp: startTs + i * this.intervalMs,
        payload: type === 'comment' ? { text: rng.pick(this.comments) } : type === 'gift' ? { gift: 'rose', count: 1 + rng.int(5) } : {},
      };
    });
  }

  start(emit: (e: LiveEvent) => void): () => void {
    const events = this.generate(10_000, Date.now());
    let i = 0;
    const t = setInterval(() => emit({ ...events[i % events.length]!, id: `${this.seed}-${i++}`, timestamp: Date.now() }), this.intervalMs);
    return () => clearInterval(t);
  }
}
