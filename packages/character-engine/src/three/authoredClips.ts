import { AnimationClip, Quaternion, QuaternionKeyframeTrack, Vector3 } from 'three';

/**
 * Clips authored in code for the 7-joint Kenney mini rig where the source pack has no equivalent.
 * Registry marks these as provenance "authored", never "source".
 */
const q = (axis: Vector3, deg: number) => new Quaternion().setFromAxisAngle(axis, (deg * Math.PI) / 180).toArray();
const Z = new Vector3(0, 0, 1);
const X = new Vector3(1, 0, 0);

function track(bone: string, times: number[], rots: number[][]) {
  return new QuaternionKeyframeTrack(`${bone}.quaternion`, times, rots.flat());
}

/** Layers authored bone tracks over the idle clip so un-authored bones keep breathing naturally. */
export function authoredClips(idle?: AnimationClip): AnimationClip[] {
  return rawAuthoredClips().map((c) => {
    if (!idle) return c;
    const own = new Set(c.tracks.map((t) => t.name));
    const base = idle.tracks.filter((t) => !own.has(t.name)).map((t) => t.clone());
    return new AnimationClip(c.name, c.duration, [...base, ...c.tracks]);
  });
}

function rawAuthoredClips(): AnimationClip[] {
  // Raised right arm swinging side to side.
  const wave = new AnimationClip('authored:wave', 1.2, [track('arm-right', [0, 0.3, 0.6, 0.9, 1.2], [q(Z, -70), q(Z, -45), q(Z, -70), q(Z, -45), q(Z, -70)])]);
  // Small head nods + arm gesture.
  const talk = new AnimationClip('authored:talk', 1.6, [
    track('head', [0, 0.4, 0.8, 1.2, 1.6], [q(X, 0), q(X, 8), q(X, 0), q(X, 6), q(X, 0)]),
    track('arm-left', [0, 0.8, 1.6], [q(X, 0), q(X, -35), q(X, 0)]),
  ]);
  return [wave, talk];
}
