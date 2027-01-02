/**
 * tests/e2e/undo-redo.spec.js
 *
 * Undo/redo spans three op layers — toys, drawing and boundaries — and each
 * press acts on whichever holds the author's most recent action, by ts.
 *
 * The history panel's buttons act on one chosen row (history-panel.spec.js),
 * so the newest-first Undo and Redo are pressed through window.App.undo() and
 * window.App.redo(), the actions behind Ctrl/⌘Z.
 *
 * Run via:  bin/test_e2e.sandbox.sh tests/e2e/undo-redo.spec.js
 */

import { test, expect, chromium } from '@playwright/test';
import { openAsCreator, openCreatorAndJoiner, waitForPeerCount } from './helpers.js';

const APP_URL = process.env.APP_URL || 'http://localhost:3000';
const SIGNALING_URL = process.env.SIGNALING_URL || 'ws://localhost:4444';

const pressUndo = (page) => page.evaluate(() => window.App.undo());
const pressRedo = (page) => page.evaluate(() => window.App.redo());

test.describe('undo / redo', () => {
  test('undoing a toy move restores its position; redo brings the move back', async () => {
    const browser = await chromium.launch({ executablePath: process.env.PW_CHROME, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
    const ctx  = await browser.newContext();
    const page = await ctx.newPage();

    await openAsCreator(page, { appUrl: APP_URL, signalingUrl: SIGNALING_URL });

    const canvas = page.locator('#canvas');
    const box    = await canvas.boundingBox();

    // Place a die at (100, 100).
    await page.evaluate(() => window.UI.readyMenuTap('d6'));
    await page.waitForTimeout(100);
    await page.mouse.move(box.x + 100, box.y + 100);
    await page.mouse.down();
    await page.mouse.up();
    await expect(page.locator('[data-toy-type]')).toHaveCount(1, { timeout: 5000 });

    // Select and drag it to (400, 400).
    await page.evaluate(() => window.UI.readyMenuTap('select'));
    await page.waitForTimeout(100);
    await page.mouse.move(box.x + 100, box.y + 100);
    await page.mouse.down();
    await page.mouse.move(box.x + 400, box.y + 400, { steps: 10 });
    await page.mouse.up();

    const svgAttr = async (name) =>
      page.locator('[data-toy-type] > svg').getAttribute(name);

    const movedX = await svgAttr('x');
    expect(Number(movedX)).toBeGreaterThan(300); // moved, roughly, allowing for centring math

    await page.evaluate(() => window.App.undo());
    await page.waitForTimeout(200);
    const undoneX = await svgAttr('x');
    expect(undoneX).not.toBe(movedX);
    expect(Number(undoneX)).toBeLessThan(150); // back near its placed position

    await page.evaluate(() => window.App.redo());
    await page.waitForTimeout(200);
    const redoneX = await svgAttr('x');
    expect(redoneX).toBe(movedX);

    await browser.close();
  });

  test('undo with nothing to undo toasts rather than throwing', async () => {
    const browser = await chromium.launch({ executablePath: process.env.PW_CHROME, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
    const ctx  = await browser.newContext();
    const page = await ctx.newPage();

    await openAsCreator(page, { appUrl: APP_URL, signalingUrl: SIGNALING_URL });

    const errors = [];
    page.on('pageerror', e => errors.push(e.message));

    await page.evaluate(() => window.App.undo());
    await page.waitForTimeout(200);

    expect(errors).toEqual([]);
    await expect(page.locator('.toast')).toContainText(/nothing to undo/i, { timeout: 3000 });

    await browser.close();
  });

  test('a toy action then a drawing action: undo reverses the drawing first, undo again reverses the toy', async () => {
    const browser = await chromium.launch({ executablePath: process.env.PW_CHROME, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
    const ctx  = await browser.newContext();
    const page = await ctx.newPage();

    await openAsCreator(page, { appUrl: APP_URL, signalingUrl: SIGNALING_URL });

    const canvas = page.locator('#canvas');
    const box    = await canvas.boundingBox();

    // Toy action: place a die.
    await page.evaluate(() => window.UI.readyMenuTap('d6'));
    await page.waitForTimeout(100);
    await page.mouse.move(box.x + 100, box.y + 100);
    await page.mouse.down();
    await page.mouse.up();
    await expect(page.locator('[data-toy-type]')).toHaveCount(1, { timeout: 5000 });

    // Switch layers (this itself proves layer-switch doesn't disturb
    // _lastActionScope's routing for what already happened) and add a rect.
    await page.evaluate(() => window.UI.selectLayer('drawing'));
    await page.waitForTimeout(100);
    await page.evaluate(() => window.App.commitDrawing({
      type: 'rect', x: 300, y: 100, width: 80, height: 80,
      fill: '#5a7ea8', stroke: 'none', 'stroke-width': 1.5, 'corner-r': 0,
    }));
    await expect(page.locator('#drawing-layer rect')).toHaveCount(1, { timeout: 5000 });

    // First undo: the most recent action was the rect — reverses that,
    // the die must still be there.
    await page.evaluate(() => window.App.undo());
    await page.waitForTimeout(200);
    await expect(page.locator('#drawing-layer rect')).toHaveCount(0);
    await expect(page.locator('[data-toy-type]')).toHaveCount(1);

    // Second undo: routes to toys now, reverses the placement.
    await page.evaluate(() => window.App.undo());
    await page.waitForTimeout(200);
    await expect(page.locator('[data-toy-type]')).toHaveCount(0);

    await browser.close();
  });

  test('interleaved toy, drawing and boundary actions: Undo reverses them newest first, Redo walks forward', async () => {
    const browser = await chromium.launch({ executablePath: process.env.PW_CHROME, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
    const ctx  = await browser.newContext();
    const page = await ctx.newPage();

    await openAsCreator(page, { appUrl: APP_URL, signalingUrl: SIGNALING_URL });

    const canvas = page.locator('#canvas');
    const box    = await canvas.boundingBox();

    const placeToy = async (x, y) => {
      await page.evaluate(() => window.UI.readyMenuTap('d6'));
      await page.waitForTimeout(100);
      await page.mouse.move(box.x + x, box.y + y);
      await page.mouse.down();
      await page.mouse.up();
      await page.waitForTimeout(100);
    };
    const drawRect = async (x, y) => {
      await page.evaluate(({ x, y }) => window.App.commitDrawing({
        type: 'rect', x, y, width: 80, height: 80,
        fill: '#5a7ea8', stroke: 'none', 'stroke-width': 1.5, 'corner-r': 0,
      }), { x, y });
      await page.waitForTimeout(100);
    };
    const drawBoundary = async () => {
      await page.evaluate(() => window.App.commitBounPos({ toolName: 'boundary', x: 500, y: 300, w: 120, h: 80 }));
      await page.waitForTimeout(100);
    };
    const counts = () => page.evaluate(() => ({
      toys:   document.querySelectorAll('[data-toy-type]').length,
      rects:  document.querySelectorAll('#drawing-layer rect').length,
      bounds: document.querySelectorAll('#boun_pos-layer > *').length,
    }));

    // toy1, draw1, bound1, toy2, draw2
    await placeToy(100, 100);
    await expect(page.locator('[data-toy-type]')).toHaveCount(1, { timeout: 5000 });
    await drawRect(300, 100);
    await drawBoundary();
    await placeToy(100, 300);
    await expect(page.locator('[data-toy-type]')).toHaveCount(2, { timeout: 5000 });
    await drawRect(300, 300);
    expect(await counts()).toEqual({ toys: 2, rects: 2, bounds: 1 });


    const undoSteps = [
      { toys: 2, rects: 1, bounds: 1 },   // draw2
      { toys: 1, rects: 1, bounds: 1 },   // toy2
      { toys: 1, rects: 1, bounds: 0 },   // bound1
      { toys: 1, rects: 0, bounds: 0 },   // draw1
      { toys: 0, rects: 0, bounds: 0 },   // toy1
    ];
    for (const expected of undoSteps) {
      await pressUndo(page);
      await expect.poll(counts, { timeout: 3000 }).toEqual(expected);
    }

    const redoSteps = [
      { toys: 1, rects: 0, bounds: 0 },   // toy1
      { toys: 1, rects: 1, bounds: 0 },   // draw1
      { toys: 1, rects: 1, bounds: 1 },   // bound1
      { toys: 2, rects: 1, bounds: 1 },   // toy2
      { toys: 2, rects: 2, bounds: 1 },   // draw2
    ];
    for (const expected of redoSteps) {
      await pressRedo(page);
      await expect.poll(counts, { timeout: 3000 }).toEqual(expected);
    }

    await browser.close();
  });

  test('deleting two toys as a multi-select undoes both in one press', async () => {
    const browser = await chromium.launch({ executablePath: process.env.PW_CHROME, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
    const ctx  = await browser.newContext();
    const page = await ctx.newPage();

    await openAsCreator(page, { appUrl: APP_URL, signalingUrl: SIGNALING_URL });

    const canvas = page.locator('#canvas');
    const box    = await canvas.boundingBox();

    for (const [x, y] of [[100, 100], [300, 100]]) {
      await page.evaluate(() => window.UI.readyMenuTap('d6'));
      await page.waitForTimeout(100);
      await page.mouse.move(box.x + x, box.y + y);
      await page.mouse.down();
      await page.mouse.up();
    }
    await expect(page.locator('[data-toy-type]')).toHaveCount(2, { timeout: 5000 });

    const ids = await page.evaluate(() =>
      [...document.querySelectorAll('[data-toy-type]')].map(el => el.getAttribute('data-id')));
    expect(ids.length).toBe(2);

    // Select both directly — this test is about batch-delete-undo, not
    // about rubber-band drag geometry.
    await page.evaluate((ids) => {
      window.App.select(ids[0]);
      window.App.toggleSelection(ids[1]);
    }, ids);
    await page.evaluate(() => window.App.deleteMultiSelected());
    await expect(page.locator('[data-toy-type]')).toHaveCount(0, { timeout: 5000 });

    // One undo press brings back both.
    await page.evaluate(() => window.App.undo());
    await page.waitForTimeout(200);
    await expect(page.locator('[data-toy-type]')).toHaveCount(2);

    await browser.close();
  });
});

test.describe('repeated undo walks back through multiple gestures, and Redo walks forward', () => {
  test('three moves, three Undo presses reach the original position', async () => {
    const browser = await chromium.launch({ executablePath: process.env.PW_CHROME, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
    const ctx  = await browser.newContext();
    const page = await ctx.newPage();

    await openAsCreator(page, { appUrl: APP_URL, signalingUrl: SIGNALING_URL });

    const canvas = page.locator('#canvas');
    const box    = await canvas.boundingBox();

    await page.evaluate(() => window.UI.readyMenuTap('d6'));
    await page.waitForTimeout(100);
    await page.mouse.move(box.x + 100, box.y + 100);
    await page.mouse.down();
    await page.mouse.up();
    await expect(page.locator('[data-toy-type]')).toHaveCount(1, { timeout: 5000 });

    await page.evaluate(() => window.UI.readyMenuTap('select'));
    await page.waitForTimeout(100);

    // Three separate drags, each its own gesture.
    for (const [from, to] of [[[100, 100], [200, 200]], [[200, 200], [300, 300]], [[300, 300], [400, 400]]]) {
      await page.mouse.move(box.x + from[0], box.y + from[1]);
      await page.mouse.down();
      await page.mouse.move(box.x + to[0], box.y + to[1], { steps: 5 });
      await page.mouse.up();
      await page.waitForTimeout(100);
    }

    const xAt = async () => Number(await page.locator('[data-toy-type] > svg').getAttribute('x'));
    const xAfter400 = await xAt();

    // Regression test for the actual bug report: three presses must reach
    // three DIFFERENT positions, not toggle between the last two.
    await pressUndo(page);
    await page.waitForTimeout(200);
    const xAfterUndo1 = await xAt();
    expect(xAfterUndo1).not.toBe(xAfter400);

    await pressUndo(page);
    await page.waitForTimeout(200);
    const xAfterUndo2 = await xAt();
    expect(xAfterUndo2).not.toBe(xAfterUndo1);
    expect(xAfterUndo2).not.toBe(xAfter400);

    await pressUndo(page);
    await page.waitForTimeout(200);
    const xAfterUndo3 = await xAt();
    expect(xAfterUndo3).not.toBe(xAfterUndo2);
    expect(xAfterUndo3).toBeLessThan(150); // back near the original placed position

    await browser.close();
  });

  test('Redo after Undo restores the moved position', async () => {
    const browser = await chromium.launch({ executablePath: process.env.PW_CHROME, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
    const ctx  = await browser.newContext();
    const page = await ctx.newPage();

    await openAsCreator(page, { appUrl: APP_URL, signalingUrl: SIGNALING_URL });

    const canvas = page.locator('#canvas');
    const box    = await canvas.boundingBox();

    await page.evaluate(() => window.UI.readyMenuTap('d6'));
    await page.waitForTimeout(100);
    await page.mouse.move(box.x + 100, box.y + 100);
    await page.mouse.down();
    await page.mouse.up();
    await page.evaluate(() => window.UI.readyMenuTap('select'));
    await page.waitForTimeout(100);
    await page.mouse.move(box.x + 100, box.y + 100);
    await page.mouse.down();
    await page.mouse.move(box.x + 400, box.y + 400, { steps: 10 });
    await page.mouse.up();

    const xAt = async () => Number(await page.locator('[data-toy-type] > svg').getAttribute('x'));
    const xMoved = await xAt();

    await pressUndo(page);
    await page.waitForTimeout(200);
    expect(await xAt()).not.toBe(xMoved);

    await pressRedo(page);
    await page.waitForTimeout(200);
    expect(await xAt()).toBe(xMoved);

    await browser.close();
  });
});

test.describe('undoing another author’s action', () => {
  test('B undoes A’s latest move; A’s own Undo then reaches A’s earlier move, not the same one again', async () => {
    const browser = await chromium.launch({ executablePath: process.env.PW_CHROME, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
    const pageA = await (await browser.newContext()).newPage();
    const pageB = await (await browser.newContext()).newPage();

    await openCreatorAndJoiner(pageA, pageB, { appUrl: APP_URL, signalingUrl: SIGNALING_URL });
    await waitForPeerCount(pageA, 1);
    await waitForPeerCount(pageB, 1);

    await pageA.evaluate(() => window.App.commitDrawing({
      type: 'rect', x: 100, y: 100, width: 80, height: 80,
      fill: '#5a7ea8', stroke: 'none', 'stroke-width': 1.5, 'corner-r': 0,
    }));
    const rectA = pageA.locator('#drawing-layer rect');
    await expect(pageB.locator('#drawing-layer rect')).toHaveCount(1, { timeout: 5000 });
    const id = await rectA.getAttribute('data-id');
    const rectB = pageB.locator(`#drawing-layer rect[data-id="${id}"]`);

    const moveOnA = (x, y) => pageA.evaluate(([id, x, y]) => {
      window.App.startDrag(id);
      window.App.commitMove(id, x, y);
    }, [id, x, y]);

    await moveOnA(300, 250);
    await expect(rectB).toHaveAttribute('x', '300', { timeout: 5000 });
    await moveOnA(500, 450);
    await expect(rectB).toHaveAttribute('x', '500', { timeout: 5000 });

    const aId = await pageA.evaluate(() => window.App.user.id);
    await pageB.evaluate((ownerId) => window.App.undoFor(ownerId), aId);

    // A's second move is undone on both pages.
    await expect(rectB).toHaveAttribute('x', '300', { timeout: 5000 });
    await expect(pageA.locator(`#drawing-layer rect[data-id="${id}"]`)).toHaveAttribute('x', '300', { timeout: 5000 });

    // Both history panels show A's move as undone, with B's avatar (name in its tooltip).
    const nameB = await pageB.evaluate(() => window.App.user.name);
    for (const page of [pageA, pageB]) {
      await page.evaluate(() => window.UI.openSheet('history'));
      await expect(page.locator('.hist-op.undone .hist-op-sub svg title')).toHaveText(nameB, { timeout: 5000 });
    }

    // A's own Undo reverses A's earlier move, not the undone one again.
    await pressUndo(pageA);

    await expect(rectB).toHaveAttribute('x', '100', { timeout: 5000 });
    await expect(pageA.locator(`#drawing-layer rect[data-id="${id}"]`)).toHaveAttribute('x', '100');

    await browser.close();
  });
});

test.describe('Undo gives up rather than overwrite a peer', () => {
  test('A’s Undo is refused while B’s later move of the same shape stands, and goes through once B undoes it', async () => {
    const browser = await chromium.launch({ executablePath: process.env.PW_CHROME, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
    const pageA = await (await browser.newContext()).newPage();
    const pageB = await (await browser.newContext()).newPage();

    await openCreatorAndJoiner(pageA, pageB, { appUrl: APP_URL, signalingUrl: SIGNALING_URL });
    await waitForPeerCount(pageA, 1);
    await waitForPeerCount(pageB, 1);

    await pageA.evaluate(() => window.App.commitDrawing({
      type: 'rect', x: 100, y: 100, width: 80, height: 80,
      fill: '#5a7ea8', stroke: 'none', 'stroke-width': 1.5, 'corner-r': 0,
    }));
    await expect(pageB.locator('#drawing-layer rect')).toHaveCount(1, { timeout: 5000 });
    const id = await pageA.locator('#drawing-layer rect').getAttribute('data-id');
    const rectA = pageA.locator(`#drawing-layer rect[data-id="${id}"]`);
    const rectB = pageB.locator(`#drawing-layer rect[data-id="${id}"]`);
    const moveTo = (page, x, y) => page.evaluate(([id, x, y]) => {
      window.App.startDrag(id);
      window.App.commitMove(id, x, y);
    }, [id, x, y]);

    await moveTo(pageA, 300, 250);
    await expect(rectB).toHaveAttribute('x', '300', { timeout: 5000 });
    await moveTo(pageB, 500, 450);
    await expect(rectA).toHaveAttribute('x', '500', { timeout: 5000 });

    // A's newest move is covered by B's, so Undo says so and changes nothing.
    await pressUndo(pageA);
    await expect(pageA.locator('#toasts')).toContainText('Undo recent work on this element first.');
    await expect(rectA).toHaveAttribute('x', '500');
    await expect(rectB).toHaveAttribute('x', '500');

    // Once B undoes theirs, A's goes through.
    await pressUndo(pageB);
    await expect(rectA).toHaveAttribute('x', '300', { timeout: 5000 });
    await pressUndo(pageA);
    await expect(rectA).toHaveAttribute('x', '100', { timeout: 5000 });
    await expect(rectB).toHaveAttribute('x', '100', { timeout: 5000 });

    await browser.close();
  });
});
