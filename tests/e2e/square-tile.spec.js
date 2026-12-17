/**
 * tests/e2e/square-tile.spec.js
 *
 * The square tile in the real app: placed with a positions count, it draws
 * only that layout; double-click flips it; a meeple dropped near a position
 * snaps onto it.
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

test('a tile shows its layout, flips on double-click, and snaps a meeple', async () => {
  const browser = await launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await openAsCreator(page, { appUrl: APP_URL, signalingUrl: SIGNALING_URL });
  await waitForPeerCount(page, 0);

  await place(page, 'square_tile', { positions: 5 }, { x: 400, y: 350 });
  const tile = page.locator('#toys-layer > [data-toy-type="square_tile"]');
  await expect(tile).toHaveCount(1, { timeout: 5000 });

  const circles = tile.locator(':scope > svg > .tt_rotor > .tt_positions circle');
  await expect(circles).toHaveCount(5);
  await expect(tile.locator(':scope > svg > .tt_rotor > .tt_positions > .layout')).toHaveCount(0);
  await expect(tile.locator(':scope > svg > .tt_rotor > .tt_positions > circle')).toHaveCount(5);
  for (const c of await circles.all()) await expect(c).toBeVisible();

  // The circle is 18 units on a 100-unit, 300 px tile. getBBox() leaves
  // out the stroke, which boundingBox() would count.
  const onScreen = (loc) => loc.evaluate(el => el.getBBox().width * el.getScreenCTM().a);
  expect(await onScreen(tile.locator(':scope > svg .card_front rect'))).toBeCloseTo(300, 0);
  expect(await onScreen(circles.nth(2))).toBeCloseTo(54, 0);
  const tileBox = await tile.boundingBox();

  const faceUp = tile.locator(':scope > svg .card_back + .card_front');
  const faceDown = tile.locator(':scope > svg .card_front + .card_back');
  await expect(faceUp).toHaveCount(1);
  const corner = { x: tileBox.x + 15, y: tileBox.y + 15 };
  await page.mouse.dblclick(corner.x, corner.y);
  await expect(faceDown).toHaveCount(1, { timeout: 3000 });
  await expect(circles).toHaveCount(5);
  await page.mouse.dblclick(corner.x, corner.y);
  await expect(faceUp).toHaveCount(1, { timeout: 3000 });

  await place(page, 'meeple', {}, { x: 900, y: 600 });
  const meeple = page.locator('#toys-layer > [data-toy-type="meeple"]');
  await expect(meeple).toHaveCount(1, { timeout: 5000 });
  const from = centre(await meeple.boundingBox());
  const target = centre(await circles.nth(0).boundingBox());
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(target.x + 8, target.y + 6, { steps: 15 });
  await page.mouse.up();

  // Screen distance between the meeple's centre and the circle's. Not
  // boundingBox(): a nested <svg>'s box is its drawn content's, and a
  // meeple's artwork isn't centred in it.
  const gap = () => page.evaluate(() => {
    const onScreen = (el, x, y) => new DOMPoint(x, y).matrixTransform(el.getScreenCTM());
    const svg = document.querySelector('#toys-layer > [data-toy-type="meeple"] > svg');
    const [, , w, h] = svg.getAttribute('viewBox').split(/\s+/).map(Number);
    const m = onScreen(svg, w / 2, h / 2);
    const c = document.querySelector('#toys-layer > [data-toy-type="square_tile"] .tt_positions circle');
    const p = onScreen(c, Number(c.getAttribute('cx')), Number(c.getAttribute('cy')));
    return Math.hypot(m.x - p.x, m.y - p.y);
  });
  await expect.poll(gap, { timeout: 3000 }).toBeLessThan(0.5);

  await browser.close();
});
