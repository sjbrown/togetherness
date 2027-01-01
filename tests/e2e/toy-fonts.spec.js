/**
 * tests/e2e/toy-fonts.spec.js
 *
 * Dice, chips and playing cards are drawn in the bundled Literata, on the
 * table, in the placement preview and in an exported file, and other toys'
 * text is left alone. The d6's number and the cards' large ranks sit in the
 * middle of their faces, and no toy's text takes clicks.
 *
 * Run via:  bin/test_e2e.sandbox.sh tests/e2e/toy-fonts.spec.js
 */

import { readFileSync } from 'fs';
import { test, expect } from '@playwright/test';
import { openAsCreator, waitForPeerCount } from './helpers.js';

const APP_URL = process.env.APP_URL || 'http://localhost:3000';
const SIGNALING_URL = process.env.SIGNALING_URL || 'ws://localhost:4444';

const LITERATA = /^"?Literata"?, serif$/;

// A toy added from outside a handler lands once its template is fetched.
async function add(page, toyType, x, y, initArgs = {}) {
  const id = await page.evaluate(([toyType, x, y, initArgs]) => {
    const detail = { toyType, x, y, initArgs, retval: {} };
    document.dispatchEvent(new CustomEvent('toy:add', { detail }));
    return detail.retval.id;
  }, [toyType, x, y, initArgs]);
  await expect(page.locator(`#toys-layer [data-id="${id}"]`)).toHaveCount(1, { timeout: 5000 });
  return id;
}

// The computed font of every <text> and <tspan> the selector matches.
const fonts = (page, selector) => page.locator(selector).evaluateAll(els =>
  [...new Set(els.map(el => getComputedStyle(el).fontFamily))]);

async function expectLiterata(page, selector) {
  const found = await fonts(page, selector);
  expect(found, selector).toHaveLength(1);
  expect(found[0], selector).toMatch(LITERATA);
}

async function expectFont(page, selector, family) {
  expect(await fonts(page, selector), selector).toEqual([family]);
}

