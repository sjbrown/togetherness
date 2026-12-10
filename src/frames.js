/**
 * frames.js — the animation loop and clock every animated layer shares
 *
 * A painter redraws its layer from elapsed time and returns when it next
 * needs drawing: true for the next frame, a later performance.now() time,
 * or nothing once static. Each runs at most once a frame. A peer's
 * timestamps are only read through an anchor, never against this clock.
 */

const _next = new Set();     // painters due on the next frame
const _timers = new Map();   // painter -> timeout for a later paint
let _rafId = null;

function _frame() {
  _rafId = null;
  const now = performance.now(), due = [..._next];
  _next.clear();
  for (const paint of due) schedule(paint, paint(now), now);
}

function schedule(paint, when, now) {
  clearTimeout(_timers.get(paint));
  _timers.delete(paint);
  if (when === true) {
    _next.add(paint);
    _rafId ??= requestAnimationFrame(_frame);
  } else if (typeof when === 'number') {
    _timers.set(paint, setTimeout(() => animate(paint), Math.max(0, when - now)));
  } else {
    _next.delete(paint);
  }
}

/** Paints on the next frame, then for as long as paint asks. */
export const animate = (paint) => schedule(paint, true);

/** Paints now, then for as long as paint asks. */
export function paintNow(paint) {
  const now = performance.now();
  schedule(paint, paint(now), now);
}

/** Drops every pending paint. For tests: a fake clock loses a requested frame. */
export function stopAll() {
  _timers.forEach((t) => clearTimeout(t));
  _timers.clear();
  _next.clear();
  _rafId = null;
}

/** Pins a peer's timestamp senderT to the local time localT it arrived at. */
export const makeAnchor = (senderT, localT) => ({ senderT, localT });

/** How old a peer's timestamp t is at local time localNow, by its anchor. */
export const anchoredAge = (anchor, localNow) => (t) => (anchor.senderT - t) + (localNow - anchor.localT);

/**
 * When this client first saw each key, kept across rebuilds. A rebuild calls
 * at(key) for each key it keeps, then prune(), which forgets the rest.
 */
export function createSeen(now = () => performance.now()) {
  let seen = new Map(), next = new Map();
  return {
    at(key) {
      const t = next.get(key) ?? seen.get(key) ?? now();
      next.set(key, t);
      return t;
    },
    prune() { seen = next; next = new Map(); },
  };
}
