import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
const gameConfig = JSON.parse(readFileSync(new URL('../../configs/game.json', import.meta.url), 'utf8')) as { brand: { name: string }; residents: Record<string, string> };
const kttResidents = JSON.parse(readFileSync(new URL(`../../configs/characters/${gameConfig.residents['ktt-404']}.json`, import.meta.url), 'utf8')) as { residents: { role: string }[] };
const expectedGuards = kttResidents.residents.filter((resident) => resident.role === 'guard').length;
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
  expect(info.guards).toBe(expectedGuards);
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

test('world editor compiles session prefab and loads asset thumbnails', async ({ page }) => {
  await page.goto('http://localhost:5174/');
  await page.getByRole('button', { name: 'Prefab Editor' }).click();
  const thumbs = page.locator('img').filter({ has: page.locator('xpath=..') });
  await expect(page.locator('img').first()).toBeVisible();
  const dimensions = await page.locator('img').evaluateAll((images) => images.slice(0, 5).map((image) => { const img = image as HTMLImageElement; return { complete: img.complete, width: img.naturalWidth, height: img.naturalHeight }; }));
  expect(dimensions.some(({ complete, width, height }) => complete && width > 0 && height > 0)).toBe(true);
  await page.getByRole('button', { name: '3D Day' }).click();
  await expect(page.getByTestId('shared-world-renderer')).toBeVisible();
  await expect(page.getByTestId('shared-world-renderer').locator('canvas')).toBeVisible();
  await page.waitForTimeout(750);
  const before = await page.getByTestId('shared-world-renderer').locator('canvas').screenshot();
  await page.getByRole('button', { name: '2D Plan' }).click();
  await page.locator('text=bed-single').first().click();
  const xInput = page.getByLabel('X (m):');
  await xInput.fill('1');
  await page.getByRole('button', { name: '3D Day' }).click();
  await page.waitForTimeout(1000);
  const after = await page.getByTestId('shared-world-renderer').locator('canvas').screenshot();
  expect(after.equals(before)).toBe(false);
  await page.getByRole('button', { name: 'Undo' }).click();
  await page.getByRole('button', { name: '2D Plan' }).click();
  await expect(page.getByLabel('X (m):')).toHaveValue('0.75');
});

test('configured world editor draws compiled plan and reports overlap', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('http://localhost:5174/');
  await page.getByRole('button', { name: 'World Editor' }).click();
  await expect(page.getByLabel('Floor', { exact: true })).toBeVisible();
  const plan = page.getByTestId('configured-world-plan');
  const wallCount = await plan.getByTestId('plan-wall').count();
  expect(wallCount).toBeGreaterThan(0);
  await expect(plan.getByText(`${wallCount} compiled walls`)).toBeVisible();
  await expect(page.getByTestId('configured-world-preview').locator('canvas')).toBeVisible();
  await page.waitForTimeout(1000);
  await page.screenshot({ path: 'docs/screenshots/editor-plan.png' });
  const rooms = plan.locator('[data-testid^="plan-room-"]');
  const source = rooms.nth(1);
  const target = rooms.nth(2);
  const sourceBox = await source.boundingBox();
  const targetBox = await target.boundingBox();
  await page.mouse.move(sourceBox!.x + sourceBox!.width / 2, sourceBox!.y + sourceBox!.height / 2);
  await page.mouse.down();
  await page.mouse.move(targetBox!.x + targetBox!.width / 2, targetBox!.y + targetBox!.height / 2);
  await page.mouse.up();
  await expect(page.getByTestId('world-diagnostics')).toContainText('overlap');
  await page.waitForTimeout(1000);
  await page.screenshot({ path: 'docs/screenshots/editor-overlap.png' });
});

