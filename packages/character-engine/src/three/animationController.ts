import { AnimationClip, AnimationMixer, LoopOnce, LoopRepeat, VectorKeyframeTrack, type AnimationAction, type Object3D } from 'three';
import { bindClips, resolveClip, type CanonicalAnimation, type ClipBinding } from '../animations.ts';

export interface PlayOptions {
  fade?: number; // crossfade seconds
  loop?: boolean;
  speed?: number;
}

export type AnimationEvent = { type: 'finished' | 'loop'; canonical: CanonicalAnimation; clip: string };

const ROOT_MOTION_EPSILON = 0.05;

/** True if a position track on the root bone moves the character horizontally (root motion). */
export function hasRootMotion(clip: AnimationClip, rootBone = 'root'): boolean {
  const t = clip.tracks.find((tr) => tr.name === `${rootBone}.position`);
  if (!t || t.values.length < 6) return false;
  const v = t.values;
  const n = v.length;
  return Math.hypot(v[n - 3]! - v[0]!, v[n - 1]! - v[2]!) > ROOT_MOTION_EPSILON;
}

/** Returns a copy with horizontal root translation removed (locomotion driven by simulation instead). */
export function makeInPlace(clip: AnimationClip, rootBone = 'root'): AnimationClip {
  const out = clip.clone();
  out.tracks = out.tracks.map((tr) => {
    if (tr.name !== `${rootBone}.position`) return tr;
    const values = Float32Array.from(tr.values);
    for (let i = 0; i < values.length; i += 3) {
      values[i] = tr.values[0]!;
      values[i + 2] = tr.values[2]!;
    }
    return new VectorKeyframeTrack(tr.name, Array.from(tr.times), Array.from(values));
  });
  return out;
}

/** Owns one AnimationMixer: canonical-state playback, crossfades, fallbacks, events and disposal. */
export class AnimationController {
  readonly mixer: AnimationMixer;
  readonly bindings: Record<CanonicalAnimation, ClipBinding>;
  private clips = new Map<string, AnimationClip>();
  private current: { canonical: CanonicalAnimation; action: AnimationAction } | null = null;
  private listeners = new Set<(e: AnimationEvent) => void>();
  private root: Object3D;
  private disposed = false;

  constructor(root: Object3D, clips: AnimationClip[]) {
    this.root = root;
    this.mixer = new AnimationMixer(root);
    for (const c of clips) this.clips.set(c.name, hasRootMotion(c) ? makeInPlace(c) : c);
    this.bindings = bindClips([...this.clips.keys()]);
    const relay = (type: AnimationEvent['type']) => (e: { action: AnimationAction }) => {
      if (this.current?.action !== e.action) return;
      const ev = { type, canonical: this.current.canonical, clip: e.action.getClip().name };
      for (const l of this.listeners) l(ev);
    };
    this.mixer.addEventListener('finished', relay('finished') as never);
    this.mixer.addEventListener('loop', relay('loop') as never);
  }

  get state(): CanonicalAnimation | null {
    return this.current?.canonical ?? null;
  }

  on(fn: (e: AnimationEvent) => void): () => void {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }

  /** Plays the canonical state (or its fallback). Returns the canonical state actually played. */
  play(wanted: CanonicalAnimation, opts: PlayOptions = {}): CanonicalAnimation | null {
    if (this.disposed) return null;
    const resolved = resolveClip(this.bindings, wanted);
    if (!resolved) return null;
    const { fade = 0.25, loop = true, speed = 1 } = opts;
    const action = this.mixer.clipAction(this.clips.get(resolved.clip)!);
    action.setLoop(loop ? LoopRepeat : LoopOnce, loop ? Infinity : 1);
    action.clampWhenFinished = !loop;
    action.timeScale = speed;
    if (this.current?.action === action) return resolved.canonical;
    action.reset().setEffectiveWeight(1).fadeIn(fade).play();
    this.current?.action.fadeOut(fade);
    this.current = { canonical: resolved.canonical, action };
    return resolved.canonical;
  }

  setSpeed(speed: number) {
    if (this.current) this.current.action.timeScale = speed;
  }

  update(dt: number) {
    if (!this.disposed) this.mixer.update(dt);
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.listeners.clear();
    this.mixer.stopAllAction();
    for (const c of this.clips.values()) this.mixer.uncacheClip(c);
    this.mixer.uncacheRoot(this.root);
    this.current = null;
  }
}
