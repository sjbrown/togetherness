/**
 * delight_toy.js — a toy's own delight animations, played on copies of it
 *
 * A toy namespace's `animations` maps a context ('*' or 'menu:<key>') to
 * init / hold / down functions (TOY_ANIMATIONS.md). Each press on a toy's
 * action square, and each action that lands, gets a stage in #delight-layer:
 * copies of the toy that the functions pose, never the toy itself.
 *
 * Driven by App's toy:action:* signals (see App.on):
 *   toy:action:press   { pressId, id, namespace, key, pull } → init, then
 *                      hold every frame, reading pull() for the live
 *                      { direction, intensity, t, pick }
 *   toy:action:release { pressId, direction, intensity }
 *   toy:action:before  { ids, namespace, key } → a copy of each toy as it is
 *   toy:action:done    { ids, namespace, key, how, charged, direction,
 *                      intensity, t, params } → down, starting on that copy
 *   toy:action:fail    { ids }
 *   toy:gone, toy:move:press → those toys' stages end
 *
 * Local only. Nothing here reaches the doc or awareness:
 *   - stages live in #delight-layer; the real toy is hidden by a rule in a
 *     page <style>, keyed on its data-id, never by touching it;
 *   - every call into a toy's animation code runs under a tripwire on
 *     #toys-layer. A write there disables that toy type's animations and
 *     asks App to re-project the layer from the doc;
 *   - every way a stage ends goes through endStage(), which removes its
 *     nodes and its hide rule.
 */

import { getAnimations, resolveRotation } from './layer_toys.js';
import { relativeMatrix, releaseDeform, releaseMs, scaleFor } from './delight_plop.js';
import { spawnPuff } from './delight_puff.js';
import { cubicBezier } from './ui_radial.js';
import { animate } from './frames.js';

const SVGNS = 'http://www.w3.org/2000/svg';

export const NO_PULL_DIRECTION = 45;   // from a toy's centre to its action square
export const MAX_DOWN_MS = 2000;
export const RELEASE_SLACK_MS = 1500;  // a released press waits this long for its down
export const PRESS_CLASS = 'toy-animates';   // on the canvas while a toy animates its own press

const EASE = {
  out:   cubicBezier(0.2, 0.7, 0.3, 1),
  in:    cubicBezier(0.55, 0, 0.9, 0.45),
  inOut: cubicBezier(0.6, 0, 0.4, 1),
  back:  cubicBezier(0.34, 1.56, 0.64, 1),
};
const SPRING = { releaseDeform, releaseMs, scaleFor };

let App = null;
let _svgEl = null, _toysLayer = null, _layerEl = null, _styleEl = null;
let _observer = null;
let _unsubscribe = [];
const _stages = new Map();     // toy id -> stage
const _pending = new Map();    // toy id -> { down, before } between before and done
const _disabled = new Set();   // toy types the tripwire switched off
const _logged = new Set();     // `${toyType}:${phase}` errors already logged

export function init(appBus, svgElement) {
  teardownAll();
  App = appBus;
  _svgEl = svgElement;
  _toysLayer = svgElement.querySelector('#toys-layer');
  _layerEl = svgElement.querySelector('#delight-layer');
  if (!_layerEl) throw new Error("delight_toy.init: '#delight-layer' not found");
  _styleEl?.remove();
  _styleEl = document.createElement('style');
  _styleEl.id = 'toy-animation-hide-rules';
  document.head.appendChild(_styleEl);
  _observer?.disconnect();
  _observer = new MutationObserver(() => {});
  if (_toysLayer) _observer.observe(_toysLayer, { attributes: true, childList: true, subtree: true, characterData: true });
  _disabled.clear();
  for (const off of _unsubscribe) off();
  const toyEl = (id) => _toysLayer?.querySelector(`[data-id="${id}"]`) ?? null;
  _unsubscribe = [
    App.on('toy:action:press', ({ pressId, id, namespace, key, pull }) => press(pressId, toyEl(id), { namespace, key }, pull)),
    App.on('toy:action:release', ({ pressId, direction, intensity }) => release(pressId, { direction, intensity })),
    App.on('toy:action:before', ({ ids, namespace, key }) => { for (const id of ids) before(toyEl(id), { namespace, key }); }),
    App.on('toy:action:done', ({ ids, ...info }) => { for (const id of ids) done(toyEl(id), info); }),
    App.on('toy:action:fail', ({ ids }) => { for (const id of ids) { _pending.delete(id); endFor(id); } }),
    App.on('toy:gone', ({ toys }) => { for (const { id } of toys) endFor(id); }),
    App.on('toy:move:press', ({ moves }) => { for (const { id } of moves) endFor(id); }),
  ];
  on(document, 'visibilitychange', () => { if (document.hidden) teardownAll(); });
  on(window, 'pagehide', () => teardownAll());
}

