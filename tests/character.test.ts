import { describe, expect, it } from 'vitest';
import { AnimationClip, Group, NumberKeyframeTrack, VectorKeyframeTrack, Bone } from 'three';
import { bindClips, generateAppearance, resolveClip, restoreAppearance, serializeAppearance, skeletonsCompatible } from '@scene-kit/character-engine';
import { AnimationController, hasRootMotion, makeInPlace } from '@scene-kit/character-engine/three';
import { registry, readJson } from './helpers.ts';

const reg = registry();
const appearance = readJson('configs/characters/appearance.json');
const kenneyClips = reg.rigFamily(appearance.rigFamily)[0]!.animations.map((a) => a.name);

describe('animation mapping', () => {
  it('binds verified clips and flags approximations/missing', () => {
    const b = bindClips(kenneyClips);
    for (const c of ['idle', 'walk', 'run', 'sit', 'pickup', 'interact'] as const) expect(b[c].quality).toBe('exact');
    expect(b.run.clip).toBe('sprint');
    expect(b.sleep.quality).toBe('missing');
    expect(b.wave.quality).toBe('missing'); // only via authored clip
    expect(bindClips([...kenneyClips, 'authored:wave']).wave.quality).toBe('exact');
  });

  it('falls back along the chain and always ends at idle', () => {
    const b = bindClips(kenneyClips);
    expect(resolveClip(b, 'sleep')).toEqual({ canonical: 'sit', clip: 'sit' });
    expect(resolveClip(b, 'scared')).toEqual({ canonical: 'idle', clip: 'idle' });
    expect(resolveClip(bindClips([]), 'walk')).toBeNull();
  });
});

describe('character generation', () => {
  it('is deterministic and serializable', () => {
    const a = generateAppearance('seed-1', reg, 'resident', appearance);
    expect(generateAppearance('seed-1', reg, 'resident', appearance)).toEqual(a);
    expect(restoreAppearance(serializeAppearance(a), reg, appearance)).toEqual(a);
    const many = new Set(Array.from({ length: 40 }, (_, i) => generateAppearance(`s${i}`, reg, 'resident', appearance).bodyId));
    expect(many.size).toBeGreaterThan(5);
  });

  it('only uses parts verified on the primary rig', () => {
    for (let i = 0; i < 50; i++) {
      const a = generateAppearance(`r${i}`, reg, i % 5 === 0 ? 'guard' : 'resident', appearance);
      for (const id of [a.bodyId, a.headId]) expect(reg.get(id).skeleton?.rigFamily).toBe(appearance.rigFamily);
    }
    const guard = generateAppearance('g', reg, 'guard', appearance);
    expect(guard.accessoryIds.some((id) => id.endsWith('sunglasses'))).toBe(true);
  });

  it('rejects saved appearances referencing assets off the rig', () => {
    const a = { ...generateAppearance('x', reg, 'resident', appearance), bodyId: 'furniture.kenney-furniture.bed-single' };
    expect(() => restoreAppearance(JSON.stringify(a), reg, appearance)).toThrow(/not on rig/);
  });

  it('checks skeleton compatibility by joint names/order', () => {
    const j = reg.rigFamily(appearance.rigFamily)[0]!.skeleton!.joints;
    expect(skeletonsCompatible(j, [...j])).toBe(true);
    expect(skeletonsCompatible(j, [...j].reverse())).toBe(false);
  });
});

describe('AnimationController', () => {
  const rig = () => {
    const root = new Group();
    const bone = new Bone();
    bone.name = 'root';
    root.add(bone);
    return root;
  };
  const clip = (name: string, d = 1) => new AnimationClip(name, d, [new NumberKeyframeTrack('root.position[x]', [0, d], [0, 0])]);

  it('plays canonical states with crossfade, fallback, events and disposal', () => {
    const c = new AnimationController(rig(), [clip('idle'), clip('walk'), clip('pick-up', 0.5)]);
    expect(c.play('walk')).toBe('walk');
    expect(c.play('run')).toBe('walk'); // fallback
    expect(c.play('scared')).toBe('idle');
    const events: string[] = [];
    c.on((e) => events.push(`${e.type}:${e.canonical}`));
    c.play('pickup', { loop: false, fade: 0 });
    c.update(0.6);
    expect(events).toContain('finished:pickup');
    c.dispose();
    expect(c.play('idle')).toBeNull();
  });

  it('detects and strips root motion', () => {
    const moving = new AnimationClip('walk', 1, [new VectorKeyframeTrack('root.position', [0, 1], [0, 0, 0, 0, 0, 2])]);
    expect(hasRootMotion(moving)).toBe(true);
    expect(hasRootMotion(makeInPlace(moving))).toBe(false);
  });
});
