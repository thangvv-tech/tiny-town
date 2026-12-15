// Usage: [GPU=1] node scripts/screenshot.ts <url> <out.png> [width] [height] [waitMs]   (GPU=1: hardware GL via ANGLE/EGL)
import { chromium } from '@playwright/test';
const [url, out, w = '540', h = '960', wait = '6000'] = process.argv.slice(2);
const args = process.env.GPU
  ? ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=gl-egl']
  : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];
const browser = await chromium.launch({ args });
const page = await browser.newPage({ viewport: { width: Number(w), height: Number(h) } });
const errors: string[] = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
await page.goto(url!);
await page.waitForTimeout(Number(wait));
await page.screenshot({ path: out! });
console.log(errors.length ? 'ERRORS:\n' + errors.slice(0, 10).join('\n') : 'no errors');
await browser.close();
