import { existsSync, mkdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from '@playwright/test';
import sharp from 'sharp';
import { createServer } from 'vite';
import { loadImports } from './importer.ts';
import { loadOptimized } from './optimize.ts';
import { P, log } from './util.ts';

export const thumbPath = (id: string) => `thumbnails/${id}.webp`;

/** Renders real thumbnails from processed assets in headless Chromium (WebGL), saves 256px WebP. */
export async function thumbnails(opts: { force?: boolean } = {}) {
  const jobs: { id: string; url: string; kind: string; src: string }[] = [];
  for (const r of Object.values(loadOptimized())) jobs.push({ id: r.id, url: r.output, kind: 'model', src: join(P.assets, r.output) });
  for (const r of Object.values(loadImports())) {
    if (r.kind === 'hdri') jobs.push({ id: r.id, url: r.staged[0]!, kind: 'hdri', src: join(P.assets, r.staged[0]!) });
  }
  const todo = jobs.filter((j) => {
    const out = join(P.assets, thumbPath(j.id));
    return opts.force || !existsSync(out) || statSync(out).mtimeMs < statSync(j.src).mtimeMs;
  });
  // Texture sets: downscale the diffuse map directly (no rendering needed).
  for (const r of Object.values(loadImports())) {
    if (r.kind !== 'texture-set') continue;
    const out = join(P.assets, thumbPath(r.id));
    const diff = r.staged.find((s) => s.includes('_diff_'));
    if (diff && (opts.force || !existsSync(out))) {
      mkdirSync(join(out, '..'), { recursive: true });
      await sharp(join(P.assets, diff)).resize(256, 256).webp({ quality: 80 }).toFile(out);
    }
  }
  if (!todo.length) return log('thumbnails: up to date');

  const server = await createServer({
    root: join(P.root, 'apps/asset-studio'),
    configFile: join(P.root, 'apps/asset-studio/vite.config.ts'),
    server: { port: 0 },
    logLevel: 'warn',
  });
  await server.listen();
  const base = server.resolvedUrls?.local[0];
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  let ok = 0;
  try {
    const page = await browser.newPage({ viewport: { width: 256, height: 256 } });
    page.on('pageerror', (e) => log('page error:', e.message));
    await page.goto(`${base}thumbnail.html`);
    await page.waitForFunction(() => window.thumbReady === true, null, { timeout: 60000 });
    for (const j of todo) {
      try {
        const dataUrl = await page.evaluate(([u, k]) => window.renderThumb(`/scene-assets/${u}`, k!), [j.url, j.kind] as const);
        const out = join(P.assets, thumbPath(j.id));
        mkdirSync(join(out, '..'), { recursive: true });
        await sharp(Buffer.from(dataUrl.split(',')[1]!, 'base64'))
          .webp({ quality: 82 })
          .toFile(out);
        ok++;
      } catch (e) {
        log(`thumbnail FAILED ${j.id}: ${(e as Error).message}`);
      }
    }
  } finally {
    await browser.close();
    await server.close();
  }
  log(`thumbnails: ${ok}/${todo.length} rendered`);
}