// Listeners on document and window, replaced on each init.
function on(target, type, fn) {
  target.addEventListener(type, fn);
  _unsubscribe.push(() => target.removeEventListener(type, fn));
}

/** direction (degrees from +x, clockwise on screen) and intensity (screen px) of a pull. */
export function pullOf(dxScreen, dyScreen) {
  const intensity = Math.hypot(dxScreen, dyScreen);
  if (intensity < 0.5) return { direction: NO_PULL_DIRECTION, intensity: 0 };
  return { direction: Math.atan2(dyScreen, dxScreen) * 180 / Math.PI, intensity };
}

function reducedMotion() {
  return globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
}
const blocked = (toyEl) => !toyEl || reducedMotion() || _disabled.has(toyEl.getAttribute('data-toy-type'));

// ── Stages ────────────────────────────────────────────────────────────────

function el(tag, attrs, parent) {
  const n = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (parent) parent.appendChild(n);
  return n;
}

function viewBoxOf(svg) {
  const vb = (svg.getAttribute('viewBox') ?? '').trim().split(/[\s,]+/).map(Number);
  if (vb.length === 4 && vb.every(Number.isFinite)) return { x: vb[0], y: vb[1], width: vb[2], height: vb[3] };
  return { x: 0, y: 0, width: parseFloat(svg.getAttribute('width')) || 0, height: parseFloat(svg.getAttribute('height')) || 0 };
}

// The toy's <svg>, copied to draw 1:1 in its own viewBox units. Ids go, so
// nothing finds it by id; its url(#…) refs still reach the real toy's defs.
function copyOf(toyEl) {
  const svg = toyEl.querySelector(':scope > svg');
  const vb = viewBoxOf(svg);
  const copy = svg.cloneNode(true);
  copy.querySelectorAll('script, defs').forEach(n => n.remove());
  copy.removeAttribute('id');
  copy.querySelectorAll('[id]').forEach(n => n.removeAttribute('id'));
  for (const [k, v] of Object.entries({ x: vb.x, y: vb.y, width: vb.width, height: vb.height, overflow: 'visible', 'pointer-events': 'none' })) {
    copy.setAttribute(k, v);
  }
  return copy;
}

