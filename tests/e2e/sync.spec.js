/**
 * tests/e2e/sync.spec.js
 *
 * End-to-end tests using Playwright.
 * Requires the app + signaling server to be running (handled by docker-compose.test.yml).
 *
 * Run via:  bin/test.sh --e2e
 * or:       docker compose -f docker-compose.test.yml run --rm e2e
 */

import { test, expect, chromium } from '@playwright/test';
import { openAsCreator, joinRoom, openCreatorAndJoiner, waitForPeerCount } from './helpers.js';

const APP_URL = process.env.APP_URL || 'http://localhost:3000';
const SIGNALING_URL = process.env.SIGNALING_URL || 'ws://localhost:4444';


test.describe('two-peer sync', () => {
  test('toys added on peer A appear on peer B', async () => {
    const browser = await chromium.launch({ executablePath: process.env.PW_CHROME, args: ['--no-sandbox','--disable-dev-shm-usage'] });
    const ctx1    = await browser.newContext();
    const ctx2    = await browser.newContext();
    const page1   = await ctx1.newPage();
    const page2   = await ctx2.newPage();

    await openAsCreator(page1, { appUrl: APP_URL, signalingUrl: SIGNALING_URL });
    await waitForPeerCount(page1, 0);
    const room = await page1.evaluate(() => location.hash.slice(1));

    await joinRoom(page2, room, { appUrl: APP_URL, signalingUrl: SIGNALING_URL });

    // Wait for both peers to see each other
    await waitForPeerCount(page1, 1);
    await waitForPeerCount(page2, 1);

    // Sanity check - initially no toys on page2
    await expect(page2.locator('[data-toy-type]')).toHaveCount(0, { timeout: 5000 });

    // Place a d6 on page1
    const canvas = page1.locator('#canvas');
    const box    = await canvas.boundingBox();
    await page1.evaluate(() => window.UI.readyMenuTap('d6'));
    await page1.waitForTimeout(100); // let the UI settle

    await page1.mouse.move(box.x + 100, box.y + 100);
    await page1.mouse.down();
    await page1.mouse.up();

    // Toy should appear on page2
    await expect(page2.locator('[data-toy-type]')).toHaveCount(1, { timeout: 5000 });

    await browser.close();
  });

  test('a rect drawn on peer A appears on peer B, and a move on A reaches B', async () => {
    const browser = await chromium.launch({ executablePath: process.env.PW_CHROME, args: ['--no-sandbox','--disable-dev-shm-usage'] });
    const ctx1    = await browser.newContext();
    const ctx2    = await browser.newContext();
    const page1   = await ctx1.newPage();
    const page2   = await ctx2.newPage();

    await openCreatorAndJoiner(page1, page2, { appUrl: APP_URL, signalingUrl: SIGNALING_URL });
    await waitForPeerCount(page1, 1);
    await waitForPeerCount(page2, 1);

    await expect(page2.locator('#drawing-layer rect')).toHaveCount(0);

    await page1.evaluate(() => window.App.commitDrawing({
      type: 'rect', x: 100, y: 100, width: 80, height: 80,
      fill: '#5a7ea8', stroke: 'none', 'stroke-width': 1.5, 'corner-r': 0,
    }));

    await expect(page2.locator('#drawing-layer rect')).toHaveCount(1, { timeout: 5000 });
    const id = await page1.locator('#drawing-layer rect').getAttribute('data-id');
    await expect(page2.locator(`#drawing-layer rect[data-id="${id}"]`)).toHaveAttribute('x', '100');

    // Move it on A, as a drag commit would.
    await page1.evaluate((id) => {
      window.App.startDrag(id);
      window.App.commitMove(id, 300, 250);
    }, id);

    const rectB = page2.locator(`#drawing-layer rect[data-id="${id}"]`);
    await expect(rectB).toHaveAttribute('x', '300', { timeout: 5000 });
    await expect(rectB).toHaveAttribute('y', '250');

    await browser.close();
  });

  test('a boundary drawn on peer A appears on peer B, and a position set moved on A lands in the same place on B', async () => {
    const browser = await chromium.launch({ executablePath: process.env.PW_CHROME, args: ['--no-sandbox','--disable-dev-shm-usage'] });
    const ctx1    = await browser.newContext();
    const ctx2    = await browser.newContext();
    const page1   = await ctx1.newPage();
    const page2   = await ctx2.newPage();

    await openCreatorAndJoiner(page1, page2, { appUrl: APP_URL, signalingUrl: SIGNALING_URL });
    await waitForPeerCount(page1, 1);
    await waitForPeerCount(page2, 1);

    const layer = '#boun_pos-layer';
    await expect(page2.locator(`${layer} > g`)).toHaveCount(0);

    await page1.evaluate(() => window.App.commitBoundary({ x: 50, y: 60, w: 200, h: 120 }));
    await expect(page2.locator(`${layer} > g[data-bounpos-type="boundary"]`)).toHaveCount(1, { timeout: 5000 });
    const bId = await page1.locator(`${layer} > g[data-bounpos-type="boundary"]`).getAttribute('data-id');
    await expect(page2.locator(`${layer} > g[data-id="${bId}"]`)).toHaveAttribute('transform', 'translate(50, 60)');

    await page1.evaluate(() => window.App.commitPositionSet({ toolName: 'pos-grid-sq', x: 0, y: 300, w: 200, h: 200 }));
    await expect(page2.locator(`${layer} > g[data-bounpos-type="pos-set"]`)).toHaveCount(1, { timeout: 5000 });
    const psId = await page1.locator(`${layer} > g[data-bounpos-type="pos-set"]`).getAttribute('data-id');
    const circlesA = await page1.locator(`${layer} > g[data-id="${psId}"] > circle`).count();
    expect(circlesA).toBeGreaterThan(0);
    await expect(page2.locator(`${layer} > g[data-id="${psId}"] > circle`)).toHaveCount(circlesA);

    // Move it on A, as a drag commit would: one transform on B, circles untouched.
    await page1.evaluate((id) => {
      window.App.startDrag(id);
      window.App.commitMove(id, 400, 250);
    }, psId);

    await expect(page2.locator(`${layer} > g[data-id="${psId}"]`)).toHaveAttribute('transform', 'translate(400, 250)', { timeout: 5000 });
    await expect(page1.locator(`${layer} > g[data-id="${psId}"]`)).toHaveAttribute('transform', 'translate(400, 250)');
    await expect(page2.locator(`${layer} > g[data-id="${psId}"] > circle`)).toHaveCount(circlesA);

    await browser.close();
  });

  test('selecting a toy on peer A shows selection rings on both peers', async () => {
    const browser = await chromium.launch({ executablePath: process.env.PW_CHROME, args: ['--no-sandbox','--disable-dev-shm-usage'] });
    const ctx1    = await browser.newContext();
    const ctx2    = await browser.newContext();
    const page1   = await ctx1.newPage();
    const page2   = await ctx2.newPage();

    await openCreatorAndJoiner(page1, page2, { appUrl: APP_URL, signalingUrl: SIGNALING_URL });

    await waitForPeerCount(page1, 1);
    await waitForPeerCount(page2, 1);

    // Sanity check - initially no toys on page2
    await expect(page2.locator('[data-toy-type]')).toHaveCount(0, { timeout: 5000 });

    // Place a d6 on page1
    const canvas = page1.locator('#canvas');
    const box    = await canvas.boundingBox();
    await page1.evaluate(() => window.UI.readyMenuTap('d6'));
    await page1.waitForTimeout(100);

    await page1.mouse.move(box.x + 100, box.y + 100);
    await page1.mouse.down();
    await page1.mouse.up();

    // Wait for toy to appear on both peers
    await expect(page1.locator('[data-toy-type]')).toHaveCount(1, { timeout: 5000 });
    await expect(page2.locator('[data-toy-type]')).toHaveCount(1, { timeout: 5000 });

    // Select the toy on page1
    await page1.evaluate(() => window.UI.readyMenuTap('select'));
    await page1.waitForTimeout(100);
    await page1.mouse.move(box.x + 100, box.y + 100);
    await page1.mouse.down();
    await page1.mouse.up();
    await page1.waitForTimeout(200); // let awareness propagate

    // page1 should show a local selection ring (solid, class="selRing")
    await expect(
      page1.locator('#selection_local .selRing')
    ).toHaveCount(1, { timeout: 3000 });

    // page2 should show a remote selection ring — the dashed ring is now
    // wrapped in <g class="remote-sel"> (added during soft-lock work).
    await expect(
      page2.locator('#selection_shared .remote-sel')
    ).toHaveCount(1, { timeout: 3000 });

    await browser.close();
  });

  test('toy deleted on peer A disappears on peer B', async () => {
    const browser = await chromium.launch({ executablePath: process.env.PW_CHROME, args: ['--no-sandbox','--disable-dev-shm-usage'] });
    const ctx1    = await browser.newContext();
    const ctx2    = await browser.newContext();
    const page1   = await ctx1.newPage();
    const page2   = await ctx2.newPage();

    await openCreatorAndJoiner(page1, page2, { appUrl: APP_URL, signalingUrl: SIGNALING_URL });

    await waitForPeerCount(page1, 1);

    // Sanity check - initially no toys on page2
    await expect(page2.locator('[data-toy-type]')).toHaveCount(0, { timeout: 5000 });

    // Place a d6 on page1
    const canvas = page1.locator('#canvas');
    const box    = await canvas.boundingBox();

    await page1.evaluate(() => window.UI.readyMenuTap('d6'));
    await page1.waitForTimeout(100); // let the UI settle

    await page1.mouse.move(box.x + 100, box.y + 100);
    await page1.mouse.down();
    await page1.mouse.up();

    await expect(page2.locator('[data-toy-type]')).toHaveCount(1, { timeout: 5000 });

    // Select the toy on page1
    await page1.evaluate(() => window.UI.readyMenuTap('select'));
    await page1.waitForTimeout(100);
    await page1.mouse.move(box.x + 100, box.y + 100);
    await page1.mouse.down();
    await page1.mouse.up();
    await page1.waitForTimeout(200); // let awareness propagate

    // Call deleteSelected
    await page1.evaluate(() => window.UI.deleteSelected());
    await page1.waitForTimeout(100); // let the UI settle

    // This browser should show no more toy
    await expect(page1.locator('[data-toy-type]')).toHaveCount(0, { timeout: 5000 });

    // Other browser should show no more toy
    await expect(page2.locator('[data-toy-type]')).toHaveCount(0, { timeout: 5000 });

    await browser.close();
  });

  // This doesn't reproduce the actual race (the unit tests in
  // tests/unit/tables-authority.test.js do that deterministically, by
  // controlling the order updates are applied in) — a same-machine
  // WebRTC handshake is fast enough that page1's join entry is usually
  // already committed before page2's boot script even runs. What this
  // does check is the wiring: that index.html actually threads isCreator
  // through to ensureJoined, and that the Debug tab renders the resulting
  // joinSequence identically on both peers.
  test('the creator sorts before a joiner in the joinSequence, on both peers', async () => {
    const browser = await chromium.launch({ executablePath: process.env.PW_CHROME, args: ['--no-sandbox','--disable-dev-shm-usage'] });
    const ctx1    = await browser.newContext();
    const ctx2    = await browser.newContext();
    const page1   = await ctx1.newPage();
    const page2   = await ctx2.newPage();

    await openCreatorAndJoiner(page1, page2, { appUrl: APP_URL, signalingUrl: SIGNALING_URL });

    await waitForPeerCount(page1, 1);
    await waitForPeerCount(page2, 1);

    // Open the Debug tab on both peers, which renders the joinSequence as
    // an ordered ladder (debug_panel.js's joinSequenceHTML).
    await page1.evaluate(() => window.UI.openSheet('debug'));
    await page2.evaluate(() => window.UI.openSheet('debug'));

    const readJoinSequence = (page) =>
      page.$$eval('.dbg-join-row .dbg-id', els => els.map(el => el.textContent));

    // Both replicas must converge to the identical order, and the table's
    // creator (page1) — not the joiner (page2) — must be first: bug was
    // the joiner racing ahead of the creator's not-yet-synced entry.
    await expect.poll(() => readJoinSequence(page1)).toHaveLength(2);
    const seq1 = await readJoinSequence(page1);
    const seq2 = await readJoinSequence(page2);
    expect(seq1).toEqual(seq2);

    await expect(page1.locator('.dbg-join-row.me .dbg-join-i')).toHaveText('0');
    await expect(page2.locator('.dbg-join-row.me .dbg-join-i')).toHaveText('1');

    await browser.close();
  });

  test('a checkpoint received mid-session does not duplicate the toys layer', async () => {
    const browser = await chromium.launch({ executablePath: process.env.PW_CHROME, args: ['--no-sandbox','--disable-dev-shm-usage'] });
    const ctx1    = await browser.newContext();
    const ctx2    = await browser.newContext();
    const page1   = await ctx1.newPage();
    const page2   = await ctx2.newPage();

    await openCreatorAndJoiner(page1, page2, { appUrl: APP_URL, signalingUrl: SIGNALING_URL });

    await waitForPeerCount(page1, 1);
    await waitForPeerCount(page2, 1);

    const canvas = page1.locator('#canvas');
    const box    = await canvas.boundingBox();

    // Place a couple of toys.
    await page1.evaluate(() => window.UI.readyMenuTap('d6'));
    await page1.waitForTimeout(100);
    await page1.mouse.move(box.x + 100, box.y + 100);
    await page1.mouse.down();
    await page1.mouse.up();

    await page1.evaluate(() => window.UI.readyMenuTap('d6'));
    await page1.waitForTimeout(100);
    await page1.mouse.move(box.x + 200, box.y + 100);
    await page1.mouse.down();
    await page1.mouse.up();

    await expect(page2.locator('[data-toy-type]')).toHaveCount(2, { timeout: 5000 });

    // More than CHECKPOINT_MIN_OPS (10) moves, so a checkpoint is worth
    // writing.
    await page1.evaluate(() => window.UI.readyMenuTap('select'));
    await page1.waitForTimeout(100);
    let cx = box.x + 100, cy = box.y + 100;
    for (let i = 0; i < 11; i++) {
      const nx = cx + (i % 2 === 0 ? 30 : -30);
      const ny = cy + (i % 2 === 0 ? 10 : -10);
      await page1.mouse.move(cx, cy);
      await page1.mouse.down();
      await page1.mouse.move(nx, ny, { steps: 5 });
      await page1.mouse.up();
      await page1.waitForTimeout(100);
      cx = nx; cy = ny;
    }

    // B should have absorbed all the moves before the checkpoint lands.
    await expect(page2.locator('[data-toy-type]')).toHaveCount(2, { timeout: 5000 });

    await page1.evaluate(() => window.App.maybeCheckpoint('test'));
    await page1.waitForTimeout(300); // let the checkpoint op propagate

    const idsOf = (page) => page.$$eval('#toys-layer > [data-id]', els => els.map(el => el.getAttribute('data-id')).sort());

    await expect.poll(() => idsOf(page2)).toEqual(await idsOf(page1));
    const countA = await page1.$$eval('#toys-layer > [data-id]', els => els.length);
    await expect(page2.locator('#toys-layer > [data-id]')).toHaveCount(countA);

    await browser.close();
  });

  // token_glass is ~70 KB of SVG, so a handful of them puts the toys
  // checkpoint well past an RTCDataChannel's 256 KiB message cap.
  const idsOf = (page) => page.$$eval('#toys-layer > [data-id]', els => els.map(el => el.getAttribute('data-id')).sort());

  async function placeToy(page, box, name, x, y) {
    await page.evaluate((n) => window.UI.readyMenuTap(n), name);
    await page.waitForTimeout(100);
    await page.mouse.move(box.x + x, box.y + y);
    await page.mouse.down();
    await page.mouse.up();
  }

  // Place n glass tokens in a row, then make 11 moves and checkpoint, so one
  // update carries every toy's SVG. Returns the checkpoint content's JSON size.
  async function buildLargeTable(page, n) {
    const box = await page.locator('#canvas').boundingBox();
    for (let i = 0; i < n; i++) await placeToy(page, box, 'token_glass', 60 + i * 60, 100);
    await expect(page.locator('#toys-layer > [data-id]')).toHaveCount(n, { timeout: 15000 });

    await page.evaluate(() => window.UI.readyMenuTap('select'));
    await page.waitForTimeout(100);
    let cx = box.x + 60 + (n - 1) * 60, cy = box.y + 100;
    for (let i = 0; i < 11; i++) {
      const nx = cx + (i % 2 === 0 ? 30 : -30);
      const ny = cy + (i % 2 === 0 ? 10 : -10);
      await page.mouse.move(cx, cy);
      await page.mouse.down();
      await page.mouse.move(nx, ny, { steps: 5 });
      await page.mouse.up();
      await page.waitForTimeout(50);
      cx = nx; cy = ny;
    }
    return page.evaluate(() => {
      const op = window.App.maybeCheckpoint('test').toys;
      if (!op) return 0;
      // The snapshot lives in the content map, not on the op.
      const shown = window.App.getDebugState().ops.ordered.find(o => o.id === op.id);
      return JSON.stringify(shown.mutations).length;
    });
  }

  test('a late joiner syncs a table whose checkpoint exceeds 256 KiB', async () => {
    test.setTimeout(90000);
    const browser = await chromium.launch({ executablePath: process.env.PW_CHROME, args: ['--no-sandbox','--disable-dev-shm-usage'] });
    const page1 = await (await browser.newContext()).newPage();
    const page2 = await (await browser.newContext()).newPage();

    const room = await openAsCreator(page1, { appUrl: APP_URL, signalingUrl: SIGNALING_URL });
    const size = await buildLargeTable(page1, 8);
    console.log(`checkpoint op size: ${size} bytes`);
    expect(size).toBeGreaterThan(256 * 1024);
    const idsA = await idsOf(page1);
    expect(idsA.length).toBe(8);

    await joinRoom(page2, room, { appUrl: APP_URL, signalingUrl: SIGNALING_URL });
    await waitForPeerCount(page2, 1);
    await expect.poll(() => idsOf(page2), { timeout: 30000 }).toEqual(idsA);

    await browser.close();
  });

  test('a live checkpoint over 256 KiB does not stall later updates', async () => {
    test.setTimeout(90000);
    const browser = await chromium.launch({ executablePath: process.env.PW_CHROME, args: ['--no-sandbox','--disable-dev-shm-usage'] });
    const page1 = await (await browser.newContext()).newPage();
    const page2 = await (await browser.newContext()).newPage();

    await openCreatorAndJoiner(page1, page2, { appUrl: APP_URL, signalingUrl: SIGNALING_URL });
    await waitForPeerCount(page1, 1);
    await waitForPeerCount(page2, 1);

    const size = await buildLargeTable(page1, 8);
    console.log(`checkpoint op size: ${size} bytes`);
    expect(size).toBeGreaterThan(256 * 1024);
    await expect.poll(() => idsOf(page2), { timeout: 30000 }).toEqual(await idsOf(page1));

    const box = await page1.locator('#canvas').boundingBox();
    await placeToy(page1, box, 'd6', 300, 300);
    await expect(page1.locator('#toys-layer > [data-id]')).toHaveCount(9, { timeout: 5000 });
    await expect.poll(() => idsOf(page2), { timeout: 30000 }).toEqual(await idsOf(page1));

    await browser.close();
  });

  test('no console errors or warnings on load', async ({ page }) => {
    const messages = [];
    page.on('console', msg => {
      if (msg.type() === 'error' || msg.type() === 'warning') {
        const text = msg.text();
        // WebRTC signaling failures are expected when running isolated
        if (text.includes('WebSocket')) return;
        messages.push(`[${msg.type()}] ${msg.text()}`);
      }
    });

    // The credentials service answers only the origins it lists, and the
    // browser logs a CORS error for any other, so keep the test off the network.
    await page.route('**/tt-turn-credentials.*/**', route => route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' },
      body: JSON.stringify({ iceServers: [{ urls: ['stun:stun.cloudflare.com:3478'] }], ttl: 0, relay: false }),
    }));

    await page.goto('/');
    await page.waitForLoadState('networkidle');

    expect(messages).toEqual([]);
  });
});