test('world editor previews every built-in prefab in 3D', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('http://localhost:5174/');
  await page.getByRole('button', { name: 'Prefab Editor' }).click();
  const selector = page.getByLabel('Select Prefab');
  const names = await selector.locator('option').evaluateAll((options) => options.map((option) => (option as HTMLOptionElement).value));
  await page.getByRole('button', { name: '3D Day' }).click();
  for (const name of names.filter((name) => !name.startsWith('custom-'))) {
    await selector.selectOption(name);
    await expect(page.getByTestId('shared-world-renderer'), name).toHaveAttribute('data-render-ready', 'true', { timeout: 30000 });
    await expect(page.getByTestId('shared-world-renderer').locator('canvas'), name).toBeVisible();
    await expect(page.getByText('Draft preview only — runtime validation failed'), name).toHaveCount(0);
    await expect(page.getByText('✓ No issues'), name).toBeVisible();
  }
  await selector.selectOption('penthouse');
  await expect(page.getByText('Draft preview only — runtime validation failed')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('world editor moves furniture in room-local coordinates', async ({ page }) => {
  await page.goto('http://localhost:5174/');
  await page.getByRole('button', { name: 'Prefab Editor' }).click();
  await page.locator('text=bed-single').first().click();
  await expect(page.getByLabel('X (m):', { exact: true })).toHaveValue('0.75');
  const object = page.locator('svg title').filter({ hasText: 'bed-single' }).locator('..');
  await object.locator('rect').first().evaluate((el) => { el.parentElement!.parentElement!.appendChild(el.parentElement!); });
  const rect = object.locator('rect').first();
  const box = (await rect.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + box.height * 0.3);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 18, box.y + box.height / 2 + box.height * 0.3, { steps: 4 });
  await page.mouse.up();
  await expect(page.getByLabel('X (m):', { exact: true })).toHaveValue('1');
});

test('world editor retains unsaved prefab edits when switching', async ({ page }) => {
  await page.goto('http://localhost:5174/');
  await page.getByRole('button', { name: 'Prefab Editor' }).click();
  await page.getByRole('button', { name: '+ New Prefab' }).click();
  const selector = page.getByLabel('Select Prefab');
  const name = await selector.inputValue();
  await page.getByLabel('w (m):').fill('5');
  await selector.selectOption('golden-one-bedroom-v1');
  await selector.selectOption(name);
  await expect(page.getByLabel('w (m):')).toHaveValue('5');
});

test('editor reloads server prefab in a fresh browser context', async ({ browser }) => {
  const first = await browser.newContext();
  const page = await first.newPage();
  await page.goto('http://localhost:5174/');
  await page.getByRole('button', { name: 'Prefab Editor' }).click();
  await page.getByRole('button', { name: '+ New Prefab' }).click();
  const name = await page.getByLabel('Select Prefab').inputValue();
  await page.getByRole('button', { name: 'Save Prefab' }).click();
  await expect(page.getByText(`Saved "${name}"`, { exact: false })).toBeVisible();
  const second = await browser.newContext();
  const other = await second.newPage();
  await other.goto('http://localhost:5174/');
  await other.getByRole('button', { name: 'Prefab Editor' }).click();
  await expect(other.getByLabel('Select Prefab').locator('option', { hasText: name })).toHaveCount(1);
  await other.getByLabel('Select Prefab').selectOption(name);
  await expect(other.getByLabel('w (m):')).toHaveValue('6.4');
  await first.close();
  await second.close();
});

test('saved prefab loads into a separate game with a navigating resident', async ({ page }) => {
  await page.goto('http://localhost:5174/');
  await page.getByRole('button', { name: 'Prefab Editor' }).click();
  await page.getByRole('button', { name: 'Save Prefab' }).click();
  await expect(page.getByText('Saved "golden-one-bedroom-v1"', { exact: false })).toBeVisible();
  await page.goto('http://localhost:5173/?prefab=golden-one-bedroom-v1&live=off');
  await page.waitForFunction(() => (window as any).sceneWorld?.sim.tick > 5, null, { timeout: 60000 });
  const result = await page.evaluate(() => {
    const w = (window as any).sceneWorld;
    const slot = w.layout.slots.find((s: any) => s.roomId.includes('bedroom'));
    return { id: w.layout.config.id, agents: w.sim.agents.map((a: any) => a.id), slot: slot?.id, node: slot?.nodeId, command: slot && w.sim.command({ type: 'goto', agent: 'preview-resident', target: slot.id }) };
  });
  expect(result.id).toBe('prefab-golden-one-bedroom-v1');
  expect(result.agents).toContain('preview-resident');
  expect(result.slot).toBeTruthy();
  expect(result.command).toEqual({ ok: true });
  await page.waitForFunction(({ slot, node }) => { const a = (window as any).sceneWorld.sim.agents.find((agent: any) => agent.id === 'preview-resident'); return a?.slot === slot && a.node === node && a.state !== 'WALKING'; }, { slot: result.slot, node: result.node }, { timeout: 60000 });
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
