// Render stats for the redesigned building (draw calls / triangles / uncapped FPS per quality preset) -> artifacts/architectural-redesign/after/perf.json.
// Usage: node scripts/arch-perf.ts   (game dev server on :5173, hardware GL)
import { writeFileSync } from 'node:fs';
import { chromium } from '@playwright/test';
const browser = await chromium.launch({
  args: ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=gl-egl', '--disable-gpu-vsync', '--disable-frame-rate-limit'],
});
const probe = () => {
  const s = { calls: 0, tris: 0, frames: 0 };
  (window as unknown as { __gl: typeof s }).__gl = s;
  const P = WebGL2RenderingContext.prototype as unknown as Record<string, (...a: number[]) => void>;
  const wrap = (name: string, count: (a: number[]) => number) => {
    const o = P[name]!;
    P[name] = function (this: unknown, ...a: number[]) {
      s.calls++;
      s.tris += count(a) / 3;
      return o.apply(this, a);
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
const out: Record<string, unknown> = {};
for (const [name, q] of [
  ['cutaway-night-high', 'high'],
  ['cutaway-night-medium', 'medium'],
  ['cutaway-night-low', 'low'],
  ['exterior-night-high', 'high'],
] as const) {
  const page = await browser.newPage({ viewport: { width: 1080, height: 1920 } });
  await page.addInitScript(probe);
  const v = name.startsWith('exterior') ? '&view=exterior' : '';
  await page.goto(`http://localhost:5173/?live=off&seed=review&mode=obs&camera=building&start=20&hour=20.5&quality=${q}${v}`);
  await page.waitForTimeout(9000);
  const a = await page.evaluate(() => ({ ...(window as unknown as { __gl: { calls: number; tris: number; frames: number } }).__gl, t: performance.now() }));
  await page.waitForTimeout(3000);
  const b = await page.evaluate(() => ({ ...(window as unknown as { __gl: { calls: number; tris: number; frames: number } }).__gl, t: performance.now() }));
  const f = Math.max(1, b.frames - a.frames);
  out[name] = { fps: +((f * 1000) / (b.t - a.t)).toFixed(1), drawCalls: Math.round((b.calls - a.calls) / f), triangles: Math.round((b.tris - a.tris) / f) };
  console.log(name, JSON.stringify(out[name]));
  await page.close();
}
writeFileSync('artifacts/architectural-redesign/after/perf.json', JSON.stringify(out, null, 2) + '\n');
await browser.close();
