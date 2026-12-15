import { existsSync, statSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SourceManifest, DownloadState } from '@scene-kit/asset-core';
import { readJson, registry, root } from './helpers.ts';

describe('asset pipeline outputs', () => {
  it('source manifest is valid and every enabled source is downloaded with checksums', () => {
    const sources = SourceManifest.parse(readJson('assets/manifests/sources.json')).sources;
    const state = DownloadState.parse(readJson('assets/manifests/downloads.json'));
    for (const s of sources.filter((x) => x.enabled)) {
      const rec = state.records[s.id]!;
      expect(rec.status, s.id).toBe('downloaded');
      expect(rec.licenseVerified, s.id).toBe(true);
      for (const f of rec.files) expect(f.sha256).toMatch(/^[0-9a-f]{64}$/);
    }
    for (const s of sources.filter((x) => x.acquisition.method === 'manual')) expect(state.records[s.id]!.status).toMatch(/manual-required|downloaded/);
  });

  it('every registered model exists, validated with 0 errors, and has a thumbnail', () => {
    for (const a of registry().assets) {
      if (a.model) {
        expect(existsSync(root + 'assets/' + a.model), a.id).toBe(true);
        expect(statSync(root + 'assets/' + a.model).size).toBe(a.stats!.bytes);
        expect(a.validation?.errors, a.id).toBe(0);
      }
      expect(a.thumbnail, a.id).not.toBeNull();
    }
  });

  it('characters keep skeletons and animation clips through processing', () => {
    const chars = registry().query({ category: 'characters' });
    expect(chars.length).toBe(20);
    for (const c of chars) {
      expect(c.skeleton?.rigFamily).toBe('kenney-mini-7');
      expect(c.animations.length).toBe(32);
    }
  });

  it('processed sizes are not larger than sources overall', () => {
    const all = registry().assets.filter((a) => a.stats);
    const before = all.reduce((n, a) => n + a.stats!.originalBytes, 0);
    const after = all.reduce((n, a) => n + a.stats!.bytes, 0);
    expect(after).toBeLessThan(before);
  });
});