test('dice, chips and cards use Literata; other toy text keeps its own font', async ({ page }) => {
  await openAsCreator(page, { appUrl: APP_URL, signalingUrl: SIGNALING_URL });
  await waitForPeerCount(page, 0);

  const d6 = await add(page, 'dice_d6', 100, 100);
  const poly = await add(page, 'polyhedron', 250, 100, { numFaces: 100 });
  const chip = await add(page, 'chip', 400, 100, { value: 25 });
  const card = await add(page, 'single_poker_card', 550, 150, { suit: 1, rank: 10 });
  const deck = await add(page, 'poker_deck', 100, 400);
  const note = await add(page, 'note_card', 700, 400, { front_text: 'A note', back_text: '' });
  const pileCard = await add(page, 'single_poker_card', 400, 400, { suit: 2, rank: 12, deck: 'red deck' });
  const pile = await add(page, 'poker_card_pile', 400, 400, [pileCard]);
  const made = await add(page, 'created_deck', 900, 400, { name: 'red deck', from_pile: pile });
  const bar = await add(page, 'progress_bar', 900, 150, { name: 'Hit points' });
  const tray = await add(page, 'tray_sum', 900, 650);

  const toy = (id) => `#toys-layer [data-id="${id}"]`;
  const text = (id, within = '') => `${toy(id)} ${within} :is(text, tspan)`;

  await expectLiterata(page, text(d6));
  await expectLiterata(page, text(poly));
  await expectLiterata(page, text(chip));
  await expectLiterata(page, text(card));
  await expectLiterata(page, text(deck, 'svg.card'));
  await expectLiterata(page, text(made, 'svg.card'));

  await expectFont(page, text(note), '"Atkinson Hyperlegible", sans-serif');
  await expectFont(page, text(bar), '"Atkinson Hyperlegible", sans-serif');
  await expectFont(page, text(deck, '.deck_name_label'), 'monospace');
  await expectFont(page, text(deck, '.deck_summary'), 'sans-serif');
  await expectFont(page, text(tray), 'sans-serif');

  // A pile takes any .card, a note card included.
  const spare = await add(page, 'single_poker_card', 400, 650, { suit: 3, rank: 2 });
  const mixed = await add(page, 'poker_card_pile', 400, 650, [spare]);
  expect(await page.evaluate(([id, containerId]) => {
    const detail = { id, containerId, retval: {} };
    document.dispatchEvent(new CustomEvent('toy:reparent', { detail }));
    return detail.error ?? null;
  }, [note, mixed])).toBeNull();
  await expect(page.locator(`${toy(mixed)} svg.note_card`)).toHaveCount(1);
  await expectFont(page, text(mixed, 'svg.note_card'), '"Atkinson Hyperlegible", sans-serif');
  await expectLiterata(page, text(mixed, 'svg.single_poker_card'));

  // The face the large rank is drawn in is the bundled bold, not a
  // synthesized one.
  await expect.poll(() => page.evaluate(() => [...document.fonts]
    .filter(f => f.family.replace(/"/g, '') === 'Literata' && f.status === 'loaded')
    .map(f => f.weight).sort().filter((w, i, all) => w !== all[i - 1])))
    .toEqual(['400', '700']);
});

test('the placement preview uses Literata', async ({ page }) => {
  await openAsCreator(page, { appUrl: APP_URL, signalingUrl: SIGNALING_URL });
  await waitForPeerCount(page, 0);
  const box = await page.locator('#canvas').boundingBox();

  for (const tool of ['d6', 'polyhedron', 'chip', 'single_poker_card']) {
    await page.evaluate((tool) => { window.UI.readyMenuTap(tool); window.UI.openSheet('tools'); }, tool);
    await expect(page.locator('#panelBody .tool-preview svg').first()).toBeVisible({ timeout: 5000 });
    await expectLiterata(page, '#panelBody .tool-preview svg :is(text, tspan)');
    await page.evaluate(() => window.UI.closePanel());

    await page.mouse.move(box.x + 300, box.y + 300);
    await page.mouse.move(box.x + 320, box.y + 320);
    await expect(page.locator('.add-cursor .addCursorClone text').first()).toBeAttached({ timeout: 5000 });
    await expectLiterata(page, '.add-cursor .addCursorClone :is(text, tspan)');
  }
});

test('an exported table carries the toy text rules with it', async ({ page }, testInfo) => {
  await openAsCreator(page, { appUrl: APP_URL, signalingUrl: SIGNALING_URL });
  await waitForPeerCount(page, 0);

  const d6 = await add(page, 'dice_d6', 100, 100);
  const chip = await add(page, 'chip', 250, 100, { value: 25 });
  const card = await add(page, 'single_poker_card', 400, 150, { suit: 1, rank: 10 });
  const deck = await add(page, 'poker_deck', 100, 400);
  const note = await add(page, 'note_card', 400, 400, { front_text: 'A note', back_text: '' });

  const downloading = page.waitForEvent('download');
  await page.evaluate(() => window.App.exportSVG());
  const file = testInfo.outputPath('table.svg');
  await (await downloading).saveAs(file);
  // Inkscape drops rules that share a <style> with some comments.
  const styles = readFileSync(file, 'utf8').match(/<style[^>]*>[\s\S]*?<\/style>/g);
  expect(styles.find(s => s.includes('Literata'))).not.toContain('/*');
  // The file on its own: none of the app's stylesheets.
  await page.goto(`file://${file}`);

  const text = (id, within = '') => `[data-id="${id}"] ${within} :is(text, tspan)`;
  await expectLiterata(page, text(d6));
  await expectLiterata(page, text(chip));
  await expectLiterata(page, text(card));
  await expectLiterata(page, text(deck, 'svg.card'));
  await expectFont(page, text(note), '"Atkinson Hyperlegible", sans-serif');
  await expectFont(page, text(deck, '.deck_summary'), 'sans-serif');
});

// Where the matched numbers sit across their faces, in the face's own units. A
// deck's cards are face down, so a front is shown long enough to measure.
const middles = (page, selector) => page.locator(selector).evaluateAll(els =>
  [...new Set(els.map(el => {
    const front = el.closest('.card_front');
    const display = front?.style.display;
    if (front) front.style.display = 'inline';
    const start = el.getStartPositionOfChar(0).x;
    const end = el.getEndPositionOfChar(el.getNumberOfChars() - 1).x;
    if (front) front.style.display = display;
    return Math.round((start + end) / 2);
  }))]);

test('the die number and the card ranks are centred on their faces', async ({ page }) => {
  await openAsCreator(page, { appUrl: APP_URL, signalingUrl: SIGNALING_URL });
  await waitForPeerCount(page, 0);

  const d6 = await add(page, 'dice_d6', 100, 100);
  const card = await add(page, 'single_poker_card', 250, 150, { suit: 1, rank: 10 });
  const deck = await add(page, 'poker_deck', 100, 400);

  expect(await middles(page, `[data-id="${d6}"] text tspan`)).toEqual([40]);
  expect(await middles(page, `[data-id="${card}"] #text_rank tspan, [data-id="${card}"] [id$="__text_rank"] tspan`))
    .toEqual([50]);
  expect(await middles(page, `[data-id="${deck}"] svg.card .tspan_rank[x]`)).toEqual([50]);
});

// The app drops the whitespace around a toy's elements, so a file opened on its
// own can render differently.
test('a toy file opened on its own has its number centred', async ({ page }) => {
  for (const [file, selector, middle] of [
    ['dice_d6', '#tspan_die_value', 40],
    ['single_poker_card', '#tspan_rank_center', 50],
    ['poker_deck', 'svg.card .tspan_rank[x]', 50],
  ]) {
    await page.goto(`${APP_URL}/toy/${file}.svg`);
    expect(await middles(page, selector), file).toEqual([middle]);
  }
});

test('a click on a toy\u2019s text goes to the shape under it', async ({ page }) => {
  await openAsCreator(page, { appUrl: APP_URL, signalingUrl: SIGNALING_URL });
  await waitForPeerCount(page, 0);

  const d6 = await add(page, 'dice_d6', 200, 200);
  const box = await page.locator(`[data-id="${d6}"] text tspan`).boundingBox();
  expect(await page.evaluate(([x, y]) => {
    const hit = document.elementFromPoint(x, y);
    return [hit.tagName, hit.closest('.toy').dataset.id];
  }, [box.x + box.width / 2, box.y + box.height / 2])).toEqual(['path', d6]);
});
