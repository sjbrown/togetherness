/**
 * tests/e2e/double-click-ping.spec.js
 *
 * A double-click on empty canvas shows the other peer a marker on
 * #awareness, which the sender takes down again after a moment.
 */

import { test, expect, chromium } from '@playwright/test';
import { openCreatorAndJoiner, waitForPeerCount } from './helpers.js';

const APP_URL = process.env.APP_URL || 'http://localhost:3000';
const SIGNALING_URL = process.env.SIGNALING_URL || 'ws://localhost:4444';

test('a double-click pings the peer, and the ping expires', async () => {
  const browser = await chromium.launch({ executablePath: process.env.PW_CHROME, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const page1 = await (await browser.newContext()).newPage();
  const page2 = await (await browser.newContext()).newPage();
  await openCreatorAndJoiner(page1, page2, { appUrl: APP_URL, signalingUrl: SIGNALING_URL });
  await waitForPeerCount(page1, 1);
  await waitForPeerCount(page2, 1);

  const box = await page1.locator('#canvas').boundingBox();
  await page1.mouse.dblclick(box.x + 300, box.y + 250);

  const ping = page2.locator('#awareness .remote-ping');
  await expect(ping).toHaveCount(1, { timeout: 3000 });
  await expect(ping.locator('circle')).toHaveCount(2);
  await expect(ping.locator('circle[fill="none"]')).toHaveAttribute('r', '15');
  await expect(page1.locator('#awareness .remote-ping')).toHaveCount(0);

  await expect(ping).toHaveCount(0, { timeout: 4000 });

  await browser.close();
});
