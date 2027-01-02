/**
 * tests/e2e/tool-preview.spec.js
 *
 * On the toys layer the Tools panel opens with a preview of the active toy,
 * tinted with the tool's current colour.
 */

import { test, expect } from '@playwright/test';
import { openAsCreator, waitForPeerCount } from './helpers.js';

const APP_URL = process.env.APP_URL || 'http://localhost:3000';
const SIGNALING_URL = process.env.SIGNALING_URL || 'ws://localhost:4444';

test('tools panel shows a toy preview that follows the colour', async ({ page }) => {
  await openAsCreator(page, { appUrl: APP_URL, signalingUrl: SIGNALING_URL });
  await waitForPeerCount(page, 0);

  await page.evaluate(() => { window.UI.readyMenuTap('d6'); window.UI.openSheet('tools'); });
  const preview = page.locator('#panelBody .tool-preview svg');
  await expect(preview).toHaveCount(1, { timeout: 5000 });
  const grid = await page.locator('#panelBody .tool-grid').boundingBox();
  const previewBox = await page.locator('#panelBody .tool-preview').boundingBox();
  expect(previewBox.y).toBeGreaterThan(grid.y + grid.height);

  const matrix = () => preview.locator('feColorMatrix').first().getAttribute('values');
  const before = await matrix();
  await page.evaluate(() => { window.App.setToolParam('d6', 'color', '#2040e0'); window.UI.refreshFromDoc(); });
  await expect.poll(matrix).not.toBe(before);
});

test('add cursor preview is tinted with the tool colour', async ({ page }) => {
  await openAsCreator(page, { appUrl: APP_URL, signalingUrl: SIGNALING_URL });
  await waitForPeerCount(page, 0);

  await page.evaluate(() => { window.UI.readyMenuTap('d6'); window.UI.openSheet('tools'); });
  await expect(page.locator('#panelBody .tool-preview svg')).toHaveCount(1, { timeout: 5000 });
  await page.evaluate(() => window.UI.closeSheet?.());

  const box = await page.locator('#canvas').boundingBox();
  const clone = page.locator('.add-cursor .addCursorClone feColorMatrix').first();
  await page.mouse.move(box.x + 200, box.y + 200);
  await expect(clone).toHaveCount(1, { timeout: 5000 });
  const before = await clone.getAttribute('values');

  await page.evaluate(() => window.App.setToolParam('d6', 'color', '#2040e0'));
  await page.mouse.move(box.x + 220, box.y + 220);
  await expect.poll(() => clone.getAttribute('values')).not.toBe(before);
});

test('previews apply toy options via initialize', async ({ page }) => {
  await openAsCreator(page, { appUrl: APP_URL, signalingUrl: SIGNALING_URL });
  await waitForPeerCount(page, 0);

  await page.evaluate(() => { window.UI.readyMenuTap('token_glass'); window.UI.openSheet('tools'); });
  const icons = page.locator('#panelBody .tool-preview .game-icon:not([display="none"])');
  await expect(page.locator('#panelBody .tool-preview svg').first()).toBeVisible({ timeout: 5000 });
  await expect(icons).toHaveCount(0);

  await page.evaluate(() => window.App.setToolParam('token_glass', 'value', 3));
  await expect(icons).toHaveCount(1);
  await expect(icons.first()).toHaveAttribute('data-token-style-index', '3');

  await page.evaluate(() => window.UI.readyMenuTap('meeple'));
  const tg = page.locator('#panelBody .tool-preview .tt_transform_group');
  await page.evaluate(() => window.App.setToolParam('meeple', 'size', 2));
  await expect(tg).toHaveAttribute('transform', '');
  await page.evaluate(() => window.App.setToolParam('meeple', 'size', 1));
  await expect(tg).toHaveAttribute('transform', /scale\(0\.8\)/);
});

test('preview box stays in place for non-toy tools', async ({ page }) => {
  await openAsCreator(page, { appUrl: APP_URL, signalingUrl: SIGNALING_URL });
  await waitForPeerCount(page, 0);

  await page.evaluate(() => { window.UI.readyMenuTap('d6'); window.UI.openSheet('tools'); });
  const box = page.locator('#panelBody .tool-preview');
  await expect(box.locator('svg').first()).toBeVisible({ timeout: 5000 });
  const filled = await box.boundingBox();

  await page.evaluate(() => window.App.setTool('select'));
  await expect(box).toHaveCount(1);
  await expect(box.locator('svg')).toHaveCount(0);
  const empty = await box.boundingBox();
  expect(empty.height).toBe(filled.height);
});

test('add cursor outlines the toy at full size, centred on the pointer', async ({ page }) => {
  await openAsCreator(page, { appUrl: APP_URL, signalingUrl: SIGNALING_URL });
  await waitForPeerCount(page, 0);

  await page.evaluate(() => { window.UI.readyMenuTap('d6'); window.UI.openSheet('tools'); });
  await expect(page.locator('#panelBody .tool-preview svg')).toHaveCount(1, { timeout: 5000 });
  await page.evaluate(() => window.UI.closeSheet?.());

  const canvas = await page.locator('#canvas').boundingBox();
  const at = { x: canvas.x + 300, y: canvas.y + 250 };
  await page.mouse.move(at.x, at.y);
  const clone = page.locator('.add-cursor > g[filter="url(#toy-outline)"] .addCursorClone');
  await expect(clone).toHaveCount(1, { timeout: 5000 });
  await expect(page.locator('#canvas defs #toy-outline')).toHaveCount(1);

  const box = await clone.boundingBox();
  expect(Math.abs(box.x + box.width / 2 - at.x)).toBeLessThan(2);
  expect(Math.abs(box.y + box.height / 2 - at.y)).toBeLessThan(2);

  // The outline covers exactly what a click there places.
  await page.mouse.click(at.x, at.y);
  const toy = page.locator('#toys-layer [data-toy-type]');
  await expect(toy).toHaveCount(1, { timeout: 3000 });
  await expect(page.locator('#delight-layer .landing')).toHaveCount(0, { timeout: 3000 });
  const placed = await toy.boundingBox();
  for (const k of ['x', 'y', 'width', 'height']) expect(Math.abs(box[k] - placed[k])).toBeLessThan(1.5);
});
