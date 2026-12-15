// Captures the fixed visual-review shot list + render stats into artifacts/visual-review/<label>/.
// Same seeds, hours, cameras and resolutions every run, so before/after are comparable.
// Usage: node scripts/visual-review.ts <label> [--gpu]   (needs game :5173 and studio :5174 running)
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from '@playwright/test';

const [label = 'after', flag] = process.argv.slice(2);
const out = `artifacts/visual-review/${label}`;
mkdirSync(out, { recursive: true });

const G = 'http://localhost:5173/?live=off&seed=review';
const shots: { name: string; url: string; w: number; h: number; wait?: number }[] = [
  { name: 'live-day-1080x1920', url: `${G}&mode=obs&camera=building&start=10&hour=10`, w: 1080, h: 1920 },
  { name: 'live-night-1080x1920', url: `${G}&mode=obs&camera=building&start=20&hour=20.5`, w: 1080, h: 1920 },
  { name: 'live-rain-night-1080x1920', url: `${G}&mode=obs&camera=building&start=20&hour=20.5&weather=rain`, w: 1080, h: 1920 },
  { name: 'room-closeup-day', url: `${G}&mode=obs&camera=room&room=apt-201&start=10&hour=10`, w: 1080, h: 1920 },
  { name: 'room-closeup-night', url: `${G}&mode=obs&camera=room&room=apt-301&start=20&hour=20.5`, w: 1080, h: 1920 },
  { name: 'resident-closeup', url: `${G}&mode=obs&camera=follow&follow=lan&start=10&hour=10`, w: 1080, h: 1920 },
  { name: 'live-auto-obs', url: `${G}&mode=obs&start=18&hour=18.5`, w: 1080, h: 1920 },
  { name: 'operator-1600x900', url: `${G}&camera=building&start=17&hour=17`, w: 1600, h: 900 },
  // Graphics presets on the heaviest LIVE shot (perf comparison only).
  ...(['low', 'medium', 'high'] as const).map((q) => ({
    name: `perf-quality-${q}`,
    url: `${G}&mode=obs&camera=building&start=20&hour=20.5&quality=${q}`,
    w: 1080,
    h: 1920,
  })),
  { name: 'asset-studio-catalog', url: 'http://localhost:5174/', w: 1600, h: 900 },
  { name: 'asset-studio-detail', url: 'http://localhost:5174/?asset=furniture.kenney-furniture.bed-double', w: 1600, h: 900 },
  { name: 'asset-studio-characters', url: 'http://localhost:5174/?tab=characters', w: 1600, h: 900 },
];

// --gpu: hardware GL with vsync/frame cap off, so FPS reflects real cost (not the 60 Hz cap).
const args =
  flag === '--gpu'
    ? ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=gl-egl', '--disable-gpu-vsync', '--disable-frame-rate-limit']
    : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];
const browser = await chromium.launch({ args });
const stats: Record<string, unknown> = {};

// Counts GL draw calls / triangles per frame without touching app code (works for any build).
const probe = () => {
  const s = { calls: 0, tris: 0, frames: 0 };
  (window as unknown as { __gl: typeof s }).__gl = s;
  const P = WebGL2RenderingContext.prototype as unknown as Record<string, (...a: number[]) => void>;
  const wrap = (name: string, count: (a: number[]) => number) => {
    const orig = P[name]!;
    P[name] = function (this: unknown, ...a: number[]) {
      s.calls++;
      s.tris += count(a) / 3;
      return orig.apply(this, a);
    };
  };
  wrap('drawElements', (a) => a[1]!);
  wrap('drawArrays', (a) => a[2]!);
  wrap('drawElementsInstanced', (a) => a[1]! * a[4]!);
  wrap('drawArraysInstanced', (a) => a[2]! * a[3]!);
  const tick = () => {
    s.frames++;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
};

for (const s of shots) {
  const page = await browser.newPage({ viewport: { width: s.w, height: s.h } });
  await page.addInitScript(probe);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && !m.text().includes('502') && errors.push(m.text()));
  await page.goto(s.url);
  await page.waitForTimeout(s.wait ?? 9000);
  const a = await page.evaluate(() => ({ ...(window as unknown as { __gl: { calls: number; tris: number; frames: number } }).__gl, t: performance.now() }));
  await page.waitForTimeout(3000);
  const b = await page.evaluate(() => ({ ...(window as unknown as { __gl: { calls: number; tris: number; frames: number } }).__gl, t: performance.now() }));
  const frames = Math.max(1, b.frames - a.frames);
  stats[s.name] = {
    fps: +((frames * 1000) / (b.t - a.t)).toFixed(1),
    drawCallsPerFrame: Math.round((b.calls - a.calls) / frames),
    trianglesPerFrame: Math.round((b.tris - a.tris) / frames),
    errors,
  };
  await page.screenshot({ path: `${out}/${s.name}.png` });
  console.log(s.name, JSON.stringify(stats[s.name]));
  await page.close();
}
const renderer = await (
  await browser.newPage()
).evaluate(() => {
  const gl = document.createElement('canvas').getContext('webgl2')!;
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'unknown';
});
writeFileSync(
  `${out}/stats.json`,
  JSON.stringify({ renderer, note: 'swiftshader = CPU rasterizer; FPS only comparable within the same renderer', shots: stats }, null, 2) + '\n',
);
console.log('renderer:', renderer);
await browser.close();
