import { describe, expect, it } from 'vitest';
import { AssetRegistry, createRng, LiveEvent, Registry } from '@scene-kit/asset-core';
import { readJson, registry } from './helpers.ts';

describe('rng', () => {
  it('is deterministic per seed and resumable from state', () => {
    const a = createRng('x');
    const b = createRng('x');
    const seqA = [a.next(), a.next(), a.next()];
    expect([b.next(), b.next(), b.next()]).toEqual(seqA);
    const c = createRng(a.state());
    const d = createRng(a.state());
    expect(c.next()).toBe(d.next());
    expect(createRng('y').next()).not.toBe(createRng('x').next());
  });
});

describe('registry', () => {
  it('validates the generated registry and supports lookup/filters', () => {
    const reg = registry();
    expect(reg.assets.length).toBeGreaterThan(400);
    expect(reg.get('furniture.kenney-furniture.bed-single').category).toBe('furniture');
    expect(reg.query({ category: 'characters' }).length).toBe(20);
    expect(reg.query({ tags: ['accessory'] }).every((a) => a.tags.includes('accessory'))).toBe(true);
    expect(reg.query({ text: 'sofa' }).length).toBeGreaterThan(0);
    expect(() => reg.get('nope.nope.nope')).toThrow();
  });

  it('never marks authored metadata as measured', () => {
    for (const a of registry().assets) {
      if (a.interactionPoints.length) expect(a.provenance.interactionPoints).toBe('authored');
      if (a.dimensions) expect(a.provenance.dimensions).toBe('measured');
    }
  });

  it('rejects duplicate ids and malformed entries', () => {
    const data = readJson('assets/manifests/registry.json');
    expect(() => new AssetRegistry({ ...data, assets: [data.assets[0], data.assets[0]] })).toThrow(/Duplicate/);
    expect(Registry.safeParse({ ...data, assets: [{ id: 'BAD ID' }] }).success).toBe(false);
  });

  it('every processed asset has license info and a commercial-safe license', () => {
    for (const a of registry().assets) {
      expect(a.license.source).toMatch(/^https:\/\//);
      expect(a.license.type).toBe('CC0-1.0');
    }
  });
});

describe('LiveEvent schema', () => {
  it('accepts the generic shape and rejects junk', () => {
    expect(LiveEvent.safeParse({ id: '1', source: 's', type: 'like', userId: 'u', username: 'n', timestamp: 1, payload: {} }).success).toBe(true);
    expect(LiveEvent.safeParse({ id: 1 }).success).toBe(false);
  });
});
