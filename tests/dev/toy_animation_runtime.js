/**
 * toy_animation_runtime.js — toy-defined delight animations, built to the
 * API in src/TOY_ANIMATIONS.md, for toy-animation-tuner.html
 *
 * A toy namespace's `animations` maps a context ('*' or 'menu:<key>') to
 * init / hold / down functions. Each press or action gets a stage in
 * #delight-layer: copies of the toy, never the toy itself.
 *
 * The caller drives it with the brief's signals:
 *   press(pressId, toyEl, { namespace, key }, getPull)  pointerdown on the action square
 *   release(pressId, { direction, intensity }, slackMs)  pointerup
 *   before(toyEl, { namespace, key })                   just before the handler
 *   done(toyEl, info)                                    after it committed
 *   fail(toyEl)                                          it threw
 *   gone(id), teardownAll(reason)
 *
 * Guarantees (brief §3): author calls run under a tripwire on
 * #toys-layer; every way a stage can end goes through endStage(), which
 * removes its nodes and its hide rule.
 */

import * as Toys from '/layer_toys.js';
import { relativeMatrix } from '/delight_plop.js';
import { animate } from '/frames.js';

const SVGNS = 'http://www.w3.org/2000/svg';

export const PHASES = ['init', 'hold', 'down'];
export const NO_PULL_DIRECTION = 45;
export const NO_PULL_EPS = 0.5;   // screen px; the bowstring isn't drawn below this

// Tunable by the tuner at runtime.
export const settings = {
  MAX_DOWN_MS: 2000,
  speed: 1,              // scales every ms an animation sees
  reducedMotion: false,
};

let _svgEl = null, _toysLayer = null, _delightLayer = null, _styleEl = null;
let _observer = null;
let _hooks = {};
const _stages = new Map();        // toy id -> stage
const _pending = new Map();       // toy id -> { res, before } between before() and done()
const _disabled = new Set();      // toy types switched off by the tripwire
const _warned = new WeakSet();    // animations objects already validated
const _errored = new Set();       // `${toyType}:${phase}` already logged

/**
 * hooks: { log(text, kind), onViolation({ toyType, ctx, phase }),
 *          paint() -> the local player's gradient url or colour,
 *          onChange() -> called whenever stages or hide rules change }
 */
export function init(svgEl, hooks = {}) {
  teardownAll('init');
  _svgEl = svgEl;
  _toysLayer = svgEl.querySelector('#toys-layer');
  _delightLayer = svgEl.querySelector('#delight-layer');
  _hooks = hooks;
  _styleEl?.remove();
  _styleEl = document.createElement('style');
  _styleEl.id = 'toy-animation-hide-rules';
  document.head.appendChild(_styleEl);
  _observer?.disconnect();
  _observer = new MutationObserver(() => {});
  _observer.observe(_toysLayer, { attributes: true, childList: true, subtree: true, characterData: true });
  document.addEventListener('visibilitychange', () => { if (document.hidden) teardownAll('visibilitychange'); });
  window.addEventListener('pagehide', () => teardownAll('pagehide'));
}

const log = (text, kind) => _hooks.log?.(text, kind);
const changed = () => _hooks.onChange?.();

// ── Resolution (brief §2.2) ───────────────────────────────────────────────

/**
 * The { init, hold, down } a toy gets for action key, each as
 * { fn, ctx, ns } or absent. Specificity first, across every namespace;
 * ties go to the action's own namespace, then script order.
 */
export function resolve(toyEl, key, ownerNs) {
  const toyType = toyEl?.getAttribute('data-toy-type');
  const names = Toys.getNamespacesForType(toyType);
  const order = ownerNs && names.includes(ownerNs) ? [ownerNs, ...names.filter(n => n !== ownerNs)] : names;
  for (const n of order) validate(toyType, n, globalThis[n]?.animations);
  const out = {};
  for (const phase of PHASES) {
    for (const ctx of [`menu:${key}`, '*']) {
      const ns = order.find(n => typeof globalThis[n]?.animations?.[ctx]?.[phase] === 'function');
      if (ns) { out[phase] = { fn: globalThis[ns].animations[ctx][phase], ctx, ns }; break; }
    }
  }
  return out;
}

function validate(toyType, ns, animations) {
  if (!animations || typeof animations !== 'object' || _warned.has(animations)) return;
  _warned.add(animations);
  for (const [ctx, phases] of Object.entries(animations)) {
    if (ctx !== '*' && !ctx.startsWith('menu:')) console.warn(`[toy animations] ${toyType} ${ns}: unknown context '${ctx}'`);
    for (const phase of Object.keys(phases ?? {})) {
      if (!PHASES.includes(phase)) console.warn(`[toy animations] ${toyType} ${ns}['${ctx}']: unknown phase '${phase}'`);
    }
  }
}

/** direction (degrees from +x, clockwise on screen) and intensity (screen px) of a pull. */
export function pullOf(dxScreen, dyScreen) {
  const intensity = Math.hypot(dxScreen, dyScreen);
  if (intensity < NO_PULL_EPS) return { direction: NO_PULL_DIRECTION, intensity: 0 };
  return { direction: Math.atan2(dyScreen, dxScreen) * 180 / Math.PI, intensity };
}

