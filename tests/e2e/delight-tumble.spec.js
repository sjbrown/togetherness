/**
 * tests/e2e/delight-tumble.spec.js
 *
 * Rolling a d20 sends toy:action and tumbles a 3D die over it, for the
 * rolling player only; the peer just sees the new number.
 */

import { test, expect, chromium } from '@playwright/test';
import { openAsCreator, joinRoom, waitForPeerCount } from './helpers.js';

const APP_URL = process.env.APP_URL || 'http://localhost:3000';
const SIGNALING_URL = process.env.SIGNALING_URL || 'ws://localhost:4444';

test('double-clicking a d20 tumbles it locally, then shows the rolled number', async () => {
  const browser = await chromium.launch({ executablePath: process.env.PW_CHROME, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const page1 = await (await browser.newContext()).newPage();
  const page2 = await (await browser.newContext()).newPage();

  await openAsCreator(page1, { appUrl: APP_URL, signalingUrl: SIGNALING_URL });
  await waitForPeerCount(page1, 0);
  const room = await page1.evaluate(() => location.hash.slice(1));
  await joinRoom(page2, room, { appUrl: APP_URL, signalingUrl: SIGNALING_URL });
  await waitForPeerCount(page1, 1);
  await waitForPeerCount(page2, 1);

  const box = await page1.locator('#canvas').boundingBox();
  await page1.evaluate(() => window.UI.readyMenuTap('polyhedron'));
  await page1.mouse.click(box.x + 300, box.y + 250);
  const toy = page1.locator('#toys-layer [data-num-faces="20"]');
  await expect(toy).toHaveCount(1, { timeout: 5000 });
  await expect(page2.locator('#toys-layer [data-num-faces="20"]')).toHaveCount(1, { timeout: 5000 });
  await expect(page1.locator('#delight-layer > *')).toHaveCount(0, { timeout: 5000 });
  const id = await toy.getAttribute('data-id');

  for (const page of [page1, page2]) {
    await page.evaluate(() => {
      window.__tumbles = 0;
      window.__actions = [];
      window.App.on('toy:action', (d) => window.__actions.push(d));
      new MutationObserver((ms) => {
        for (const m of ms) for (const n of m.addedNodes) if (n.classList?.contains('delight-tumble')) window.__tumbles++;
      }).observe(document.querySelector('#delight-layer'), { childList: true });
    });
  }

  await page1.evaluate(() => window.UI.readyMenuTap('select'));
  await page1.mouse.dblclick(box.x + 300, box.y + 250);
  await expect.poll(() => page1.evaluate(() => window.__tumbles)).toBe(1);
  expect(await page1.evaluate(() => window.__actions)).toEqual([{ ids: [id], namespace: 'polyhedron', key: 'Roll' }]);

  await expect(page1.locator('#delight-layer .delight-tumble')).toHaveCount(0, { timeout: 5000 });
  await expect(toy).toHaveCSS('opacity', '1');
  const value = await toy.locator('tspan.value').textContent();
  await expect(page2.locator('#toys-layer tspan.value')).toHaveText(value, { timeout: 5000 });
  expect(await page2.evaluate(() => [window.__tumbles, window.__actions.length])).toEqual([0, 0]);

  await browser.close();
});
