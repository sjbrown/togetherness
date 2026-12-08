/**
 * frames.js — one animation loop and one clock for every animated layer
 *
 * A painter redraws its layer from elapsed time and returns when it next
 * needs drawing: true for the next frame, a time on `now`'s clock for a
 * later one, or nothing when it is static. Each painter runs at most once a
 * frame, and the loop stops when none is waiting.
 *
 * `now` is performance.now(). A peer's timestamps are on its own clock, so
 * they are only compared to each other, through an anchor.
 */

const _next = new Set();     // painters due on the next frame
const _timers = new Map();   // painter -> timeout for a later paint
let _rafId = null;

const _raf = (fn) => (globalThis.requestAnimationFrame ?? ((f) => setTimeout(f, 16)))(fn);

function _frame() {
  _rafId = null;
  const now = performance.now();
  const due = [..._next];
  _next.clear();
  for (const paint of due) schedule(paint, paint(now), now);
}

/** Queues paint for when its last result asked. */
function schedule(paint, when, now) {
  clearTimeout(_timers.get(paint));
  _timers.delete(paint);
  if (when === true) {
    _next.add(paint);
    if (_rafId === null) _rafId = _raf(_frame);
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
  for (const t of _timers.values()) clearTimeout(t);
  _timers.clear();
  _next.clear();
  _rafId = null;
}

/**
 * Pins a peer's timestamp senderT to local time localT, the moment it
 * arrived. anchoredAge(anchor, localNow)(t) is then how old the peer's
 * timestamp t is, without comparing the two clocks.
 */
export const makeAnchor = (senderT, localT) => ({ senderT, localT });

export function anchoredAge(anchor, localNow) {
  return (t) => (anchor.senderT - t) + (localNow - anchor.localT);
}

/**
 * When this client first saw each key, kept across rebuilds. A rebuild
 * calls at(key) for every key it keeps, then prune(); a key it skipped is
 * forgotten, and is new again if it comes back.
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