// ── Virtual clock: settings.speed slows what animations see ─────────────────

let _vNow = 0, _lastReal = null;
function clock(now = performance.now()) {
  if (_lastReal === null) _lastReal = now;
  _vNow += (now - _lastReal) * settings.speed;
  _lastReal = now;
  return _vNow;
}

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

// A copy of the toy's <svg> that draws 1:1 in its own viewBox units. Ids
// go, so nothing can find it by id; url(#…) refs still resolve to the
// real toy's <defs>.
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
  copy.classList.add('toy-anim-copy');
  return copy;
}

function newStage(toyEl) {
  const id = toyEl.getAttribute('data-id');
  endFor(id, 'replaced');
  const svg = toyEl.querySelector(':scope > svg');
  const vb = viewBoxOf(svg);
  const root = el('g', { class: 'toy-anim-stage', 'data-for': id }, _delightLayer);
  const m = relativeMatrix(_delightLayer.getCTM(), toyEl.getCTM());
  if (m) root.setAttribute('transform', `matrix(${m.a} ${m.b} ${m.c} ${m.d} ${m.e} ${m.f})`);
  // The frame maps viewBox units onto the toy's box, as the toy's own <svg> does.
  const frame = el('svg', {
    x: svg.getAttribute('x') ?? 0, y: svg.getAttribute('y') ?? 0,
    width: svg.getAttribute('width') ?? vb.width, height: svg.getAttribute('height') ?? vb.height,
    viewBox: `${vb.x} ${vb.y} ${vb.width} ${vb.height}`, overflow: 'visible',
  }, root);
  const under = el('g', { class: 'under' }, frame);
  const pose = el('g', { class: 'pose' }, frame);
  const fx = el('g', { class: 'fx' }, frame);
  const copy = copyOf(toyEl);
  pose.appendChild(copy);
  const ctm = pose.getScreenCTM();
  const data = Object.freeze({ ...toyEl.dataset });

  const S = {
    id, toyType: toyEl.getAttribute('data-toy-type'), root, phase: 'new',
    hidden: false, before: null, after: null, ending: false,
  };
  S.api = {
    pose, fx, under, copy,
    box: { ...vb, cx: vb.x + vb.width / 2, cy: vb.y + vb.height / 2 },
    scale: ctm ? Math.hypot(ctm.a, ctm.b) : 1,
    rotation: Toys.resolveRotation(toyEl)?.deg ?? 0,
    paint: _hooks.paint?.() ?? '#fff',
    data,
    state: {},
    hideToy: () => { S.hidden = true; syncHideRules(); },
    show: (which) => {
      const next = which === 'after' ? S.after : which === 'before' ? S.before : null;
      if (!next) return;
      pose.replaceChildren(next);
      S.api.copy = next;
    },
    end: () => { S.ending = true; },
    // Layer-space point for a viewBox point, for effects that outlive the stage (puffs).
    toLayer: (x, y) => {
      const p = _svgEl.createSVGPoint(); p.x = x; p.y = y;
      const a = pose.getCTM(), b = _delightLayer.getCTM();
      return a && b ? p.matrixTransform(b.inverse().multiply(a)) : p;
    },
  };
  _stages.set(id, S);
  return S;
}

function syncHideRules() {
  const ids = [..._stages.values()].filter(S => S.hidden).map(S => S.id);
  _styleEl.textContent = ids.length
    ? `${ids.map(id => `#toys-layer [data-id="${id}"]`).join(',\n')} { opacity: 0 }`
    : '';
  changed();
}

function endStage(S, reason) {
  if (!S || _stages.get(S.id) !== S) return;
  S.root.remove();
  _stages.delete(S.id);
  syncHideRules();
  log(`stage ${S.toyType} ended: ${reason}`, 'end');
}
const endFor = (id, reason) => endStage(_stages.get(id), reason);

// ── Author calls, under the tripwire ──────────────────────────────────────

function guard(S, phase, ctx, call) {
  _observer.takeRecords();
  let out;
  try {
    out = call();
  } catch (err) {
    const k = `${S.toyType}:${phase}`;
    if (!_errored.has(k)) { _errored.add(k); console.error(`[toy animations] ${S.toyType} ${phase} threw`, err); }
    log(`${S.toyType} ${phase} threw: ${err.message}`, 'error');
    endStage(S, `${phase} threw`);
    return undefined;
  }
  if (out && typeof out.then === 'function') out = undefined;
  const records = _observer.takeRecords();
  if (records.length) {
    _disabled.add(S.toyType);
    console.error(`[toy animations] ${S.toyType} ['${ctx}'].${phase} wrote to #toys-layer; its animations are off for this session`);
    log(`TRIPWIRE: ${S.toyType} ${phase} wrote to the toys layer (${records.length} records). Disabled; re-projecting from the doc.`, 'error');
    endStage(S, 'tripwire');
    _hooks.onViolation?.({ toyType: S.toyType, ctx, phase });
    return undefined;
  }
  return out;
}

