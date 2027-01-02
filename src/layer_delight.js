/**
 * layer_delight.js — the Bowstring Handle, and the delight effects
 *
 * A drag-to-fire control attached to the SE action square of the locally
 * selected toy. Click it for an immediate action; pull it back like a
 * bowstring and release for a charged action.
 *
 * ── Why its own layer ─────────────────────────────────────────────────────
 * overlay.js draws only the resting square, in #selection_local, which it
 * redraws on every selection, ghost or doc change, removing any node it
 * didn't draw. A pull lasts seconds and builds its own nodes, so the live
 * gesture runs in #delight-layer, which overlay.js never touches.
 *
 * ── CSS/JS split ──────────────────────────────────────────────────────────
 * Anything fully known when it starts is CSS: press pop, snap-back, the
 * ring/toy skew loops, sparks. Anything that keeps reading a live value is
 * JS: the spin is a frames.js painter, the string follows pointermove. A
 * live value that must compose with a looping CSS transform rides in a
 * custom property (--drag-x/--drag-y): CSS transform beats the SVG
 * transform attribute.
 *
 * Coordinates: the handle's resting position is canvas-space (so it tracks
 * the toy at any zoom), but the pull physics are screen-space px, so the
 * gesture feels identical regardless of zoom.
 *
 * ── Delight effects ───────────────────────────────────────────────────────
 * #delight-layer's other tenants decorate what the local player did, for
 * that player only. Each is a delight_<name>.js module that listens to App.on
 * signals and exports init(App, svgEl), where it subscribes and injects any
 * <defs> it needs. DELIGHT_EFFECTS lists them; adding or removing one is its
 * module plus a line there.
 */

import { LOCAL_ACTION_FILTER_ID, GLOW_FILTER_ID } from './defs.js';
import { rotatePoint } from './geometry.js';
import * as Radial from './ui_radial.js';
import { animate } from './frames.js';
import * as Plop from './delight_plop.js';
import * as Skid from './delight_skid.js';
import * as Cloudburst from './delight_cloudburst.js';
import * as Clack from './delight_clack.js';
import * as Toy from './delight_toy.js';

const DELIGHT_EFFECTS = [Plop, Skid, Cloudburst, Clack, Toy];

const SVGNS = 'http://www.w3.org/2000/svg';

// ── Tunables ──────────────────────────────────────────────────────────────
// Pull physics, all in SCREEN px (see coordinates note above).
export const MAX_PULL = 200;   // pull distance at which spin stops and the string is thinnest
const CLICK_THRESHOLD = 4;     // total movement under this resolves as a click, not a drag
const MAX_SPIN_DEG_PER_SEC = 4 * 360;
const MAX_STRING_WIDTH = 22;   // matches the handle's own width, so the string reads as continuous
const MIN_STRING_WIDTH = 0.75;
const SNAP_SPEEDUP = 1.6;
const SNAP_EASE = [0.34, 1.56, 0.64, 1];   // snap-back cubic-bezier; the radial menu's arrow follows it too
const DELIGHT_TRANSLATE_SCALE = 0.05;
export const ACTION_SQUARE_SIDE = 22; // px; the handle rect and its resting square
const HANDLE_HALF = ACTION_SQUARE_SIDE / 2;

// Charge indicators, drawn on #selection_local from getBowstringState().
const CHARGE_FADE_MS = 500;        // toy clone fades in over this, then holds
const CHARGE_RADIUS_RATIO = 0.10;  // circle radius as a fraction of pull distance
export const MAX_CHARGE_RADIUS = 50; // screen px, hard cap
const BOWSTRING_BROADCAST_MS = 50;    // awareness update throttle while pulling

// ── Pure math (unit-tested; no DOM) ───────────────────────────────────────

/** Spin speed in deg/sec: fastest at the origin, stopped at MAX_PULL. */
export function spinSpeedFor(dist) {
  const t = Math.min(Math.max(dist, 0) / MAX_PULL, 1);
  return MAX_SPIN_DEG_PER_SEC * (1 - t);
}

