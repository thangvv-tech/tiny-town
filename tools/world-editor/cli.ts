import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { AssetRegistry } from '@scene-kit/asset-core';
import { WorldDesignSession } from '@scene-kit/world-engine';

const root = resolve(import.meta.dirname, '../..');
const readJson = (path: string): unknown => JSON.parse(readFileSync(path, 'utf8'));
const out = (value: unknown) => process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
const fail = (message: string, detail?: unknown): never => {
  out({ ok: false, error: message, detail });
  process.exitCode = 1;
  throw new Error(message);
};
const registry = () => new AssetRegistry(readJson(resolve(root, 'assets/manifests/registry.json')));
const props = (readJson(resolve(root, 'configs/worlds/ktt-404.json')) as { props: Parameters<WorldDesignSession['validateForRuntime']>[1] }).props;
const args = process.argv.slice(2);
const [command, ...rest] = args;
const value = (flag: string) => { const index = rest.indexOf(flag); return index >= 0 ? rest[index + 1] : undefined; };
const required = (flag: string) => value(flag) ?? fail(`Missing ${flag}`);
const load = (path: string) => WorldDesignSession.fromJSON(readJson(resolve(path)));
const save = (path: string, session: WorldDesignSession) => { mkdirSync(dirname(resolve(path)), { recursive: true }); writeFileSync(resolve(path), session.exportJSON()); };

try {
  switch (command) {
    case 'assets': {
      const text = value('--search'); const category = value('--category'); const tags = value('--tags')?.split(',').filter(Boolean);
      const assets = registry().query({ text, category: category as never, tags }).map((asset) => ({ id: asset.id, name: asset.name, category: asset.category, tags: asset.tags, dimensions: asset.dimensions, thumbnail: asset.thumbnail, interactionPoints: asset.interactionPoints }));
      out({ ok: true, assets }); break;
    }
    case 'describe': {
      const session = load(required('--prefab')); out({ ok: true, scene: session.describeForAI(registry()) }); break;
    }
    case 'validate': {
      const session = load(required('--prefab')); const validation = session.validateForRuntime(registry(), props); out({ ok: validation.valid, validation }); if (!validation.valid) process.exitCode = 1; break;
    }
    case 'apply': case 'batch': {
      const session = load(required('--prefab')); const input = readJson(required('--commands'));
      const result = command === 'batch' ? session.executeBatch(Array.isArray(input) ? input : fail('Batch commands must be an array'), registry(), props) : session.execute(input, registry(), props);
      const output = value('--out');
      if (result.ok && output) {
        const validation = session.validateForRuntime(registry(), props);
        if (!validation.valid) { out({ ok: false, error: 'Prefab failed strict validation — not written to disk', validation }); process.exitCode = 1; break; }
        save(output, session);
      }
      out({ ...result, prefab: result.ok ? JSON.parse(session.exportJSON()) : undefined, output }); if (!result.ok) process.exitCode = 1; break;
    }
    case 'save': {
      const session = load(required('--prefab')); const validation = session.validateForRuntime(registry(), props); if (!validation.valid) fail('Prefab validation failed', validation);
      const output = required('--out'); save(output, session); out({ ok: true, output, validation }); break;
    }
    case 'render': {
      const session = load(required('--prefab')); const validation = session.validateForRuntime(registry(), props);
      if (!validation.valid) { out({ ok: false, validation }); process.exitCode = 1; break; }
      const outputPath = required('--out');
      if (!outputPath.endsWith('.png')) fail('--out must be a .png path');
      const mode = value('--mode') ?? 'day';
      if (mode !== 'day' && mode !== 'night') fail('--mode must be day or night');
      const { chromium } = await import('@playwright/test');
      const browser = await chromium.launch();
      try {
        const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
        await page.addInitScript((prefab) => localStorage.setItem('room404:editor-prefabs', JSON.stringify({ 'cli-preview': prefab })), session.template);
        await page.goto('http://localhost:5174/');
        await page.getByRole('button', { name: 'World Editor' }).click();
        await page.getByLabel('Select Prefab').selectOption('cli-preview');
        await page.getByRole('button', { name: mode === 'night' ? '3D Night' : '3D Day' }).click();
        const viewport = page.getByTestId('shared-world-renderer');
        await viewport.locator('canvas').waitFor();
        await page.waitForFunction(() => document.querySelector('[data-testid="shared-world-renderer"]')?.getAttribute('data-render-ready') === 'true');
        mkdirSync(dirname(resolve(outputPath)), { recursive: true });
        await viewport.screenshot({ path: resolve(outputPath) });
      } finally {
        await browser.close();
      }
      out({ ok: true, output: outputPath, mode, validation }); break;
    }
    case 'publish': {
      // Fetch a saved prefab from the server and merge it into a world config's templates block.
      // Usage: publish --prefab <id> --template-name <key> --world <path> --out <path>
      const prefabId = required('--prefab');
      const templateName = required('--template-name');
      const worldPath = resolve(required('--world'));
      const outputPath = resolve(required('--out'));
      const serverUrl = value('--server') ?? 'http://localhost:3000';
      const res = await fetch(`${serverUrl}/api/prefabs/${encodeURIComponent(prefabId)}`);
      if (!res.ok) fail(`Server returned ${res.status} for prefab "${prefabId}"`);
      const { prefab } = await res.json() as { prefab: unknown };
      const session = WorldDesignSession.fromJSON(prefab);
      const validation = session.validateForRuntime(registry(), props);
      if (!validation.valid) { out({ ok: false, error: 'Prefab failed strict validation — not published', validation }); process.exitCode = 1; break; }
      const worldConfig = readJson(worldPath) as { templates?: Record<string, unknown> };
      worldConfig.templates = { ...worldConfig.templates, [templateName]: JSON.parse(session.exportJSON()) };
      writeFileSync(outputPath, JSON.stringify(worldConfig, null, 2));
      out({ ok: true, templateName, prefabId, output: outputPath });
      break;
    }
    default: fail(`Unknown command "${command ?? ''}". Use: assets, describe, validate, apply, batch, save, render, publish`);
  }
} catch (error) {
  if (process.exitCode !== 1) fail(error instanceof Error ? error.message : String(error));
}
