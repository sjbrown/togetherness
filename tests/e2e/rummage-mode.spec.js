/**
 * tests/e2e/rummage-mode.spec.js
 *
 * Rummage mode's pointer behaviour, with real hit-testing: the dim over
 * everything outside the border, presses that fall through to the
 * container, and presses on the toys it contains.
 *
 * Run via:  bin/test_e2e.sandbox.sh tests/e2e/rummage-mode.spec.js
 */

import { test, expect, chromium } from '@playwright/test';
import { openAsCreator, waitForPeerCount } from './helpers.js';

const APP_URL = process.env.APP_URL || 'http://localhost:3000';
const SIGNALING_URL = process.env.SIGNALING_URL || 'ws://localhost:4444';

const activeMode = (page) => page.evaluate(() => window.App.getRummageModeId() !== null);

// A tray in rummage mode with a die inside it. Returns the tray and die
// centres in page space.
async function trayInRummage(page) {
  await openAsCreator(page, { appUrl: APP_URL, signalingUrl: SIGNALING_URL });
  await waitForPeerCount(page, 0);
  const box = await page.locator('#canvas').boundingBox();

  await page.evaluate(() => window.UI.readyMenuTap('tray_sum'));
  await page.waitForTimeout(100);
  await page.mouse.move(box.x + 400, box.y + 300);
  await page.mouse.down(); await page.mouse.up();
  await page.evaluate(() => window.UI.readyMenuTap('d6'));
  await page.waitForTimeout(100);
  await page.mouse.move(box.x + 100, box.y + 100);
  await page.mouse.down(); await page.mouse.up();
  await expect(page.locator('[data-toy-type]')).toHaveCount(2, { timeout: 5000 });

  const trayId = await page.locator('[data-toy-type="tray_sum"]').getAttribute('data-id');
  const dieId  = await page.locator('[data-toy-type="dice_d6"]').getAttribute('data-id');
  await page.evaluate(() => window.UI.readyMenuTap('select'));
  await page.mouse.move(box.x + 100, box.y + 100);
  await page.mouse.down();
  await page.mouse.move(box.x + 400, box.y + 300, { steps: 10 });
  await page.mouse.up();
  await expect(page.locator(`[data-id="${trayId}"] .tt_contents [data-id="${dieId}"]`)).toHaveCount(1, { timeout: 5000 });

  await page.evaluate((id) => {
    window.App.select(id);
    window.App.nextSelectionMode(id);   // resize
    window.App.nextSelectionMode(id);   // rummage
  }, trayId);
  expect(await activeMode(page)).toBe(true);

  const centre = (sel) => page.locator(sel).first().evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, left: r.left, top: r.top, right: r.right, bottom: r.bottom };
  });
  return {
    trayId, dieId, box,
    tray: await centre(`[data-id="${trayId}"] > svg`),
    die:  await centre(`[data-id="${dieId}"]`),
  };
}

const click = async (page, x, y) => { await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.up(); };

