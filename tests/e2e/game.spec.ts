import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
const gameConfig = JSON.parse(readFileSync(new URL('../../configs/game.json', import.meta.url), 'utf8')) as { brand: { name: string } };
const worldConfig = JSON.parse(readFileSync(new URL('../../configs/worlds/ktt-404.json', import.meta.url), 'utf8')) as {
  id: string;
  floors: { units?: { id: string; label?: string }[] }[];
};

type W = { sceneWorld: { sim: { agents: { id: string; state: string; role: string }[]; tick: number }; layout: { pieces: unknown[] } } };

test('configured world renders, residents simulate, OBS mode hides editor UI', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('http://localhost:5173/?live=off');
  await page.waitForFunction(() => (window as unknown as W).sceneWorld?.sim.tick > 20, null, { timeout: 60_000 });
  const info = await page.evaluate(() => {
    const w = (window as unknown as W).sceneWorld;
    return { agents: w.sim.agents.length, guards: w.sim.agents.filter((a) => a.role === 'guard').length, pieces: w.layout.pieces.length };
  });
  expect(info.agents).toBeGreaterThanOrEqual(6);
  expect(info.guards).toBe(1);
  expect(info.pieces).toBeGreaterThan(100);
  await expect(page.getByTestId('panel')).toBeVisible();
  // Operator Studio: hierarchy selection drives camera + inspector.
  await page
    .getByRole('navigation', { name: 'Thế giới' })
    .getByRole('button', { name: worldConfig.floors.flatMap((floor) => floor.units ?? []).find((unit) => unit.id === 'apt-404')!.label! })
    .click();
  await expect(page.getByTestId('panel')).toContainText(worldConfig.floors.flatMap((floor) => floor.units ?? []).find((unit) => unit.id === 'apt-404')!.label!);
  await page.getByRole('button', { name: 'Toàn nhà' }).click();
  await page.waitForTimeout(4000);
  // Canvas actually draws something (not a blank frame).
  const nonBlank = await page.evaluate(() => {
    const c = document.querySelector('canvas')!;
    const g = document.createElement('canvas');
    g.width = 64;
    g.height = 64;
    const ctx = g.getContext('2d')!;
    ctx.drawImage(c, 0, 0, 64, 64);
    const d = ctx.getImageData(0, 0, 64, 64).data;
    const colors = new Set<number>();
    for (let i = 0; i < d.length; i += 4) colors.add((d[i]! << 16) | (d[i + 1]! << 8) | d[i + 2]!);
    return colors.size;
  });
  expect(nonBlank).toBeGreaterThan(50);
  expect(errors).toEqual([]);

  await page.goto('http://localhost:5173/?mode=obs&live=off');
  await page.waitForFunction(() => (window as unknown as W).sceneWorld?.sim.tick > 5);
  await expect(page.getByTestId('panel')).toHaveCount(0);
  const box = await page.getByTestId('stage').boundingBox();
  expect(Math.abs(box!.width / box!.height - 9 / 16)).toBeLessThan(0.01);
  // LIVE HUD: brand + real sim clock; no editor controls.
  await expect(page.getByTestId('live-hud')).toContainText(gameConfig.brand.name);
  await expect(page.getByTestId('live-clock')).toHaveText(/^\d\d:\d\d$/);
  await expect(page.locator('button')).toHaveCount(0);
});

test('another world config renders with its own residents', async ({ page }) => {
  await page.goto('http://localhost:5173/?world=room404-demo&live=off&quality=low');
  await page.waitForFunction(() => (window as unknown as W).sceneWorld?.sim.tick > 5, null, { timeout: 60_000 });
  const world = await page.evaluate(() => {
    const w = (window as unknown as W).sceneWorld;
    return { id: (w as typeof w & { layout: { config: { id: string } } }).layout.config.id, agents: w.sim.agents.length };
  });
  expect(world.id).toBe('room404-demo');
  expect(world.agents).toBeGreaterThan(0);
});

test('asset studio: search, preview, character generator round-trip, report', async ({ page }) => {
  await page.goto('http://localhost:5174/');
  await page.getByTestId('search').fill('sofa');
  const cards = page.getByTestId('grid').locator('button.card');
  await expect(cards.first()).toBeVisible();
  const n = await cards.count();
  expect(n).toBeGreaterThan(2);
  expect(n).toBeLessThan(30);
  await cards.first().click();
  await expect(page.getByTestId('detail')).toContainText('CC0-1.0');
  await expect(page.getByTestId('detail').locator('canvas')).toBeVisible();

  await page.getByRole('button', { name: 'Character generator' }).click();
  await page.getByTestId('seed').fill('e2e-seed');
  await expect(page.getByTestId('roundtrip')).toHaveText('ok');
  const a1 = await page.getByTestId('appearance').textContent();
  await page.getByTestId('seed').fill('e2e-seed2');
  await page.getByTestId('seed').fill('e2e-seed');
  expect(await page.getByTestId('appearance').textContent()).toBe(a1);

  await page.getByRole('button', { name: 'Missing & report' }).click();
  await expect(page.getByTestId('report')).toContainText('quaternius');
});

test('game saves its simulation snapshot to the server (SQLite)', async ({ page, request }) => {
  await page.goto('http://localhost:5173/?live=off');
  await page.waitForFunction(() => (window as unknown as W).sceneWorld?.sim.tick > 30, null, { timeout: 60_000 });
  await page.getByRole('button', { name: 'Lưu', exact: true }).click();
  await expect(page.locator('.feed')).toContainText('snapshot saved');
  const res = await request.get(`http://127.0.0.1:4040/api/snapshots/latest?worldId=${worldConfig.id}`);
  const body = await res.json();
  expect(body.snapshot.agents.length).toBeGreaterThanOrEqual(6);
  expect(body.tick).toBeGreaterThan(0);
});