/** String stroke-width: tapers from the handle's width down to a thread. */
export function stringWidthFor(dist) {
  const t = Math.min(Math.max(dist, 0) / MAX_PULL, 1);
  return MAX_STRING_WIDTH - t * (MAX_STRING_WIDTH - MIN_STRING_WIDTH);
}

/**
 * Wobble amplitude. Zero until 60% of MAX_PULL — a fat string near the
 * origin shouldn't shake — then scales in with smoothed pointer velocity.
 */
export function wobbleAmpFor(dist, velocity) {
  const t = Math.min(Math.max(dist, 0) / MAX_PULL, 1);
  const thinFactor = Math.max(0, (t - 0.6) / 0.4);
  return Math.min(velocity * 4.5, 14) * thinFactor;
}

/** Charge-clone opacity: fades 0 -> 1 over CHARGE_FADE_MS, then holds. */
export function chargeOpacityFor(heldMs) {
  return Math.min(Math.max(heldMs, 0) / CHARGE_FADE_MS, 1);
}

/**
 * Charge-circle radius in screen px: a quarter of the pull distance,
 * hard-capped so a very long pull can't grow it without bound.
 */
export function chargeRadiusFor(pull) {
  return Math.min(Math.max(pull, 0) * CHARGE_RADIUS_RATIO, MAX_CHARGE_RADIUS);
}

/** Snap-back duration in ms — longer the further it was pulled, then sped up. */
export function snapDurationFor(fromDist) {
  return (260 + Math.min(fromDist, MAX_PULL * 1.4) * 1.2) / SNAP_SPEEDUP;
}

/**
 * The string's `d`. A straight L below the wobble threshold, otherwise a
 * quadratic whose control point is pushed along the unit perpendicular to
 * the pull direction. Origin and tip are both in canvas space.
 */
export function stringPathD(origin, x, y, wobble) {
  const dx = x - origin.x, dy = y - origin.y;
  const dist = Math.hypot(dx, dy);
  if (!wobble || dist < 0.5) return `M${origin.x} ${origin.y} L${x} ${y}`;
  const midX = (origin.x + x) / 2, midY = (origin.y + y) / 2;
  const nx = -dy / dist, ny = dx / dist;
  return `M${origin.x} ${origin.y} Q${midX + nx * wobble} ${midY + ny * wobble} ${x} ${y}`;
}

// ── Module state ──────────────────────────────────────────────────────────

let App = null;
let _layerEl = null;   // #delight-layer <g> — never touched by Overlay.render()
let _svgEl = null;
let _active = null;    // the in-flight gesture, or null when idle

export function init(appBus, svgElement) {
  App = appBus;
  _svgEl = svgElement;
  _layerEl = svgElement.querySelector('#delight-layer');
  if (!_layerEl) {
    throw new Error("delight.init: '#delight-layer' not found in SVG document — malformed template?");
  }
  for (const effect of DELIGHT_EFFECTS) effect.init(appBus, svgElement);
}

/**
 * The live gesture's state, or null when idle: overlay.js reads it to draw
 * the charge. Never in the doc.
 *   pull   — screen px from the origin
 *   t      — pull normalized to 0..1 against MAX_PULL
 *   heldMs — ms since pointerdown; it advances with no pointer event, so
 *            overlay.js repaints the charge every frame
 *   direction — the pull's angle, degrees from +x, clockwise on screen;
 *            45 with no pull (delight_toy.js's pullOf)
 *   pick   — the key of the radial spoke under the pointer, or null
 */
export function getBowstringState() {
  if (!_active) return null;
  const { elId, origin, current, scale, startTime, radial } = _active;
  const pull = Math.hypot(current.x - origin.x, current.y - origin.y) * scale;
  return {
    elId,
    origin,
    pull,
    t: Math.min(pull / MAX_PULL, 1),
    heldMs: performance.now() - startTime,
    direction: Toy.pullOf((current.x - origin.x) * scale, (current.y - origin.y) * scale).direction,
    pick: radial?.pick?.spoke.key ?? null,
  };
}

function el(tag, attrs) {
  const node = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  return node;
}

