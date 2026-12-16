import { expect, test, type Page } from '@playwright/test';

const game = 'http://localhost:5173';
const visualTag = { tag: '@visual' };

async function ready(page: Page) {
  await page.waitForFunction(() => (window as Window & { __visualReady?: boolean }).__visualReady === true, { timeout: 60_000 });
}

async function gameShot(page: Page, world: string, view: 'exterior' | 'cutaway', camera?: string) {
  const query = new URLSearchParams({ visual: '1', world, view, camera: camera ?? 'building' });
  await page.goto(`${game}/?${query}`);
  await ready(page);
  await expect(page.locator('canvas')).toHaveScreenshot(`${world}-${view}.png`, {
    maxDiffPixelRatio: 0.01,
    timeout: 60_000,
    animations: 'disabled',
    mask: [page.locator('[data-visual-mask]'), page.locator('.feed')],
  });
}

test.describe('visual regression', visualTag, () => {
  test('ktt-404 exterior', async ({ page }) => gameShot(page, 'ktt-404', 'exterior'));
  test('ktt-404 cutaway', async ({ page }) => gameShot(page, 'ktt-404', 'cutaway'));
  test('song-viet-court exterior', async ({ page }) => gameShot(page, 'song-viet-court', 'exterior'));
  test('song-viet-court cutaway', async ({ page }) => gameShot(page, 'song-viet-court', 'cutaway'));

  test('visual assertion detects deliberate canvas color shift', async ({ page }, info) => {
    // Updating snapshots would overwrite the shared ktt baseline with the mutated image.
    test.skip(['all', 'changed'].includes(info.config.updateSnapshots), 'skipped while updating baselines');
    await page.goto(`${game}/?visual=1&world=ktt-404&camera=building&view=exterior`);
    await ready(page);
    await page.locator('canvas').evaluate((canvas) => { canvas.style.filter = 'hue-rotate(90deg)'; });
    // Same baseline as 'ktt-404 exterior': a visible change must fail the comparison.
    await expect(async () => expect(page.locator('canvas')).toHaveScreenshot('ktt-404-exterior.png', {
      maxDiffPixelRatio: 0.01,
      animations: 'disabled',
      timeout: 2_000,
    })).rejects.toThrow();
  });

  test('room404-demo default', async ({ page }) => {
    await page.goto(`${game}/?visual=1&world=room404-demo`);
    await ready(page);
    await expect(page.locator('canvas')).toHaveScreenshot('room404-demo-default.png', { maxDiffPixelRatio: 0.01, animations: 'disabled' });
  });

  test('asset-studio World Editor floor 1', async ({ page }) => {
    await page.goto('http://localhost:5174/?visual=1&world=ktt-404');
    await ready(page);
    await expect(page).toHaveScreenshot('asset-studio-world-editor-ktt-404-floor-1.png', {
      maxDiffPixelRatio: 0.01,
    timeout: 60_000,
      animations: 'disabled',
      mask: [page.locator('[data-testid="world-diagnostics"]')],
    });
  });
});
