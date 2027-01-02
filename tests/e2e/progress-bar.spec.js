/**
 * tests/e2e/progress-bar.spec.js
 *
 * The progress bar in the real app: the radial ±1 spoke, a corner-drag
 * resize laying the bar out again, and a bar turned 90° hiding its name
 * row without drifting off its own geometry.
 *
 * Run via:  bin/test_e2e.sandbox.sh tests/e2e/progress-bar.spec.js
 */

import { test, expect, chromium } from '@playwright/test';
import { openAsCreator, waitForPeerCount } from './helpers.js';

const APP_URL = process.env.APP_URL || 'http://localhost:3000';
const SIGNALING_URL = process.env.SIGNALING_URL || 'ws://localhost:4444';

const launch = () => chromium.launch({ executablePath: process.env.PW_CHROME, args: ['--no-sandbox', '--disable-dev-shm-usage'] });

// Keep in step with ui_radial.js.
const INNER_R = 53;
const OUTER_R = 260;

async function placeBar(page) {
  await openAsCreator(page, { appUrl: APP_URL, signalingUrl: SIGNALING_URL });
  await waitForPeerCount(page, 0);
  await page.evaluate(() => {
    window.UI.readyMenuTap('progress_bar');
    window.App.setToolParam('progress_bar', 'name', 'Hit points');
  });
  await page.waitForTimeout(100);
  const box = await page.locator('#canvas').boundingBox();
  await page.mouse.click(box.x + 400, box.y + 300);
  const bar = page.locator('#toys-layer > [data-toy-type="progress_bar"]');
  await expect(bar).toHaveCount(1, { timeout: 5000 });
  await page.evaluate(() => window.UI.readyMenuTap('select'));
  await page.waitForTimeout(100);
  return { bar, id: await bar.getAttribute('data-id') };
}

const part = (bar, sel) => bar.locator(`:scope > svg ${sel}`);

function at(r, deg) {
  const a = (deg - 90) * Math.PI / 180;
  return { dx: r * Math.cos(a), dy: r * Math.sin(a) };
}

// The toy's painted box next to the box its own geometry implies when
// turned 90° about its centre, in client pixels.
const paintedVsGeom = (page, id) => page.evaluate((id) => {
  const el = document.querySelector(`#toys-layer [data-id="${id}"] > svg .bg`);
  const g = window.App.getBBox(id);
  const m = document.getElementById('toys-layer').getScreenCTM();
  const r = el.getBoundingClientRect();
  const round = (v) => Math.round(v);
  return {
    painted: { cx: round(r.x + r.width / 2), cy: round(r.y + r.height / 2), w: round(r.width), h: round(r.height) },
    geom: {
      cx: round(m.a * (g.x + g.width / 2) + m.e), cy: round(m.d * (g.y + g.height / 2) + m.f),
      w: round(g.height * m.d), h: round(g.width * m.a),
    },
  };
}, id);

test('a placed bar starts full, and the radial −1 segment steps it down', async () => {
  const browser = await launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const { bar } = await placeBar(page);
  await expect(part(bar, '.fill')).toHaveAttribute('x2', '10');
  await expect(part(bar, '.tt_name')).toHaveText('Hit points');

  const b = await bar.boundingBox();
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  await expect(page.locator('#selection_local .bowstring')).toHaveCount(1, { timeout: 3000 });
  const sq = await page.locator('#selection_local .bowstring .actionSquare').boundingBox();
  const square = { x: sq.x + sq.width / 2, y: sq.y + sq.height / 2 };

  // ±1 is the first spoke, in spot 4; −1 is the inner of its two segments.
  const { dx, dy } = at(INNER_R + (OUTER_R - INNER_R) * 0.25, 3 * 45 + 22.5);
  await page.mouse.move(square.x, square.y);
  await page.mouse.down();
  await page.mouse.move(square.x + dx, square.y + dy, { steps: 12 });
  await expect(page.locator('#delight-layer .radial-menu.show')).toHaveCount(1);
  await page.mouse.up();

  await expect(part(bar, '.fill')).toHaveAttribute('x2', '9', { timeout: 3000 });
  await expect(part(bar, '.tspan_value')).toHaveText('9');
  await browser.close();
});

test('a corner-drag stops at 200 × 150 and lays the bar out again', async () => {
  const browser = await launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const { bar, id } = await placeBar(page);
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

  await expect(part(bar, '')).toHaveAttribute('height', '150');
  await expect(part(bar, '.bar')).toHaveAttribute('width', '184');
  await expect(part(bar, '.bar')).toHaveAttribute('height', String(150 - 28 - 4));
  await expect(part(bar, '.value_ink')).toHaveAttribute('height', String(150 - 28 - 4));
  await browser.close();
});

test('a bar turned 90° hides its name row and stays where its geometry says', async () => {
  const browser = await launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const { bar, id } = await placeBar(page);

  await page.evaluate((id) => {
    window.App.select(id);
    window.App.nextSelectionMode(id);
    window.App.nextSelectionMode(id);   // sel-action -> sel-resize -> sel-rotate
    const g = window.App.getBBox(id);
    const cx = g.x + g.width / 2, cy = g.y + g.height / 2;
    window.App.startRotate(id, 2);
    window.App.commitRotate(id, 2, cx - g.height / 2, cy + g.width / 2);
    window.App.select(null);
  }, id);
  await expect(bar).toHaveAttribute('data-rotate', '90');
  const before = await paintedVsGeom(page, id);
  expect(before.painted).toEqual(before.geom);

  await page.evaluate((id) => window.App.commitEdit(id, { show_name: false }), id);
  await expect(part(bar, '.label_row')).toHaveAttribute('display', 'none');
  const after = await paintedVsGeom(page, id);
  expect(after.painted).toEqual(after.geom);
  expect(after.geom.cx).toBe(before.geom.cx);
  expect(after.geom.cy).toBe(before.geom.cy);
  await browser.close();
});
