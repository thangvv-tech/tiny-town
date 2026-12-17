export const CANONICAL_ANIMATIONS = [
  'idle',
  'walk',
  'run',
  'sit',
  'stand',
  'sleep',
  'wake',
  'talk',
  'wave',
  'eat',
  'drink',
  'dance',
  'clap',
  'pickup',
  'carry',
  'interact',
  'surprised',
  'scared',
] as const;
export type CanonicalAnimation = (typeof CANONICAL_ANIMATIONS)[number];

/**
 * Source clip aliases per canonical state, in priority order.
 * `exact`: the clip depicts the action. `approximate`: closest available clip, flagged in UI/registry.
 * Authored clips (see three/authoredClips.ts) are prefixed `authored:`.
 */
const ALIASES: Record<CanonicalAnimation, { exact: string[]; approximate: string[] }> = {
  idle: { exact: ['idle', 'Idle'], approximate: ['static'] },
  walk: { exact: ['walk', 'Walk'], approximate: [] },
  run: { exact: ['run', 'Run', 'sprint', 'Gallop'], approximate: [] },
  sit: { exact: ['sit', 'Sit', 'Sitting'], approximate: ['crouch'] },
  stand: { exact: ['stand', 'StandUp'], approximate: [] },
  sleep: { exact: ['sleep', 'Sleep', 'Lie'], approximate: [] },
  wake: { exact: ['wake', 'WakeUp'], approximate: [] },
  talk: { exact: ['talk', 'Talk'], approximate: ['authored:talk', 'emote-yes'] },
  wave: { exact: ['wave', 'Wave', 'authored:wave'], approximate: [] },
  eat: { exact: ['eat', 'Eat', 'Eating'], approximate: ['holding-right'] },
  drink: { exact: ['drink', 'Drink'], approximate: ['holding-right'] },
  dance: { exact: ['dance', 'Dance'], approximate: [] },
  clap: { exact: ['clap', 'Clap'], approximate: [] },
  pickup: { exact: ['pick-up', 'pickup', 'PickUp'], approximate: [] },
  carry: { exact: ['carry', 'holding-both'], approximate: [] },
  interact: { exact: ['interact', 'interact-right', 'Interact'], approximate: ['interact-left'] },
  surprised: { exact: ['surprised'], approximate: ['emote-no'] },
  scared: { exact: ['scared'], approximate: [] },
};

/** Used when neither exact nor approximate clip exists. Always terminates in 'idle'. */
export const FALLBACK: Partial<Record<CanonicalAnimation, CanonicalAnimation>> = {
  run: 'walk',
  stand: 'idle',
  sleep: 'sit',
  wake: 'idle',
  eat: 'interact',
  drink: 'interact',
  dance: 'wave',
  clap: 'wave',
  carry: 'walk',
  surprised: 'idle',
  scared: 'idle',
};

export interface ClipBinding {
  canonical: CanonicalAnimation;
  clip: string | null;
  quality: 'exact' | 'approximate' | 'missing';
}

/** Discovers which canonical states are backed by actual clips. */
export function bindClips(clipNames: readonly string[]): Record<CanonicalAnimation, ClipBinding> {
  const names = new Set(clipNames);
  const out = {} as Record<CanonicalAnimation, ClipBinding>;
  for (const c of CANONICAL_ANIMATIONS) {
    const exact = ALIASES[c].exact.find((n) => names.has(n));
    const approx = ALIASES[c].approximate.find((n) => names.has(n));
    out[c] = { canonical: c, clip: exact ?? approx ?? null, quality: exact ? 'exact' : approx ? 'approximate' : 'missing' };
  }
  return out;
}

/** Resolves a canonical request to a playable clip name following the fallback chain. */
export function resolveClip(
  bindings: Record<CanonicalAnimation, ClipBinding>,
  wanted: CanonicalAnimation,
): { canonical: CanonicalAnimation; clip: string } | null {
  const visited = new Set<CanonicalAnimation>();
  let cur: CanonicalAnimation | undefined = wanted;
  while (cur && !visited.has(cur)) {
    visited.add(cur);
    const b = bindings[cur];
    if (b.clip) return { canonical: cur, clip: b.clip };
    cur = FALLBACK[cur] ?? (cur === 'idle' ? undefined : 'idle');
  }
  return null;
}

/** Map a source clip name back to its canonical state (registry annotation). */
export function canonicalFor(clipName: string): CanonicalAnimation | null {
  for (const c of CANONICAL_ANIMATIONS) if (ALIASES[c].exact.includes(clipName)) return c;
  return null;
}
