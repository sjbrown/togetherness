/**
 * tests/e2e/toy-animations.spec.js
 *
 * A toy's own delight animations (delight_toy.js), through real pointer
 * events on the real app: which phases each trigger runs, a pull firing
 * as it is released, and the toy left exactly as the action committed it.
 * The d6 gets a fixture animation whose down holds for a known time.
 */

import { test, expect } from '@playwright/test';
import { openAsCreator, waitForPeerCount } from './helpers.js';

const APP_URL = process.env.APP_URL || 'http://localhost:3000';
const SIGNALING_URL = process.env.SIGNALING_URL || 'ws://localhost:4444';
const DOWN_MS = 600;

async function d6Selected(page) {
  await openAsCreator(page, { appUrl: APP_URL, signalingUrl: SIGNALING_URL });
  await waitForPeerCount(page, 0);
  const box = await page.locator('#canvas').boundingBox();
  await page.evaluate(() => window.UI.readyMenuTap('d6'));
  await page.waitForTimeout(100);
  await page.mouse.click(box.x + 300, box.y + 250);
  await expect(page.locator('#toys-layer > [data-toy-type="dice_d6"]')).toHaveCount(1, { timeout: 5000 });
  await page.evaluate(() => window.UI.readyMenuTap('select'));
  await page.waitForTimeout(400);
  const die = page.locator('#toys-layer > [data-toy-type="dice_d6"]');
  const b = await die.boundingBox();
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  await expect(page.locator('#selection_local .bowstring')).toHaveCount(1, { timeout: 3000 });
  await expect.poll(() => page.evaluate(() => typeof window.d6?.menu)).toBe('object');
  await page.evaluate((DOWN_MS) => {
    window.__anim = [];
    // The d6 declares its own animations through a getter; replace them.
    window.__setAnimations = (a) => Object.defineProperty(window.d6, 'animations', { value: a, writable: true, configurable: true });
    window.__setAnimations({
      'menu:Roll': {
        init: (s, d, i) => { s.hideToy(); window.__anim.push({ phase: 'init', d, i }); },
        hold: (s, d, i) => { window.__anim.last = { d, i }; },
        down: (s, d, i, info) => {
          s.hideToy();
          window.__anim.push({ phase: 'down', how: info.how, d: Math.round(d), i: Math.round(i), at: performance.now() });
          return (ms) => ms < DOWN_MS;
        },
      },
    });
    window.App.on('toy:action:done', ({ ids }) => {
      window.__committed = document.querySelector(`#toys-layer [data-id="${ids[0]}"]`).outerHTML;
    });
    addEventListener('pointerup', () => { window.__upAt = performance.now(); }, true);
  }, DOWN_MS);
  const sq = await page.locator('#selection_local .bowstring rect').boundingBox();
  return { die, square: { x: sq.x + sq.width / 2, y: sq.y + sq.height / 2 } };
}

const phases = (page) => page.evaluate(() => window.__anim.map(({ at, ...rest }) => rest));
const opacity = (die) => die.evaluate(el => getComputedStyle(el).opacity);
const stageCount = (page) => page.locator('#delight-layer .toy-stage').count();

test('a tap runs init then down, hides the die only while the stage lives, and leaves it as committed', async ({ page }) => {
  const { die, square } = await d6Selected(page);
  await page.mouse.click(square.x, square.y);
  expect(await phases(page)).toEqual([{ phase: 'init', d: 45, i: 0 }, { phase: 'down', how: 'tap', d: 45, i: 0 }]);
  expect(await opacity(die)).toBe('0');
  expect(await stageCount(page)).toBe(1);
  await expect.poll(() => stageCount(page), { timeout: DOWN_MS + 1000 }).toBe(0);
  expect(await opacity(die)).toBe('1');
  expect(await page.evaluate(() => document.getElementById('toy-animation-hide-rules').textContent)).toBe('');
  expect(await die.evaluate(el => el.outerHTML)).toBe(await page.evaluate(() => window.__committed));
});

