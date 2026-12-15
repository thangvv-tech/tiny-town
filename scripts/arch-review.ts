// Architectural review shots (fixed seed/hours/resolution) -> artifacts/architectural-redesign/<label>/.
// Usage: node scripts/arch-review.ts <before|after>   (game dev server on :5173, hardware GL)
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from '@playwright/test';

const label = process.argv[2] ?? 'after';
const out = `artifacts/architectural-redesign/${label}`;
mkdirSync(out, { recursive: true });
const G = 'http://localhost:5173/?live=off&seed=review';
// Room ids differ between the legacy and the redesigned building; camera modes/hours/resolution are identical.
const ids =
  label === 'before'
    ? {
        apartment: 'camera=room&room=apt-202',
        corridor: 'camera=room&room=stairs-2',
        ground: 'camera=floor&floor=floor-1',
        roof: 'camera=floor&floor=roof',
        follow: 'follow=hung',
      }
    : {
        apartment: 'camera=apartment&apartment=201',
        corridor: 'camera=room&room=hall-3',
        ground: 'camera=floor&floor=floor-1',
        roof: 'camera=floor&floor=roof',
        follow: 'follow=hung',
      };
const shots = [
  ['01-exterior-day', `${G}&mode=obs&camera=building&view=exterior&start=10&hour=10`],
  ['02-exterior-night', `${G}&mode=obs&camera=building&view=exterior&start=20&hour=20.5`],
  ['03-cutaway-day', `${G}&mode=obs&camera=building&start=10&hour=10`],
  ['04-cutaway-night', `${G}&mode=obs&camera=building&start=20&hour=20.5`],
  ['05-apartment', `${G}&mode=obs&${ids.apartment}&start=18&hour=18`],
  ['06-corridor-stairwell', `${G}&mode=obs&${ids.corridor}&start=8&hour=8.5`],
  ['07-ground-shops', `${G}&mode=obs&${ids.ground}&start=11&hour=11`],
  ['08-rooftop', `${G}&mode=obs&${ids.roof}&start=16&hour=16`],
  ['09-resident-interacting', `${G}&mode=obs&camera=follow&${ids.follow}&start=7&hour=7`],
  ['10-live-1080x1920', `${G}&mode=obs&start=19&hour=19`],
  ['11-nav-debug', `${G}&camera=building&nav&start=10&hour=10`],
] as const;
const browser = await chromium.launch({ args: ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=gl-egl'] });
const log: Record<string, string[]> = {};
for (const [name, url] of shots) {
  const wide = name === '11-nav-debug';
  const page = await browser.newPage({ viewport: wide ? { width: 1600, height: 900 } : { width: 1080, height: 1920 } });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && !m.text().includes('502') && errors.push(m.text()));
  await page.goto(url);
  await page.waitForTimeout(name.startsWith('09') ? 14000 : 8000);
  await page.screenshot({ path: `${out}/${name}.png` });
  log[name] = errors;
  console.log(name, errors.length ? errors.slice(0, 3) : 'ok');
  await page.close();
}
writeFileSync(`${out}/errors.json`, JSON.stringify(log, null, 2) + '\n');
await browser.close();