/**
 * The handle's resting anchor: whichever ring corner, after the toy's
 * rotation, lies furthest along the screen's south-east diagonal. Near-ties
 * (within SE_EPS) go to the corner lower on screen.
 */
export function bowstringOrigin(geo, rot = null) {
  const l = geo.x - PAD, t = geo.y - PAD;
  const r = geo.x + geo.width + PAD, b = geo.y + geo.height + PAD;
  let best = null;
  for (const c of [{ x: l, y: t }, { x: r, y: t }, { x: r, y: b }, { x: l, y: b }]) {
    const p = rotatePoint(c, rot);
    if (!best) { best = p; continue; }
    const d = (p.x + p.y) - (best.x + best.y);
    if (d > SE_EPS || (Math.abs(d) <= SE_EPS && p.y > best.y)) best = p;
  }
  return best;
}
const SE_EPS = 1e-6;
const PAD = 6; // keep in step with overlay.js's PAD

// ── Gesture ───────────────────────────────────────────────────────────────

/**
 * Begin a bowstring gesture on elId. Called (through App.startBowstring)
 * for a press on the resting square, overlay.js's [data-handle="bowstring"].
 * Takes over the pointer entirely: canvas.js must not also start a
 * move/select gesture for this pointer.
 */
export function startBowstring(elId, e, stageEl) {
  if (_active) return false;
  const geo = App.getBBox(elId);
  if (!geo) return false;

  const scale = App.getViewScale();
  const rot = App.getRotation?.(elId) ?? null;
  const origin = bowstringOrigin(geo, rot);

  const chrome = buildChrome(origin, scale);
  const toyEl = _svgEl.querySelector(`[data-id="${elId}"]`);
  // Built now, under the chrome, but only shown once the pointer passes
  // CLICK_THRESHOLD, so a tap never flashes it.
  const menu = App.getRadialMenu?.(elId);
  const radial = menu ? Radial.open(_layerEl, { spokes: menu.spokes, origin, scale, paint: menu.paint }) : null;

  _active = {
    elId, origin, scale, stageEl,
    startTime: performance.now(),
    pointerId: e.pointerId,
    startClientX: e.clientX, startClientY: e.clientY,
    moved: 0,
    current: { x: origin.x, y: origin.y },
    angle: 0,
    velocity: 0,
    wobblePhase: 0,
    lastMove: null,
    lastSpinTime: null,
    spinning: true,
    radial,
    ...chrome,
    ...spawnDelights(toyEl, rot),
  };

  setPressed(true);
  // Announce immediately, before any movement, so peers start their fade at
  // the same moment the local one starts rather than on first pointermove.
  broadcastCharge(true);
  App.requestOverlayRender();
  animate(spinStep);
  return true;
}

function buildChrome(origin, scale) {
  const group = el('g', { class: 'actionColorGroup', filter: `url(#${LOCAL_ACTION_FILTER_ID})` });

  const string = el('path', {
    class: 'bowstring-string',
    d: `M${origin.x} ${origin.y} L${origin.x} ${origin.y}`,
    fill: 'none', stroke: '#e8e8e8', 'stroke-linecap': 'round',
    'stroke-width': 0, opacity: 0,
  });

  const handle = el('g', { class: 'handleGroup', transform: `translate(${origin.x} ${origin.y})` });
  const visual = el('g', { class: 'handleVisual' });
  const side = HANDLE_HALF * 2 / scale;
  visual.appendChild(el('rect', {
    x: -side / 2, y: -side / 2, width: side, height: side, rx: side * 0.25,
    fill: 'white', filter: `url(#${GLOW_FILTER_ID})`,
  }));
  // Three spokes 120° apart — the same asterisk the resting SE square draws.
  const len = side * 0.32;
  const sw = Math.max(1.5 / scale, side * 0.09);
  for (const deg of [90, 210, 330]) {
    const rad = deg * Math.PI / 180;
    const dx = Math.cos(rad) * len, dy = Math.sin(rad) * len;
    visual.appendChild(el('line', {
      x1: -dx, y1: -dy, x2: dx, y2: dy,
      stroke: '#2a2a2a', 'stroke-width': sw, 'stroke-linecap': 'round',
    }));
  }
  handle.appendChild(visual);

  group.appendChild(el('circle', { class: 'originMarker', cx: origin.x, cy: origin.y, r: 2 / scale, fill: '#555' }));
  group.appendChild(string);
  group.appendChild(handle);
  _layerEl.appendChild(group);

  return { group, string, handle, visual };
}

