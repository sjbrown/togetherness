/**
 * tests/e2e/square-tile.spec.js
 *
 * The square tile in the real app: placed with a positions count, it draws
 * only that layout; double-click flips it; a meeple dropped near a position
 * snaps onto it, unless an occupier is already there.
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

const toyId = (page, type, n = 0) =>
  page.locator(`#toys-layer > [data-toy-type="${type}"]`).nth(n).getAttribute('data-id');

/** Screen point of a toy's centre, or of its nth position when given. */
const pointOf = (page, id, position = null) => page.evaluate(({ id, position }) => {
  const toy = document.querySelector(`#toys-layer > [data-id="${id}"]`);
  const svg = toy.querySelector(':scope > svg');
  const [, , w, h] = svg.getAttribute('viewBox').split(/\s+/).map(Number);
  const el = position === null ? svg : toy.querySelectorAll('.tt_positions circle')[position];
  const x = position === null ? w / 2 : Number(el.getAttribute('cx'));
  const y = position === null ? h / 2 : Number(el.getAttribute('cy'));
  const p = new DOMPoint(x, y).matrixTransform(el.getScreenCTM());
  return { x: p.x, y: p.y };
}, { id, position });

const gapBetween = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

/** Drag a toy by its centre and release it 10px away from target. */
async function dropNear(page, id, target) {
  const from = await pointOf(page, id);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(target.x + 8, target.y + 6, { steps: 15 });
  await page.mouse.up();
  await expect.poll(async () => gapBetween(await pointOf(page, id), target), { timeout: 3000 }).toBeLessThan(11);
}

for (const { positions, centreIndex } of [{ positions: 1, centreIndex: 0 }, { positions: 5, centreIndex: 2 }]) {
  test(`the centre of a ${positions}-position tile takes one occupier`, async () => {
    const browser = await launch();
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await openAsCreator(page, { appUrl: APP_URL, signalingUrl: SIGNALING_URL });

    await place(page, 'square_tile', { positions }, { x: 400, y: 350 });
    await place(page, 'meeple', {}, { x: 900, y: 300 });
    await place(page, 'meeple', {}, { x: 900, y: 600 });
    await expect(page.locator('#toys-layer > [data-toy-type="meeple"]')).toHaveCount(2, { timeout: 5000 });
    const [tile, first, second] = [
      await toyId(page, 'square_tile'), await toyId(page, 'meeple', 0), await toyId(page, 'meeple', 1),
    ];
    const target = await pointOf(page, tile, centreIndex);

    await dropNear(page, first, target);
    expect(gapBetween(await pointOf(page, first), target)).toBeLessThan(0.5);

    await dropNear(page, second, target);
    expect(gapBetween(await pointOf(page, second), target)).toBeGreaterThan(5);

    await browser.close();
  });
}

test('a tile on another tile\'s centre still takes an occupier of its own', async () => {
  const browser = await launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await openAsCreator(page, { appUrl: APP_URL, signalingUrl: SIGNALING_URL });

  await place(page, 'square_tile', { positions: 1 }, { x: 300, y: 350 });
  await place(page, 'square_tile', { positions: 1 }, { x: 700, y: 350 });
  await place(page, 'meeple', {}, { x: 1000, y: 650 });
  await expect(page.locator('#toys-layer > [data-id]')).toHaveCount(3, { timeout: 5000 });
  const [lower, upper, meeple] = [
    await toyId(page, 'square_tile', 0), await toyId(page, 'square_tile', 1), await toyId(page, 'meeple'),
  ];
  const target = await pointOf(page, lower, 0);

  await dropNear(page, upper, target);
  expect(gapBetween(await pointOf(page, upper), target)).toBeLessThan(0.5);

  await dropNear(page, meeple, target);
  expect(gapBetween(await pointOf(page, meeple), await pointOf(page, upper, 0))).toBeLessThan(0.5);

  await browser.close();
});
