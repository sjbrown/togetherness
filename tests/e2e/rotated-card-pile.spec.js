/**
 * tests/e2e/rotated-card-pile.spec.js
 *
 * A card turned 90°, gathered into a poker_card_pile and drawn back out is
 * painted where its own geometry says it is, still turned.
 *
 * Run via:  bin/test_e2e.sandbox.sh tests/e2e/rotated-card-pile.spec.js
 */

import { test, expect, chromium } from '@playwright/test';
import { openAsCreator, waitForPeerCount } from './helpers.js';

const APP_URL = process.env.APP_URL || 'http://localhost:3000';
const SIGNALING_URL = process.env.SIGNALING_URL || 'ws://localhost:4444';

const launch = () => chromium.launch({ executablePath: process.env.PW_CHROME, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
const invoke = (page, id, ns, key, params) =>
  page.evaluate(([id, ns, key, params]) => window.App.invokeToyMenuAction(id, ns, key, params), [id, ns, key, params]);

// The card's painted box next to the box its own geometry implies when
// turned about its centre, both in client pixels.
const paintedVsGeom = (page, id) => page.evaluate((id) => {
  const el = document.querySelector(`#toys-layer [data-id="${id}"]`);
  const g = window.App.getBBox(id);
  const m = document.getElementById('toys-layer').getScreenCTM();
  const r = el.getBoundingClientRect();
  const round = (v) => Math.round(v);
  return {
    painted: { cx: round(r.x + r.width / 2), cy: round(r.y + r.height / 2), w: round(r.width), h: round(r.height) },
    geom: {
      cx: round(m.a * (g.x + g.width / 2) + m.e), cy: round(m.d * (g.y + g.height / 2) + m.f),
      w: round(g.height * m.d), h: round(g.width * m.a),   // turned 90°: width and height swap
    },
  };
}, id);

test('a rotated card drawn from a pile lands where its geometry says, still turned', async () => {
  const browser = await launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await openAsCreator(page, { appUrl: APP_URL, signalingUrl: SIGNALING_URL });
  await waitForPeerCount(page, 0);

  const box = await page.locator('#canvas').boundingBox();
  await page.evaluate(() => window.UI.readyMenuTap('poker_deck'));
  await page.waitForTimeout(100);
  await page.mouse.click(box.x + 150, box.y + 250);
  const deck = page.locator('[data-toy-type="poker_deck"]');
  await expect(deck).toHaveCount(1, { timeout: 5000 });
  const onTable = page.locator('#toys-layer > [data-toy-type="single_poker_card"]');
  await invoke(page, await deck.getAttribute('data-id'), 'poker_deck', 'Draw', { num: 3 });
  await expect(onTable).toHaveCount(3, { timeout: 5000 });
  const ids = await onTable.evaluateAll(els => els.map(el => el.dataset.id));
  const turned = ids.at(-1);   // the pile's top card, so Draw takes it first

  await page.evaluate((id) => {
    window.UI.readyMenuTap('select');
    window.App.select(id);
    window.App.nextSelectionMode(id);   // sel-action -> sel-rotate
    const g = window.App.getBBox(id);
    const cx = g.x + g.width / 2, cy = g.y + g.height / 2;
    // Grab the SE corner and carry it a quarter turn round the centre.
    window.App.startRotate(id, 2);
    window.App.commitRotate(id, 2, cx - g.height / 2, cy + g.width / 2);
    window.App.select(null);
  }, turned);
  const turnedEl = page.locator(`#toys-layer [data-id="${turned}"]`);
  await expect(turnedEl).toHaveAttribute('data-rotate', '90');
  const before = await paintedVsGeom(page, turned);
  expect(before.painted).toEqual(before.geom);

  await page.evaluate((ids) => {
    const detail = { toyType: 'poker_card_pile', x: 700, y: 400, initArgs: ids, retval: {} };
    document.dispatchEvent(new CustomEvent('toy:add', { detail }));
  }, ids);
  const pile = page.locator('[data-toy-type="poker_card_pile"]');
  await expect(pile).toHaveCount(1, { timeout: 5000 });
  await expect(onTable).toHaveCount(0);

  await invoke(page, await pile.getAttribute('data-id'), 'poker_card_pile', 'Draw');
  await expect(onTable).toHaveCount(1);
  await expect(onTable).toHaveAttribute('data-id', turned);
  const after = await paintedVsGeom(page, turned);
  expect(after.painted).toEqual(after.geom);
  expect(after.geom.cx).not.toBe(before.geom.cx);   // it really did move

  await browser.close();
});