/**
 * Clone the toy and its selection ring as "delight" echoes: CSS skew loops,
 * fed the pull parallax by updateParallax.
 *
 * rot ({ deg, cx, cy } or null) is applied via a wrapping <g>, never as a
 * transform on the delight nodes themselves: each already carries a CSS
 * transform (the skew loop), and CSS transform silently overrides any SVG
 * transform ATTRIBUTE on the same element.
 */
function spawnDelights(toyEl, rot) {
  const ringDelight0 = el('g', { class: 'selRing-delight-0' });
  const ringDelight1 = el('g', { class: 'selRing-delight-1' });
  ringDelight0.style.opacity = '0.25';
  ringDelight1.style.opacity = '0.6';

  let toyDelight = null;
  const toySvgEl = toyEl?.querySelector('svg');
  if (toySvgEl) {
    // Deep clone keeps the toy's own x/y/width/height/viewBox, so it lands
    // in exactly the same place with no extra positioning math. Text is
    // stripped so labels don't double up; defs/script are dead weight, and
    // any url(#...) inside still resolves against the original's defs since
    // SVG id lookup is document-global (safe here: the clone's lifetime is
    // strictly inside the handle-held lifetime). It clones the toy's own
    // <svg>, not the outer <g> the toy's rotation actually lives on — rot
    // has to be carried over separately, below.
    toyDelight = toySvgEl.cloneNode(true);
    toyDelight.removeAttribute('id');
    toyDelight.classList.add('toy-delight');
    toyDelight.querySelectorAll('text, tspan, defs, script').forEach(n => n.remove());
    toyDelight.querySelectorAll('[id]').forEach(n => n.removeAttribute('id'));
  }

  const delightGroup = rot ? el('g', { transform: `rotate(${rot.deg} ${rot.cx} ${rot.cy})` }) : null;
  const host = delightGroup ?? _layerEl;
  if (toyDelight) host.appendChild(toyDelight);
  host.appendChild(ringDelight0);
  host.appendChild(ringDelight1);
  if (delightGroup) _layerEl.appendChild(delightGroup);

  return { ringDelight0, ringDelight1, toyDelight, delightGroup };
}

function setPressed(isPressed) {
  if (_active) _active.visual.style.transform = isPressed ? 'scale(0.86)' : 'scale(1)';
}

/**
 * translate() and rotate() are always written together as one string.
 * Position updates (pointermove) and spin updates (rAF) both land here and
 * both read the same current/angle state, so neither clobbers the other.
 */
function applyHandleTransform() {
  const { handle, current, angle } = _active;
  handle.setAttribute('transform', `translate(${current.x} ${current.y}) rotate(${angle})`);
}

function spinStep(now) {
  if (!_active?.spinning) return false;
  if (_active.lastSpinTime === null) _active.lastSpinTime = now;
  const dt = (now - _active.lastSpinTime) / 1000;
  _active.lastSpinTime = now;

  const { current, origin, scale } = _active;
  const dist = Math.hypot(current.x - origin.x, current.y - origin.y) * scale;
  _active.angle = (_active.angle + spinSpeedFor(dist) * dt) % 360;
  applyHandleTransform();
  return true;
}

/** Called from canvas.js on every pointermove while a bowstring is in flight. */
export function moveBowstring(e, canvasPoint) {
  if (!_active || e.pointerId !== _active.pointerId) return;
  const a = _active;

  a.moved = Math.max(a.moved, Math.hypot(e.clientX - a.startClientX, e.clientY - a.startClientY));

  // Smoothed screen-space velocity — the string's wobble reads pointer
  // speed, not just position, so a fast flick near max pull visibly shakes.
  const now = performance.now();
  if (a.lastMove) {
    const dt = Math.max(now - a.lastMove.t, 1);
    const inst = Math.hypot(e.clientX - a.lastMove.x, e.clientY - a.lastMove.y) / dt;
    a.velocity = a.velocity * 0.6 + inst * 0.4;
  }
  a.lastMove = { x: e.clientX, y: e.clientY, t: now };

  a.current.x = canvasPoint.x;
  a.current.y = canvasPoint.y;
  applyHandleTransform();
  updateString();
  updateParallax();
  updateRadial();
  broadcastCharge();
}

