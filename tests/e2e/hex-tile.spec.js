/**
 * tests/e2e/hex-tile.spec.js
 *
 * The hex tile in the real app: placed with a positions count, it draws
 * that layout inside the hexagon; double-click flips it; a meeple dropped
 * near the centre position snaps onto it.
 */

import { test, expect, chromium } from '@playwright/test';
import { openAsCreator, waitForPeerCount } from './helpers.js';

const APP_URL = process.env.APP_URL || 'http://localhost:3000';
const SIGNALING_URL = process.env.SIGNALING_URL || 'ws://localhost:4444';

const launch = () => chromium.launch({ executablePath: process.env.PW_CHROME, args: ['--no-sandbox', '--disable-dev-shm-usage'] });

async function place(page, toolName, params, at) {
  await page.evaluate(({ toolName, params }) => {
    window.UI.readyMenuTap(toolName);
    for (const [k, v] of Object.entries(params)) window.App.setToolParam(toolName, k, v);
  }, { toolName, params });
  await page.waitForTimeout(100);
  const box = await page.locator('#canvas').boundingBox();
  await page.mouse.click(box.x + at.x, box.y + at.y);
  await page.evaluate(() => window.UI.readyMenuTap('select'));
  await page.waitForTimeout(100);
}

const centre = (b) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });

test('a hex tile shows its layout, flips on double-click, and snaps a meeple', async () => {
  const browser = await launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await openAsCreator(page, { appUrl: APP_URL, signalingUrl: SIGNALING_URL });
  await waitForPeerCount(page, 0);

  await place(page, 'hex_tile', { positions: 7 }, { x: 400, y: 350 });
  const hex = page.locator('#toys-layer > [data-toy-type="hex_tile"]');
  await expect(hex).toHaveCount(1, { timeout: 5000 });

  const circles = hex.locator(':scope > svg > .tt_rotor > .tt_positions > circle');
  await expect(circles).toHaveCount(7);
  for (const c of await circles.all()) await expect(c).toBeVisible();

  // 300 px corner to corner; a circle is 18 of the hexagon's 100 units.
  const onScreen = (loc) => loc.evaluate(el => {
    const b = el.getBBox();
    return { w: b.width * el.getScreenCTM().a, h: b.height * el.getScreenCTM().a };
  });
  const face = await onScreen(hex.locator(':scope > svg .card_front > .face'));
  expect(face.w).toBeCloseTo(300, 0);
  expect(face.h).toBeCloseTo(259.8, 0);
  expect((await onScreen(circles.nth(0))).w).toBeCloseTo(54, 0);

  // Double-click near the centre of the top edge, inside the hexagon and
  // clear of every circle.
  const faceUp = hex.locator(':scope > svg .card_back + .card_front');
  const faceDown = hex.locator(':scope > svg .card_front + .card_back');
  const box = await hex.boundingBox();
  const spot = { x: box.x + box.width / 2, y: box.y + 8 };
  await page.mouse.dblclick(spot.x, spot.y);
  await expect(faceDown).toHaveCount(1, { timeout: 3000 });
  await page.mouse.dblclick(spot.x, spot.y);
  await expect(faceUp).toHaveCount(1, { timeout: 3000 });

  await place(page, 'meeple', {}, { x: 900, y: 600 });
  const meeple = page.locator('#toys-layer > [data-toy-type="meeple"]');
  await expect(meeple).toHaveCount(1, { timeout: 5000 });
  const from = centre(await meeple.boundingBox());
  const target = centre(await circles.nth(3).boundingBox());
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(target.x + 8, target.y - 6, { steps: 15 });
  await page.mouse.up();

  // Measured in screen space from each toy's own coordinates: a nested
  // <svg>'s boundingBox() is its drawn content's, not its own box.
  const gap = () => page.evaluate(() => {
    const onScreen = (el, x, y) => new DOMPoint(x, y).matrixTransform(el.getScreenCTM());
    const svg = document.querySelector('#toys-layer > [data-toy-type="meeple"] > svg');
    const [, , w, h] = svg.getAttribute('viewBox').split(/\s+/).map(Number);
    const m = onScreen(svg, w / 2, h / 2);
    const c = document.querySelectorAll('#toys-layer > [data-toy-type="hex_tile"] .tt_positions > circle')[3];
    const p = onScreen(c, Number(c.getAttribute('cx')), Number(c.getAttribute('cy')));
    return Math.hypot(m.x - p.x, m.y - p.y);
  });
  await expect.poll(gap, { timeout: 3000 }).toBeLessThan(0.5);

  await browser.close();
});