test.describe('rummage mode pointer behaviour', () => {
  test('the readyMenu is a single disabled Rummage button', async () => {
    const browser = await chromium.launch({ executablePath: process.env.PW_CHROME, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await trayInRummage(page);
    const btn = page.locator('#readyMenu button');
    await expect(btn).toHaveCount(1);
    await expect(btn).toBeDisabled();
    await expect(btn).toHaveText('Rummage');
    await browser.close();
  });

  test('a press on the dim outside the border leaves rummage mode', async () => {
    const browser = await chromium.launch({ executablePath: process.env.PW_CHROME, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const { box } = await trayInRummage(page);
    await expect(page.locator('#selection_local .rummageDim')).toHaveCount(1);
    await click(page, box.x + 900, box.y + 600);
    expect(await activeMode(page)).toBe(false);
    await browser.close();
  });

  test('a press on a contained toy stays in rummage mode', async () => {
    const browser = await chromium.launch({ executablePath: process.env.PW_CHROME, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const { die } = await trayInRummage(page);
    await click(page, die.x, die.y);
    expect(await activeMode(page)).toBe(true);
    await browser.close();
  });

  test('a press that falls through to the tray itself leaves rummage mode', async () => {
    const browser = await chromium.launch({ executablePath: process.env.PW_CHROME, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const { tray, die } = await trayInRummage(page);
    // Inside the tray, well clear of the die.
    await click(page, tray.right - 20, die.y);
    expect(await activeMode(page)).toBe(false);
    await browser.close();
  });

  test('the tray cannot be dragged while rummaging', async () => {
    const browser = await chromium.launch({ executablePath: process.env.PW_CHROME, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const { trayId, tray, die } = await trayInRummage(page);
    const before = await page.locator(`[data-id="${trayId}"] > svg`).evaluate((el) => [el.getAttribute('x'), el.getAttribute('y')]);
    await page.mouse.move(tray.right - 20, die.y);
    await page.mouse.down();
    await page.mouse.move(tray.right + 40, die.y + 60, { steps: 8 });
    await page.mouse.up();
    const after = await page.locator(`[data-id="${trayId}"] > svg`).evaluate((el) => [el.getAttribute('x'), el.getAttribute('y')]);
    expect(after).toEqual(before);
    await browser.close();
  });
});

// A pile of five cards in rummage mode; the cards reach down over the
// count badge, which is painted above them.
async function pileInRummage(page) {
  await openAsCreator(page, { appUrl: APP_URL, signalingUrl: SIGNALING_URL });
  await waitForPeerCount(page, 0);
  const box = await page.locator('#canvas').boundingBox();
  for (let i = 0; i < 5; i++) {
    await page.evaluate(() => window.UI.readyMenuTap('single_poker_card'));
    await page.waitForTimeout(100);
    await page.mouse.move(box.x + 80 + i * 110, box.y + 90);
    await page.mouse.down(); await page.mouse.up();
  }
  const ids = await page.locator('[data-toy-type="single_poker_card"]').evaluateAll(els => els.map(e => e.dataset.id));
  expect(ids).toHaveLength(5);
  await page.evaluate((ids) => document.dispatchEvent(new CustomEvent('toy:add', {
    detail: { toyType: 'poker_card_pile', x: 500, y: 450, initArgs: ids, retval: {} },
  })), ids);
  const pile = page.locator('[data-toy-type="poker_card_pile"]');
  await expect(pile).toHaveCount(1, { timeout: 5000 });
  const pileId = await pile.getAttribute('data-id');
  await page.evaluate((id) => {
    window.UI.readyMenuTap('select');
    window.App.select(id);
    window.App.nextSelectionMode(id);
  }, pileId);
  expect(await activeMode(page)).toBe(true);
  const centre = (sel) => page.locator(sel).first().evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });
  return {
    badge: await centre(`[data-id="${pileId}"] .pile_summary`),
    topCard: await centre(`[data-id="${pileId}"] .tt_contents > .toy:last-child`),
  };
}

test.describe('rummage mode on a card pile', () => {
  test('a press on the count badge, painted over the cards, leaves rummage mode', async () => {
    const browser = await chromium.launch({ executablePath: process.env.PW_CHROME, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const { badge } = await pileInRummage(page);
    await click(page, badge.x, badge.y);
    expect(await activeMode(page)).toBe(false);
    await browser.close();
  });

  test('a press on a card stays in rummage mode', async () => {
    const browser = await chromium.launch({ executablePath: process.env.PW_CHROME, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const { topCard } = await pileInRummage(page);
    await click(page, topCard.x, topCard.y);
    expect(await activeMode(page)).toBe(true);
    await browser.close();
  });
});

test('an open radial menu replaces the readyMenu with an input mode indicator', async () => {
  const browser = await chromium.launch({ executablePath: process.env.PW_CHROME, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await openAsCreator(page, { appUrl: APP_URL, signalingUrl: SIGNALING_URL });
  await waitForPeerCount(page, 0);
  const box = await page.locator('#canvas').boundingBox();
  await page.evaluate(() => window.UI.readyMenuTap('bag'));
  await page.waitForTimeout(100);
  await page.mouse.move(box.x + 400, box.y + 300);
  await page.mouse.down(); await page.mouse.up();
  const bag = page.locator('[data-toy-type="bag"]');
  await expect(bag).toHaveCount(1, { timeout: 5000 });
  await page.evaluate(() => { window.UI.readyMenuTap('select'); window.App.select(document.querySelector('[data-toy-type="bag"]').dataset.id); });

  const handle = page.locator('#selection_local .bowstring').first();
  await expect(handle).toHaveCount(1);
  const h = await handle.evaluate((el) => { const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
  await expect(page.locator('#readyMenu .toy-menu-item').first()).toBeVisible();

  await page.mouse.move(h.x, h.y);
  await page.mouse.down();
  await page.mouse.move(h.x - 60, h.y - 60, { steps: 8 });
  const indicator = page.locator('#readyMenu .input_mode_indicator');
  await expect(indicator).toHaveText('Radial menu');
  await expect(indicator).toBeDisabled();

  await page.mouse.up();
  await expect(page.locator('#readyMenu .input_mode_indicator')).toHaveCount(0, { timeout: 5000 });
  await browser.close();
});

// The real die's <svg> x/y, and whether it is still inside the tray.
const dieState = (page, trayId, dieId) => page.evaluate(([trayId, dieId]) => {
  const el = document.querySelector(`#toys-layer [data-id="${dieId}"]`);
  const svg = el.querySelector(':scope > svg');
  return {
    x: +svg.getAttribute('x'), y: +svg.getAttribute('y'),
    inTray: !!el.closest(`[data-id="${trayId}"]`),
    onTop: document.getElementById('toys-layer').lastElementChild === el,
  };
}, [trayId, dieId]);

async function dragFrom(page, from, to) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 4 });
  await page.mouse.move(to.x, to.y, { steps: 4 });
}

test.describe('rummage ghosts', () => {
  const launch = () => chromium.launch({ executablePath: process.env.PW_CHROME, args: ['--no-sandbox', '--disable-dev-shm-usage'] });

  test('the real tray is hidden behind its clone while rummaging, and shown again after', async () => {
    const browser = await launch();
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const { trayId, box } = await trayInRummage(page);
    await expect(page.locator(`#toys-layer [data-id="${trayId}"]`)).toHaveCSS('visibility', 'hidden');
    await expect(page.locator(`#rummage-layer [data-rummage-container="${trayId}"]`)).toHaveCount(1);
    await click(page, box.x + 900, box.y + 650);
    await expect(page.locator(`#toys-layer [data-id="${trayId}"]`)).toHaveCSS('visibility', 'visible');
    await expect(page.locator('#rummage-layer > *')).toHaveCount(0);
    await browser.close();
  });

  test('moving a die inside the tray is kept when cycling out, and nothing changes before', async () => {
    const browser = await launch();
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const { trayId, dieId, die, box } = await trayInRummage(page);
    const before = await dieState(page, trayId, dieId);
    await dragFrom(page, die, { x: die.x - 40, y: die.y + 10 });
    await page.mouse.up();
    expect(await dieState(page, trayId, dieId)).toEqual(before);   // the real die waits
    await click(page, box.x + 900, box.y + 650);                    // cycle out on the dim
    expect(await activeMode(page)).toBe(false);
    const after = await dieState(page, trayId, dieId);
    expect(after.inTray).toBe(true);
    expect(after.x).toBeLessThan(before.x - 30);
    expect(after.y).toBeGreaterThan(before.y + 5);
    await browser.close();
  });

  test('deselecting keeps the rummage too', async () => {
    const browser = await launch();
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const { trayId, dieId, die, tray } = await trayInRummage(page);
    const before = await dieState(page, trayId, dieId);
    await dragFrom(page, die, { x: tray.right + 120, y: tray.y });
    await page.mouse.up();
    await page.evaluate(() => window.App.clearSelection());
    expect(await activeMode(page)).toBe(false);
    await expect(page.locator('#rummage-layer > *')).toHaveCount(0);
    const after = await dieState(page, trayId, dieId);
    expect(after.inTray).toBe(false);
    expect(after.onTop).toBe(true);
    expect(before.inTray).toBe(true);
    await browser.close();
  });

  test('a die dragged out lights the hatch, stays in the rummage, and lands on top of the toys layer', async () => {
    const browser = await launch();
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const { trayId, dieId, die, tray, box } = await trayInRummage(page);
    const hatch = page.locator('#selection_local .rummageHatch');
    await expect(hatch).not.toHaveClass(/hot/);
    const drop = { x: tray.right + 120, y: tray.y };
    await dragFrom(page, die, drop);
    await expect(hatch).toHaveClass(/hot/);
    await page.mouse.up();
    await expect(hatch).not.toHaveClass(/hot/);
    expect(await activeMode(page)).toBe(true);
    expect((await dieState(page, trayId, dieId)).inTray).toBe(true);

    await click(page, box.x + 1000, box.y + 700);
    expect(await activeMode(page)).toBe(false);
    const after = await dieState(page, trayId, dieId);
    expect(after.inTray).toBe(false);
    expect(after.onTop).toBe(true);

    // The whole rummage is one undo step.
    await page.evaluate(() => window.App.undo());
    await expect.poll(() => dieState(page, trayId, dieId).then(s => s.inTray)).toBe(true);
    await page.evaluate(() => window.App.redo());
    await expect.poll(() => dieState(page, trayId, dieId).then(s => s.inTray)).toBe(false);
    const placed = await page.locator(`#toys-layer > [data-id="${dieId}"]`).evaluate((el) => {
      const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    });
    expect(Math.abs(placed.x - drop.x)).toBeLessThan(6);
    expect(Math.abs(placed.y - drop.y)).toBeLessThan(6);
    await browser.close();
  });

  test('Escape cancels the whole rummage, even mid-drag', async () => {
    const browser = await launch();
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const { trayId, dieId, die, tray } = await trayInRummage(page);
    const before = await dieState(page, trayId, dieId);
    await dragFrom(page, die, { x: tray.right + 120, y: tray.y });
    await page.mouse.up();
    const ghost = page.locator('#rummage-layer [data-rummage-toy]');
    const g = await ghost.evaluate((el) => { const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
    await dragFrom(page, g, { x: g.x + 30, y: g.y + 30 });
    await page.keyboard.press('Escape');
    await page.mouse.up();
    expect(await activeMode(page)).toBe(false);
    expect(await dieState(page, trayId, dieId)).toEqual(before);
    await expect(page.locator('#rummage-layer > *')).toHaveCount(0);
    await expect(page.locator(`#toys-layer [data-id="${trayId}"]`)).toHaveCSS('visibility', 'visible');
    await browser.close();
  });

  test('dragging the bottom card of a pile raises it to the top when the rummage is kept', async () => {
    const browser = await launch();
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await pileInRummage(page);
    const order = () => page.locator('#toys-layer [data-toy-type="poker_card_pile"] .tt_contents > .toy')
      .evaluateAll(els => els.map(el => el.dataset.id));
    const before = await order();
    // A point where the bottom card, not one stacked over it, is what's hit.
    const bottom = await page.locator(`#rummage-layer [data-rummage-toy="${before[0]}"]`).evaluate((el) => {
      const r = el.getBoundingClientRect();
      for (let fy = 0.05; fy < 1; fy += 0.05) for (let fx = 0.05; fx < 1; fx += 0.05) {
        const x = r.left + r.width * fx, y = r.top + r.height * fy;
        if (el.contains(document.elementFromPoint(x, y))) return { x, y };
      }
      return null;
    });
    expect(bottom).not.toBeNull();
    await dragFrom(page, bottom, { x: bottom.x - 12, y: bottom.y - 12 });
    await page.mouse.up();
    await page.evaluate(() => {
      const id = window.App.getRummageModeId();
      window.App.nextSelectionMode(id);
    });
    expect(await activeMode(page)).toBe(false);
    expect(await order()).toEqual([...before.slice(1), before[0]]);
    await browser.close();
  });
});