function updateRadial() {
  const { radial, moved, origin, current, scale } = _active;
  if (!radial || moved < CLICK_THRESHOLD) return;
  Radial.show(radial);
  Radial.setPick(radial, Radial.pickAt(radial.spokes, (current.x - origin.x) * scale, (current.y - origin.y) * scale));
}

/**
 * Push the pull to peers, throttled, on pointermove only: each receiver
 * times the fade itself, so a still pointer sends nothing.
 */
function broadcastCharge(force = false) {
  if (!_active) return;
  const now = performance.now();
  if (!force && now - (_active.lastBroadcast ?? -Infinity) < BOWSTRING_BROADCAST_MS) return;
  _active.lastBroadcast = now;
  const { origin, current, scale, elId } = _active;
  App.broadcastBowstring({
    elId,
    pull: Math.hypot(current.x - origin.x, current.y - origin.y) * scale,
  });
}

function updateString() {
  const a = _active;
  const { origin, current, string, scale } = a;
  const dxc = current.x - origin.x, dyc = current.y - origin.y;
  const distScreen = Math.hypot(dxc, dyc) * scale;

  if (distScreen < 0.5) { string.setAttribute('opacity', '0'); return; }

  string.setAttribute('stroke-width', (stringWidthFor(distScreen) / scale).toFixed(3));
  string.setAttribute('opacity', '1');

  const amp = wobbleAmpFor(distScreen, a.velocity);
  if (amp < 0.15) {
    string.setAttribute('d', stringPathD(origin, current.x, current.y, 0));
    return;
  }
  a.wobblePhase += 0.9 + a.velocity * 0.3;
  const wobble = (Math.sin(a.wobblePhase) * amp) / scale;
  string.setAttribute('d', stringPathD(origin, current.x, current.y, wobble));
}

/**
 * Feed the pull offset to the delight clones' keyframes as --drag-x/--drag-y.
 * delight-0 parallaxes at 2x delight-1, and both stay small: enough drift
 * to read as alive, not enough to look dragged along.
 */
function updateParallax() {
  const { origin, current, ringDelight0, ringDelight1, toyDelight } = _active;
  const dx = (current.x - origin.x) * DELIGHT_TRANSLATE_SCALE;
  const dy = (current.y - origin.y) * DELIGHT_TRANSLATE_SCALE;
  for (const [node, mult] of [[ringDelight1, 1], [toyDelight, 1], [ringDelight0, 2]]) {
    if (!node) continue;
    node.style.setProperty('--drag-x', `${dx * mult}px`);
    node.style.setProperty('--drag-y', `${dy * mult}px`);
  }
}

/**
 * Called from canvas.js on pointerup/pointercancel. Fires the action now,
 * for a pull as for a tap; a pull's handle snaps back afterwards. True if
 * this ended the gesture.
 */
export function endBowstring(e) {
  if (!_active || (e && e.pointerId !== _active.pointerId)) return false;
  const a = _active;

  // Release effects cut instantly rather than easing out — deliberate: the
  // character of the piece is "cut the moment you let go".
  a.spinning = false;
  destroyDelights();

  if (a.moved < CLICK_THRESHOLD) {
    if (a.radial) Radial.close(a.radial);
    fireClickPop();
    resetHandleInstant();
    teardown();
    App.fireBowstring(a.elId, { charged: false, pull: 0 });
    return true;
  }

  setPressed(false);
  const pull = Math.hypot(a.current.x - a.origin.x, a.current.y - a.origin.y) * a.scale;
  const { direction } = Toy.pullOf((a.current.x - a.origin.x) * a.scale, (a.current.y - a.origin.y) * a.scale);
  // A release on a spoke fires that spoke's action; anywhere else fires
  // the default action, as a charged pull.
  const pick = a.radial?.pick ?? null;
  const target = pick ? { namespace: pick.spoke.namespace, key: pick.spoke.key, params: pick.params } : {};
  if (pick) {
    Radial.launchChosen(a.radial, _layerEl, { ...a.current }, snapDurationFor(pull), Radial.cubicBezier(...SNAP_EASE));
  }
  if (a.radial) Radial.close(a.radial);
  // Fired at release: waiting for the snap-back left a toy's own animation
  // with nothing to play for its length.
  App.fireBowstring(a.elId, { charged: true, pull, direction, ...target });
  snapBack(pull, teardown);
  return true;
}