function newStage(toyEl) {
  const id = toyEl.getAttribute('data-id');
  endFor(id);
  const svg = toyEl.querySelector(':scope > svg');
  const vb = viewBoxOf(svg);
  // First in the layer, so the bowstring and radial menu draw over it.
  const root = el('g', { class: 'toy-stage', 'data-for': id });
  _layerEl.insertBefore(root, _layerEl.firstChild);
  const from = _layerEl.getCTM?.(), to = toyEl.getCTM?.();
  const m = from && to ? relativeMatrix(from, to) : null;
  if (m) root.setAttribute('transform', `matrix(${m.a} ${m.b} ${m.c} ${m.d} ${m.e} ${m.f})`);
  const frame = el('svg', {
    x: svg.getAttribute('x') ?? 0, y: svg.getAttribute('y') ?? 0,
    width: svg.getAttribute('width') ?? vb.width, height: svg.getAttribute('height') ?? vb.height,
    viewBox: `${vb.x} ${vb.y} ${vb.width} ${vb.height}`, overflow: 'visible',
  }, root);
  const under = el('g', { class: 'under' }, frame);
  const pose = el('g', { class: 'pose' }, frame);
  const fx = el('g', { class: 'fx' }, frame);
  pose.appendChild(copyOf(toyEl));
  const ctm = pose.getScreenCTM?.();
  const width = parseFloat(svg.getAttribute('width')) || vb.width;
  const box = { ...vb, cx: vb.x + vb.width / 2, cy: vb.y + vb.height / 2 };

  const S = { id, toyType: toyEl.getAttribute('data-toy-type'), root, phase: 'new', hidden: false, ending: false, before: null, after: null };
  const api = S.api = {
    pose, fx, under, copy: pose.firstChild, box,
    scale: ctm ? Math.hypot(ctm.a, ctm.b) : (App.getViewScale?.() ?? 1) * (width / (vb.width || 1)),
    rotation: resolveRotation(toyEl)?.deg ?? 0,
    paint: App.user?.gradient?.c1 && App.user.id ? `url(#grad-${App.user.id})` : (App.user?.color ?? '#fff'),
    data: Object.freeze({ ...toyEl.dataset }),
    state: {},
    ease: EASE,
    spring: SPRING,
    hideToy: () => { S.hidden = true; syncHideRules(); },
    show: (which) => {
      const next = which === 'after' ? S.after : which === 'before' ? S.before : null;
      if (!next || api.copy === next) return;
      pose.replaceChildren(next);
      api.copy = next;
    },
    end: () => { S.ending = true; },
    px: (screenPx) => screenPx / api.scale,
    setPose: ({ dx = 0, dy = 0, rot = 0, s = 1, flip = 1, flipAxis = 0 } = {}) => {
      pose.setAttribute('transform',
        `translate(${box.cx + dx} ${box.cy + dy}) rotate(${rot}) rotate(${flipAxis}) scale(${flip} 1) rotate(${-flipAxis}) scale(${s}) translate(${-box.cx} ${-box.cy})`);
    },
    shadow: () => el('ellipse', {
      cx: box.cx, cy: box.cy + box.height * 0.05, rx: box.width * 0.5, ry: box.height * 0.5,
      fill: '#000', opacity: 0, filter: 'url(#delight-plop-shadow)',
    }, under),
    puff: (overrides = {}) => {
      const c = layerPoint(S, box.cx, box.cy);
      const k = api.scale / (App.getViewScale?.() ?? 1);
      spawnPuff(_layerEl, { x: c.x, y: c.y, w: box.width * k, h: box.height * k }, App.getViewScale?.() ?? 1, overrides);
    },
  };
  _stages.set(id, S);
  return S;
}

// A point in the stage's viewBox units, in #delight-layer's.
function layerPoint(S, x, y) {
  const a = S.api.pose.getCTM?.(), b = _layerEl.getCTM?.();
  if (!a || !b || !_svgEl.createSVGPoint) return { x, y };
  const p = _svgEl.createSVGPoint();
  p.x = x; p.y = y;
  return p.matrixTransform(b.inverse().multiply(a));
}

function syncHideRules() {
  const ids = [..._stages.values()].filter(S => S.hidden).map(S => S.id);
  _styleEl.textContent = ids.length
    ? `${ids.map(id => `#toys-layer [data-id="${id}"]`).join(',\n')} { opacity: 0 }`
    : '';
  _svgEl.classList.toggle(PRESS_CLASS, [..._stages.values()].some(S => S.phase === 'press' || S.phase === 'released'));
}

function endStage(S) {
  if (!S || _stages.get(S.id) !== S) return;
  S.root.remove();
  _stages.delete(S.id);
  syncHideRules();
}
const endFor = (id) => endStage(_stages.get(id));

export function teardownAll() {
  for (const S of [..._stages.values()]) endStage(S);
  _pending.clear();
}

// ── Calls into toy code, under the tripwire ───────────────────────────────

function guard(S, phase, ctx, call) {
  _observer.takeRecords();
  let out;
  try {
    out = call();
  } catch (err) {
    const k = `${S.toyType}:${phase}`;
    if (!_logged.has(k)) { _logged.add(k); console.error(`[delight_toy] ${S.toyType} ${phase} threw`, err); }
    endStage(S);
    return undefined;
  }
  if (_observer.takeRecords().length) {
    _disabled.add(S.toyType);
    console.error(`[delight_toy] ${S.toyType} animations['${ctx}'].${phase} wrote to #toys-layer; ${S.toyType} animations are off until reload`);
    endStage(S);
    App.reprojectToys?.();
    _observer.takeRecords();
    return undefined;
  }
  return out;
}

