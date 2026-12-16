import { expect, test } from '@playwright/test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AssetRegistry } from '@scene-kit/asset-core';
import { buildWorld, WorldConfig } from '@scene-kit/world-engine';

test('authors a procedural world through editor UI and exports a compilable config', async ({ page }) => {
  await page.goto('http://localhost:5174/');
  await page.getByRole('button', { name: 'World Editor' }).click();
  await page.getByTestId('new-world-id').fill('e2e-authored');
  await page.getByTestId('new-world-name').fill('E2E authored world');
  await page.getByTestId('new-world').click();

  await page.getByTestId('building-rotation-site').fill('30');
  await page.getByTestId('building-rotation-site').press('Tab');
  await page.getByTestId('floor-elevation').fill('0');
  await page.getByTestId('floor-elevation').press('Tab');
  await page.getByTestId('floor-height').fill('0.6');
  await page.getByTestId('floor-height').press('Tab');
  await page.getByTestId('add-floor').click();
  await page.getByTestId('select-floor-floor-2').click();
  await page.getByTestId('floor-elevation').fill('0.6');
  await page.getByTestId('floor-elevation').press('Tab');
  await page.getByTestId('floor-height').fill('3');
  await page.getByTestId('floor-height').press('Tab');

  await page.getByTestId('room-id').fill('rect');
  await page.getByTestId('room-x').fill('0');
  await page.getByTestId('room-z').fill('0');
  await page.getByTestId('room-w').fill('2');
  await page.getByTestId('room-d').fill('2');
  await page.getByTestId('add-rect-room').click();
  await page.getByTestId('room-id').fill('poly');
  await page.getByTestId('polygon-vertices').fill('2,0; 4,0; 4,2; 2,2');
  await page.getByTestId('add-polygon-room').click();

  const sharedWall = page.getByTestId('wall-floor-2:z@2:0');
  await expect(sharedWall).toHaveCount(1);
  await sharedWall.dispatchEvent('click');
  await page.getByTestId('opening-offset').fill('1');
  await page.getByTestId('opening-width').fill('0.9');
  await page.getByTestId('add-door').click();
  await expect(page.getByTestId('world-diagnostics')).toHaveText('No issues');

  const dir = mkdtempSync(join(tmpdir(), 'tiny-town-editor-'));
  try {
    const download = page.waitForEvent('download');
    await page.getByTestId('export-world').click();
    const saved = await download;
    const file = join(dir, saved.suggestedFilename());
    await saved.saveAs(file);
    const config = WorldConfig.parse(JSON.parse(readFileSync(file, 'utf8')));
    const registry = new AssetRegistry(JSON.parse(readFileSync('assets/manifests/registry.json', 'utf8')));
    const layout = buildWorld(config, registry);
    expect(layout.architecture?.walls.some((wall) => wall.rooms.includes('rect') && wall.rooms.includes('poly'))).toBe(true);
    expect(layout.architecture?.walls.some((wall) => wall.openings.some((opening) => opening.kind === 'door'))).toBe(true);
    expect(config.buildings[0]!.rotation).toBe(30);
    expect(config.floors[1]).toMatchObject({ elevation: 0.6, height: 3 });
    expect(config.floors[0]!.height).toBe(0.6);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
