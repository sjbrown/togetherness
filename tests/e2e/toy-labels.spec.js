/**
 * tests/e2e/toy-labels.spec.js
 *
 * Toy labels (tt_label): the text is centred in its plate as a real browser
 * measures it, zooming out keeps it legible without touching the document,
 * and an exported file carries the labels at their authored size.
 *
 * Run via:  bin/test_e2e.sandbox.sh tests/e2e/toy-labels.spec.js
 */

import { readFileSync } from 'fs';
import { test, expect } from '@playwright/test';
import { openAsCreator, waitForPeerCount } from './helpers.js';

const APP_URL = process.env.APP_URL || 'http://localhost:3000';
const SIGNALING_URL = process.env.SIGNALING_URL || 'ws://localhost:4444';

async function add(page, toyType, x, y, initArgs = {}) {
  const id = await page.evaluate(([toyType, x, y, initArgs]) => {
    const detail = { toyType, x, y, initArgs, retval: {} };
    document.dispatchEvent(new CustomEvent('toy:add', { detail }));
    return detail.retval.id;
  }, [toyType, x, y, initArgs]);
  await expect(page.locator(`#toys-layer [data-id="${id}"]`)).toHaveCount(1, { timeout: 5000 });
  return id;
}

async function setTable(page) {
  await openAsCreator(page, { appUrl: APP_URL, signalingUrl: SIGNALING_URL });
  await waitForPeerCount(page, 0);
  await page.evaluate(() => document.fonts.load("12px 'Literata'"));
  const tray = await add(page, 'tray_sum', 200, 200);
  const bag = await add(page, 'bag', 450, 200);
  const deck = await add(page, 'poker_deck', 650, 250, { name: 'Encounters' });
  const cards = [];
  for (const rank of [2, 3]) cards.push(await add(page, 'single_poker_card', 850, 250, { suit: 1, rank }));
  const pile = await add(page, 'poker_card_pile', 850, 250, cards);
  await page.evaluate((id) => window.App.commitEdit(id, { name: 'Discard', show_pile_name: true }), pile);
  return { tray, bag, deck, pile };
}

const labels = (page) => page.locator('#toys-layer .tt_label').evaluateAll(els => els.map(el => {
  const plate = el.querySelector('.tt_label_plate').getBoundingClientRect();
  const text = el.querySelector('text').getBoundingClientRect();
  return {
    text: el.textContent,
    left: text.left - plate.left, right: plate.right - text.right,
    height: plate.height, cx: plate.left + plate.width / 2, bottom: plate.bottom,
  };
}));

const markup = (page) => page.evaluate(() => document.querySelector('#toys-layer').innerHTML);

const zoom = (page, factor) => page.evaluate((factor) => document.querySelector('#canvas')
  .dispatchEvent(new WheelEvent('wheel', { deltaY: -Math.log(factor) / 0.0015, ctrlKey: true, clientX: 0, clientY: 0, bubbles: true, cancelable: true })), factor);

test('text is centred in its plate', async ({ page }) => {
  await setTable(page);
  const all = await labels(page);
  expect(all.map(l => l.text)).toEqual(['sum', '0', 'bag', 'Encounters', '52', 'Discard \u2022 2']);
  for (const { text, left, right } of all) {
    expect(Math.abs(left - right), text).toBeLessThan(1);
    expect(left, text).toBeGreaterThan(5);
  }
});

test('zooming out keeps labels legible and leaves the document alone', async ({ page }) => {
  const { deck } = await setTable(page);
  const before = await labels(page), doc = await markup(page);
  await zoom(page, 0.25);
  const after = await labels(page);
  after.forEach((label, i) => {
    // 12-unit text at 10px, on a plate that still meets the same edge.
    expect(label.height / before[i].height, label.text).toBeCloseTo(10 / 12, 1);
    if (i !== 0 && i !== 3) expect(label.bottom, label.text).toBeCloseTo(before[i].bottom * 0.25, 0);
  });
  expect(await markup(page)).toBe(doc);
  // A label wider than its toy is drawn, and pressed, past the toy's box.
  const reach = await page.locator(`[data-id="${deck}"] .deck_name_label .tt_label_plate`).evaluate(el => {
    const plate = el.getBoundingClientRect(), box = el.closest('.toy').querySelector('.tt_contents').getBoundingClientRect();
    const hit = document.elementFromPoint(box.right + 3, plate.top + plate.height / 2);
    return { past: plate.right - box.right, hit: hit === el };
  });
  expect(reach.past).toBeGreaterThan(5);
  expect(reach.hit).toBe(true);
  await zoom(page, 8);
  expect((await labels(page))[0].height / before[0].height).toBeCloseTo(2, 1);
});

test('an exported table has the labels as authored, and none of the zoom', async ({ page }, testInfo) => {
  await setTable(page);
  await zoom(page, 0.25);
  const downloading = page.waitForEvent('download');
  await page.evaluate(() => window.App.exportSVG());
  const file = testInfo.outputPath('table.svg');
  await (await downloading).saveAs(file);
  const svg = readFileSync(file, 'utf8');
  expect(svg).toContain('tt_label_plate');
  expect(svg).not.toContain('tt-zoom');
  await page.goto(`file://${file}`);
  expect(await page.locator('.tt_label').evaluateAll(els => els.map(el => getComputedStyle(el).transform)))
    .toEqual(Array(6).fill('none'));
});