function fireClickPop() {
  const visual = _active.visual;
  if (typeof visual.animate !== 'function') { visual.style.transform = 'scale(1)'; return; }
  const anim = visual.animate(
    [{ transform: 'scale(0.86)' }, { transform: 'scale(1.16)' }, { transform: 'scale(1)' }],
    { duration: 220, easing: 'cubic-bezier(.34,1.56,.64,1)' },
  );
  anim.onfinish = () => { visual.style.transform = 'scale(1)'; };
}

function resetHandleInstant() {
  const a = _active;
  a.current.x = a.origin.x; a.current.y = a.origin.y; a.angle = 0;
  applyHandleTransform();
  a.string.setAttribute('opacity', '0');
  a.string.setAttribute('stroke-width', '0');
}

/**
 * A CSS transition back to the origin, timed by how far it was pulled. The
 * string doesn't follow the handle in flight; it fades over 150ms.
 */
function snapBack(pull, done) {
  const a = _active;
  const duration = snapDurationFor(pull);
  a.handle.style.transition = `transform ${duration}ms cubic-bezier(${SNAP_EASE.join(', ')})`;
  a.string.style.transition = 'opacity 150ms ease-out, stroke-width 150ms ease-out';

  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    spawnSparks(a.origin.x, a.origin.y, a.scale);
    done();
  };

  a.handle.addEventListener('transitionend', function onSnapDone(ev) {
    if (ev.propertyName !== 'transform') return;
    a.handle.removeEventListener('transitionend', onSnapDone);
    finish();
  });
  // Safety net: transitionend never fires if the element is detached or the
  // transition is a no-op, and we must not leak the gesture if so.
  setTimeout(finish, duration + 120);

  // Defer the target change one frame so the browser registers the current
  // transform as the transition's start point first.
  requestAnimationFrame(() => {
    if (_active !== a) return;
    resetHandleInstant();
  });
}

function destroyDelights() {
  for (const k of ['ringDelight0', 'ringDelight1', 'toyDelight']) {
    const node = _active?.[k];
    if (node) { node.remove(); _active[k] = null; }
  }
  // The rotated wrapper (see spawnDelights) is otherwise left behind empty
  // once its children are gone.
  if (_active?.delightGroup) { _active.delightGroup.remove(); _active.delightGroup = null; }
}

function teardown() {
  if (!_active) return;
  destroyDelights();
  _active.group.remove();
  _active = null;
  App.broadcastBowstring(null);
}

/** CSS sparks with randomized custom properties; each removes itself when done. */
export function spawnSparks(x, y, scale = 1) {
  const count = 10;
  for (let i = 0; i < count; i++) {
    const angle = (Math.PI * 2 * i) / count + Math.random() * 0.4;
    const dist = 18 + Math.random() * 22;
    const spark = el('circle', {
      cx: x, cy: y, r: (1.6 + Math.random() * 1.4) / scale,
      fill: '#ffd76a', filter: `url(#${GLOW_FILTER_ID})`,
    });
    spark.classList.add('spark');
    spark.style.setProperty('--tx', `${(Math.cos(angle) * dist) / scale}px`);
    spark.style.setProperty('--ty', `${(Math.sin(angle) * dist) / scale}px`);
    spark.style.setProperty('--spark-duration', `${420 + Math.random() * 180}ms`);
    spark.addEventListener('animationend', () => spark.remove());
    _layerEl.appendChild(spark);
  }
}