test('a pull fires as it is released, with its direction and length', async ({ page }) => {
  const { square } = await d6Selected(page);
  await page.mouse.move(square.x, square.y);
  await page.mouse.down();
  await page.mouse.move(square.x, square.y + 150, { steps: 12 });
  await page.waitForTimeout(200);
  expect(await page.evaluate(() => window.__anim.last)).toMatchObject({ d: 90 });
  expect(await page.evaluate(() => document.getElementById('canvas').classList.contains('toy-animates'))).toBe(true);
  await page.mouse.up();
  const [, down] = await page.evaluate(() => window.__anim);
  expect(down).toMatchObject({ phase: 'down', how: 'charged', d: 90 });
  expect(down.i).toBeGreaterThan(140);
  // Fired with the pointerup, not after the handle's snap-back.
  expect(down.at - await page.evaluate(() => window.__upAt)).toBeLessThan(100);
  await expect.poll(() => stageCount(page), { timeout: DOWN_MS + 1500 }).toBe(0);
  expect(await page.evaluate(() => document.getElementById('canvas').classList.contains('toy-animates'))).toBe(false);
});

test('a double-click runs only down, and hiding the tab ends it at once', async ({ page }) => {
  const { die } = await d6Selected(page);
  // Past the triple-click window, or the select click and these two enter attention mode.
  await page.waitForTimeout(400);
  const b = await die.boundingBox();
  await page.mouse.dblclick(b.x + b.width / 2, b.y + b.height / 2);
  await expect.poll(() => phases(page)).toEqual([{ phase: 'down', how: 'dblclick', d: 45, i: 0 }]);
  expect(await opacity(die)).toBe('0');
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  expect(await stageCount(page)).toBe(0);
  expect(await opacity(die)).toBe('1');
});

test('an animation that writes to its toy is caught, and the toy restored from the doc', async ({ page }) => {
  const { die, square } = await d6Selected(page);
  await page.evaluate(() => {
    window.__setAnimations({ 'menu:Roll': { down: () => { document.querySelector('#toys-layer [data-toy-type="dice_d6"]').setAttribute('data-sneaky', '1'); } } });
  });
  await page.mouse.click(square.x, square.y);
  await expect(die).not.toHaveAttribute('data-sneaky', '1');
  expect(await die.evaluate(el => el.outerHTML)).toBe(await page.evaluate(() => window.__committed));
});

test('the d6 and the poker card play their own animations, and leave no trace', async ({ page }) => {
  await openAsCreator(page, { appUrl: APP_URL, signalingUrl: SIGNALING_URL });
  await waitForPeerCount(page, 0);
  const box = await page.locator('#canvas').boundingBox();
  for (const [tool, x] of [['d6', 250], ['single_poker_card', 500]]) {
    await page.evaluate((t) => window.UI.readyMenuTap(t), tool);
    await page.waitForTimeout(100);
    await page.mouse.click(box.x + x, box.y + 250);
  }
  await expect(page.locator('#toys-layer > [data-toy-type]')).toHaveCount(2, { timeout: 5000 });
  await page.evaluate(() => {
    window.UI.readyMenuTap('select');
    window.__done = [];
    window.App.on('toy:action:done', ({ key, how }) => window.__done.push(`${key} ${how}`));
  });
  for (const [type, key] of [['dice_d6', 'Roll'], ['single_poker_card', 'Flip']]) {
    const toy = page.locator(`#toys-layer > [data-toy-type="${type}"]`);
    await page.waitForTimeout(400);
    const b = await toy.boundingBox();
    await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
    await expect(page.locator('#selection_local .bowstring')).toHaveCount(1, { timeout: 3000 });
    const sq = await page.locator('#selection_local .bowstring rect').boundingBox();
    await page.mouse.move(sq.x + sq.width / 2, sq.y + sq.height / 2);
    await page.mouse.down();
    await page.mouse.move(sq.x + sq.width / 2 - 120, sq.y + sq.height / 2 + 160, { steps: 12 });
    await page.waitForTimeout(300);
    expect(await toy.evaluate(el => getComputedStyle(el).opacity)).toBe('0');
    await expect(page.locator('#delight-layer .toy-stage')).toHaveCount(1);
    await page.mouse.up();
    await expect(page.locator('#delight-layer .toy-stage')).toHaveCount(0, { timeout: 3000 });
    expect(await toy.evaluate(el => getComputedStyle(el).opacity)).toBe('1');
    expect(await page.evaluate(() => window.__done.at(-1))).toBe(`${key} charged`);
    await page.mouse.click(box.x + 80, box.y + 80);
  }
});