const blocked = (toyEl) => settings.reducedMotion || _disabled.has(toyEl.getAttribute('data-toy-type'));

// ── Signals ───────────────────────────────────────────────────────────────

export function press(pressId, toyEl, { namespace, key }, getPull) {
  if (!toyEl || blocked(toyEl)) return false;
  const res = resolve(toyEl, key, namespace);
  if (!res.init && !res.hold) { endFor(toyEl.getAttribute('data-id'), 'new press'); return false; }
  const S = newStage(toyEl);
  Object.assign(S, { phase: 'press', pressId, key, res, getPull, t0: clock() });
  if (res.init) {
    const r = guard(S, 'init', res.init.ctx, () => res.init.fn(S.api, NO_PULL_DIRECTION, 0, { key }));
    if (typeof r === 'function') S.initPainter = r;
  }
  changed();
  tick();
  return _stages.get(S.id) === S;
}

export function release(pressId, pull, slackMs = 1500) {
  const S = [..._stages.values()].find(s => s.pressId === pressId && s.phase === 'press');
  if (!S) return;
  S.phase = 'released';
  S.releasePull = pull;
  S.deadline = clock() + slackMs;
  changed();
}

export function before(toyEl, { namespace, key }) {
  const id = toyEl.getAttribute('data-id');
  const res = blocked(toyEl) ? {} : resolve(toyEl, key, namespace);
  if (!res.down) { _pending.delete(id); endFor(id, 'action has no down'); return; }
  _pending.set(id, { res, before: copyOf(toyEl) });
}

/** info: { key, how, charged, direction, intensity, t, params } */
export function done(toyEl, info) {
  const id = toyEl.getAttribute('data-id');
  const pending = _pending.get(id);
  _pending.delete(id);
  if (!pending) return;
  const live = _stages.get(id);
  const S = live && (live.phase === 'press' || live.phase === 'released') ? live : newStage(toyEl);
  S.before = pending.before;
  S.after = copyOf(toyEl);
  S.api.show('before');
  S.phase = 'down';
  S.t0 = clock();
  S.downPull = { direction: info.direction, intensity: info.intensity };
  S.initPainter = null;
  const { down } = pending.res;
  S.down = down;
  const r = guard(S, 'down', down.ctx, () => down.fn(S.api, info.direction, info.intensity, {
    key: info.key, how: info.how, charged: !!info.charged, t: info.t ?? 0, params: info.params ?? {},
  }));
  S.downPainter = typeof r === 'function' ? r : null;
  changed();
  tick();
}

export function fail(toyEl) {
  const id = toyEl.getAttribute('data-id');
  _pending.delete(id);
  endFor(id, 'action failed');
}

export const gone = (id) => endFor(id, 'toy gone');

export function teardownAll(reason) {
  for (const S of [..._stages.values()]) endStage(S, reason);
  _pending.clear();
}

// ── Frames ────────────────────────────────────────────────────────────────

function step(S, now) {
  if (S.ending) { endStage(S, 'stage.end()'); return; }
  if (S.phase === 'press' || S.phase === 'released') {
    const pull = S.phase === 'press' ? S.getPull() : S.releasePull;
    if (S.initPainter) {
      const ms = now - S.t0;
      const keep = guard(S, 'init', S.res.init.ctx, () => S.initPainter(ms, pull.direction, pull.intensity));
      if (_stages.get(S.id) !== S) return;
      if (!keep) S.initPainter = null;
    }
    if (S.phase === 'press' && S.res.hold) {
      guard(S, 'hold', S.res.hold.ctx, () => S.res.hold.fn(S.api, pull.direction, pull.intensity, {
        key: S.key, heldMs: now - S.t0, t: pull.t ?? 0, pick: pull.pick ?? null,
      }));
    }
    if (S.phase === 'released' && now > S.deadline) endStage(S, 'released, no down followed');
    return;
  }
  if (S.phase === 'down') {
    const ms = now - S.t0;
    if (ms >= settings.MAX_DOWN_MS) { endStage(S, `MAX_DOWN_MS (${settings.MAX_DOWN_MS})`); return; }
    if (!S.downPainter) { endStage(S, 'down returned no painter'); return; }
    const keep = guard(S, 'down', S.down.ctx, () => S.downPainter(ms, S.downPull.direction, S.downPull.intensity));
    if (_stages.get(S.id) === S && !keep) endStage(S, 'down finished');
  }
}

function frame(realNow) {
  const now = clock(realNow);
  for (const S of [..._stages.values()]) step(S, now);
  if (!_stages.size) { _lastReal = null; return false; }
  return true;
}
const tick = () => animate(frame);

// ── Inspection, for the tuner's readouts ──────────────────────────────────

export function snapshot() {
  return {
    stages: [..._stages.values()].map(S => ({ id: S.id, toyType: S.toyType, phase: S.phase, hidden: S.hidden })),
    hideRules: _styleEl?.textContent ?? '',
    disabled: [..._disabled],
  };
}
export const enableAll = () => { _disabled.clear(); _errored.clear(); changed(); };