// ── Signals ───────────────────────────────────────────────────────────────

function press(pressId, toyEl, { namespace, key }, pull) {
  if (blocked(toyEl)) return;
  const res = getAnimations(toyEl, key, namespace);
  if (!res.init && !res.hold) { endFor(toyEl.getAttribute('data-id')); return; }
  const S = newStage(toyEl);
  Object.assign(S, { phase: 'press', pressId, key, res, pull, t0: performance.now() });
  if (res.init) {
    const r = guard(S, 'init', res.init.ctx, () => res.init.fn(S.api, NO_PULL_DIRECTION, 0, { key }));
    if (typeof r === 'function') S.initPainter = r;
  }
  if (_stages.get(S.id) !== S) return;
  syncHideRules();
  animate(frame);
}

function release(pressId, pull) {
  const S = [..._stages.values()].find(s => s.pressId === pressId && s.phase === 'press');
  if (!S) return;
  Object.assign(S, { phase: 'released', releasePull: pull, deadline: performance.now() + RELEASE_SLACK_MS });
}

function before(toyEl, { namespace, key }) {
  if (!toyEl) return;
  const id = toyEl.getAttribute('data-id');
  const res = blocked(toyEl) ? {} : getAnimations(toyEl, key, namespace);
  if (!res.down) { _pending.delete(id); endFor(id); return; }
  _pending.set(id, { down: res.down, before: copyOf(toyEl) });
}

function done(toyEl, info) {
  if (!toyEl) return;
  const id = toyEl.getAttribute('data-id');
  const pending = _pending.get(id);
  _pending.delete(id);
  if (!pending) return;
  const live = _stages.get(id);
  const S = live && (live.phase === 'press' || live.phase === 'released') ? live : newStage(toyEl);
  S.before = pending.before;
  S.after = copyOf(toyEl);
  S.api.show('before');
  const direction = info.direction ?? NO_PULL_DIRECTION, intensity = info.intensity ?? 0;
  Object.assign(S, { phase: 'down', t0: performance.now(), down: pending.down, downPull: { direction, intensity }, initPainter: null });
  syncHideRules();
  const r = guard(S, 'down', pending.down.ctx, () => pending.down.fn(S.api, direction, intensity, {
    key: info.key, how: info.how, charged: !!info.charged, params: info.params ?? {}, t: info.t ?? 0,
  }));
  S.downPainter = typeof r === 'function' ? r : null;
  animate(frame);
}

// ── Frames ────────────────────────────────────────────────────────────────

function step(S, now) {
  if (S.ending) { endStage(S); return; }
  if (S.phase === 'press' || S.phase === 'released') {
    const pull = S.phase === 'press' ? { direction: NO_PULL_DIRECTION, intensity: 0, t: 0, pick: null, ...S.pull?.() } : S.releasePull;
    if (S.initPainter) {
      const keep = guard(S, 'init', S.res.init.ctx, () => S.initPainter(now - S.t0, pull.direction, pull.intensity));
      if (_stages.get(S.id) !== S) return;
      if (!keep) S.initPainter = null;
    }
    if (S.phase === 'press' && S.res.hold) {
      guard(S, 'hold', S.res.hold.ctx, () => S.res.hold.fn(S.api, pull.direction, pull.intensity, {
        key: S.key, heldMs: now - S.t0, t: pull.t ?? 0, pick: pull.pick ?? null,
      }));
    }
    if (S.phase === 'released' && now > S.deadline) endStage(S);
    return;
  }
  if (S.phase === 'down') {
    const ms = now - S.t0;
    if (ms >= MAX_DOWN_MS || !S.downPainter) { endStage(S); return; }
    const keep = guard(S, 'down', S.down.ctx, () => S.downPainter(ms, S.downPull.direction, S.downPull.intensity));
    if (_stages.get(S.id) === S && !keep) endStage(S);
  }
}

function frame(now) {
  for (const S of [..._stages.values()]) step(S, now);
  return _stages.size > 0;
}

/** The live stages, for tests: { id, toyType, phase, hidden }[]. */
export const stages = () => [..._stages.values()].map(({ id, toyType, phase, hidden }) => ({ id, toyType, phase, hidden }));
