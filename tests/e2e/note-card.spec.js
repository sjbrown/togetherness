/**
 * tests/e2e/note-card.spec.js
 *
 * The note card in the real app: its text drawn in a bundled font, a
 * corner-drag resize stopping at the card's own limits and re-fitting the
 * text, and the radial menu's Font and Size spokes.
 */

import { test, expect, chromium } from '@playwright/test';
import { openAsCreator, waitForPeerCount } from './helpers.js';

const APP_URL = process.env.APP_URL || 'http://localhost:3000';
const SIGNALING_URL = process.env.SIGNALING_URL || 'ws://localhost:4444';

const launch = () => chromium.launch({ executablePath: process.env.PW_CHROME, args: ['--no-sandbox', '--disable-dev-shm-usage'] });

// Keep in step with ui_radial.js.
const INNER_R = 53;
const OUTER_R = 260;

const FRONT = 'Ask the innkeeper about the missing caravan';

async function placeCard(page) {
  await openAsCreator(page, { appUrl: APP_URL, signalingUrl: SIGNALING_URL });
  await waitForPeerCount(page, 0);
  await page.evaluate((text) => {
    window.UI.readyMenuTap('note_card');
    window.App.setToolParam('note_card', 'front_text', text);
  }, FRONT);
  await page.waitForTimeout(100);
  const box = await page.locator('#canvas').boundingBox();
  await page.mouse.click(box.x + 400, box.y + 300);
  const card = page.locator('#toys-layer > [data-toy-type="note_card"]');
  await expect(card).toHaveCount(1, { timeout: 5000 });
  await expect(card).toHaveAttribute('data-front-text', FRONT, { timeout: 3000 });
  await page.evaluate(() => window.UI.readyMenuTap('select'));
  await page.waitForTimeout(100);
  return { card, id: await card.getAttribute('data-id') };
}

const frontLines = (card) => card.locator(':scope > svg .text_front > text');
const cardSvg = (card) => card.locator(':scope > svg');

// Screen offset at radius r along compass bearing deg (0 = north, clockwise).
function at(r, deg) {
  const a = (deg - 90) * Math.PI / 180;
  return { dx: r * Math.cos(a), dy: r * Math.sin(a) };
}

// Select the card and return its action square's centre.
async function actionSquare(page, card) {
  const b = await card.boundingBox();
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  await expect(page.locator('#selection_local .bowstring')).toHaveCount(1, { timeout: 3000 });
  const sq = await page.locator('#selection_local .bowstring .actionSquare').boundingBox();
  return { x: sq.x + sq.width / 2, y: sq.y + sq.height / 2 };
}

// Spoke spots fill 4, 3, 5 in declaration order: Flip, Font, Size.
// Spot n spans compass bearings (n-1)*45 .. n*45.
async function pickOnSpoke(page, square, spot, index, count) {
  const r = INNER_R + (OUTER_R - INNER_R) * (index + 0.5) / count;
  const { dx, dy } = at(r, (spot - 1) * 45 + 22.5);
  await page.mouse.move(square.x, square.y);
  await page.mouse.down();
  await page.mouse.move(square.x + dx, square.y + dy, { steps: 12 });
  await expect(page.locator('#delight-layer .radial-menu.show')).toHaveCount(1);
}

test('a placed card draws its text in the bundled font', async () => {
  const browser = await launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const { card } = await placeCard(page);

  await expect(frontLines(card)).toHaveText(['Ask the innkeeper', 'about the missing', 'caravan']);
  await expect(frontLines(card).first()).toHaveAttribute('font-family', /Atkinson Hyperlegible/);
  const loaded = await page.evaluate(() => document.fonts.check('11px "Atkinson Hyperlegible"'));
  expect(loaded).toBe(true);
  await browser.close();
});

test('a corner-drag stops at 300px and re-fits the text on release', async () => {
  const browser = await launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const { card, id } = await placeCard(page);
  await page.evaluate((id) => { window.App.select(id); window.App.nextSelectionMode(id); }, id);
  const handle = page.locator('#selection_local [data-handle="resize"][data-corner="se"]').first();
  await expect(handle).toHaveCount(1, { timeout: 3000 });

  const h = await handle.boundingBox();
  const from = { x: h.x + h.width / 2, y: h.y + h.height / 2 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 200, from.y + 200, { steps: 6 });
  await page.mouse.move(from.x + 500, from.y + 500, { steps: 6 });
  await page.mouse.up();

  await expect(cardSvg(card)).toHaveAttribute('width', '300');
  await expect(cardSvg(card)).toHaveAttribute('height', '300');
  await expect(frontLines(card).first()).toHaveAttribute('font-size', '18');
  await browser.close();
});

test('the Font spoke shows each font and sets the one picked', async () => {
  const browser = await launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const { card } = await placeCard(page);
  const square = await actionSquare(page, card);

  // Font is spot 3; Shantell Sans is the fourth of five segments.
  await pickOnSpoke(page, square, 3, 3, 5);
  const labels = page.locator('#delight-layer .radial-menu text[font-family]');
  await expect(labels).toHaveCount(5);
  await expect(labels.first()).toHaveText('0Az');
  await page.mouse.up();

  await expect(card).toHaveAttribute('data-font', 'Shantell Sans', { timeout: 3000 });
  await expect(frontLines(card).first()).toHaveAttribute('font-family', /Shantell Sans/);
  await browser.close();
});

test('the Size spoke’s + makes the text a step bigger', async () => {
  const browser = await launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const { card } = await placeCard(page);
  const square = await actionSquare(page, card);

  // Size is spot 5; + is the third of its four segments (--, −, +, ++).
  await pickOnSpoke(page, square, 5, 2, 4);
  await expect(page.locator('#delight-layer .radial-menu .spoke.hover .seg-text.chosen')).toHaveText('+');
  await page.mouse.up();

  await expect(card).toHaveAttribute('data-font-offset', '2', { timeout: 3000 });
  await expect(frontLines(card).first()).toHaveAttribute('font-size', '13');
  await browser.close();
});
