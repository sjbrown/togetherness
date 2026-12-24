/**
 * delight_tumble.js — a d20 the local player rolls tumbles in 3D before it
 * shows its number
 *
 * Driven by App's toy:action signal (see App.on):
 *   toy:action → a tumble for each d20 (polyhedron.svg with 20 faces) that
 *                was just rolled
 * By the time the signal arrives the toy already holds the new number, so
 * the tumble only has to end on it: an icosahedron, numbered like a physical
 * d20, spins down into the pose polyhedron.svg draws, where its proportions,
 * shading and lettering line up with the real toy, and is then removed.
 *
 * Local only. Nothing here reaches the doc or awareness, and the real toy's
 * DOM in #toys-layer is never touched:
 *   - the die is redrawn each frame in #delight-layer, by a frames.js painter;
 *   - it is drawn in grays through the toy's own colour filter, so it is
 *     tinted exactly as the toy is;
 *   - the real toy is hidden meanwhile by a rule in a page <style>, by
 *     opacity so it can still be grabbed.
 */

import { spawnPuff } from './delight_puff.js';
import { relativeMatrix } from './delight_plop.js';
import { animate } from './frames.js';

const SVGNS = 'http://www.w3.org/2000/svg';

// ── Tunables ──────────────────────────────────────────────────────────────
export const MS = 750;
const SPIN = 13;                    // radians left to turn at the start
const SPIN_EASE = 2.4;              // higher puts more of the turn up front
const HOPS = [[0, 0.5, 30], [0.5, 0.78, 10]];   // [from, to] of MS, height in toy units
const SHADOW_OPACITY = 0.2;

// ── The die as polyhedron.svg draws it, in its 100×100 units ──────────────
const CX = 52.8, CY = 49.5;         // centre of the front face
const RADIUS = 47.2;
const PERSPECTIVE = 0.2276;
const BULGE = 0.07;                 // how far edges bow outward
const FONT_SIZE = 32;
const BASELINE = 12;                // below the face's centre
const EDGE_WIDTH = 1.25;

// ── Vectors and row-major 3×3 matrices (y points down, z at the viewer) ───
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => { const l = Math.hypot(...a); return a.map(v => v / l); };
const mean = (...vs) => [0, 1, 2].map(k => vs.reduce((s, v) => s + v[k], 0) / vs.length);
const minus = (a, b) => a.map((v, k) => v - b[k]);
export const apply = (m, v) => m.map(row => dot(row, v));
const multiply = (a, b) => a.map(row => [0, 1, 2].map(j => row[0] * b[0][j] + row[1] * b[1][j] + row[2] * b[2][j]));

function axisAngle([x, y, z], angle) {
  const c = Math.cos(angle), s = Math.sin(angle), v = 1 - c;
  return [
    [c + x * x * v, x * y * v - z * s, x * z * v + y * s],
    [y * x * v + z * s, c + y * y * v, y * z * v - x * s],
    [z * x * v - y * s, z * y * v + x * s, c + z * z * v],
  ];
}

const clamp01 = (v) => Math.min(1, Math.max(0, v));
function smoothstep(v, a, b) {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
}

// ── Geometry ──────────────────────────────────────────────────────────────

const PHI = (1 + Math.sqrt(5)) / 2;
const VERTS = [];
for (const a of [-1, 1]) for (const b of [-PHI, PHI]) VERTS.push(unit([0, a, b]), unit([a, b, 0]), unit([b, 0, a]));

const near = (i, j) => dot(VERTS[i], VERTS[j]) > 0.4;   // 0.447 between neighbours

// Which numbers share an edge on a physical d20.
const NEIGHBOURS = {
  1: [7, 13, 19], 2: [12, 18, 20], 3: [16, 17, 19], 4: [11, 14, 18], 5: [13, 15, 18],
  6: [9, 14, 16], 7: [1, 15, 17], 8: [10, 16, 20], 9: [6, 11, 19], 10: [8, 12, 17],
  11: [4, 9, 13], 12: [2, 10, 15], 13: [1, 5, 11], 14: [4, 6, 20], 15: [5, 7, 12],
  16: [3, 6, 8], 17: [3, 7, 10], 18: [2, 4, 5], 19: [1, 3, 9], 20: [2, 8, 14],
};

/** The 20 faces: { v: vertex indices, n: unit normal, c: centre, label }. */
export const FACES = buildFaces();

function buildFaces() {
  const faces = [];
  for (let i = 0; i < 12; i++) for (let j = i + 1; j < 12; j++) for (let k = j + 1; k < 12; k++) {
    if (!near(i, j) || !near(j, k) || !near(i, k)) continue;
    const c = mean(VERTS[i], VERTS[j], VERTS[k]), n = unit(c);
    // Wind every face the same way, so a projected area's sign says which
    // side is showing.
    const outward = dot(cross(minus(VERTS[j], VERTS[i]), minus(VERTS[k], VERTS[i])), n) > 0;
    faces.push({ v: outward ? [i, j, k] : [i, k, j], n, c, label: 0 });
  }
  const touching = faces.map(f => faces.filter(g => g !== f && g.v.filter(v => f.v.includes(v)).length === 2));

  // Walk outward from the 20, trying each number its neighbour allows.
  faces[0].label = 20;
  const used = new Set([20]);
  (function number() {
    const i = faces.findIndex((f, at) => !f.label && touching[at].some(g => g.label));
    if (i < 0) return true;
    const from = touching[i].find(g => g.label);
    for (const label of NEIGHBOURS[from.label]) {
      if (used.has(label)) continue;
      if (!touching[i].every(g => !g.label || NEIGHBOURS[label].includes(g.label))) continue;
      faces[i].label = label;
      used.add(label);
      if (number()) return true;
      faces[i].label = 0;
      used.delete(label);
    }
    return false;
  })();
  return faces;
}

/** The rotation that shows `value` as polyhedron.svg does: facing, point up. */
export function restPose(value) {
  const face = FACES.find(f => f.label === value);
  if (!face) throw new Error(`[tumble] no face ${value} on a d20`);
  const down = unit(minus(face.c, VERTS[face.v[0]]));
  return [cross(down, face.n), down, face.n];
}

/** The rotation at u (0..1) through a tumble about `axis` that ends on `value`. */
export function tumblePose(u, value, axis) {
  const left = SPIN * (1 - clamp01(u)) ** SPIN_EASE;
  return multiply(axisAngle(axis, left), restPose(value));
}

/** Height above the table at u, in toy units. */
export function heightAt(u) {
  for (const [from, to, h] of HOPS) {
    if (u >= from && u < to) { const p = (u - from) / (to - from); return 4 * p * (1 - p) * h; }
  }
  return 0;
}

const project = (v) => {
  const k = RADIUS * (1 + PERSPECTIVE * v[2]);
  return [v[0] * k, v[1] * k];
};
const pt = (p) => `${p[0].toFixed(2)} ${p[1].toFixed(2)}`;
const gray = (k) => { const v = Math.round(255 * k); return `rgb(${v},${v},${v})`; };

/**
 * The die in pose m as SVG markup, centred on the origin, in grays for a
 * colour filter to tint. Numbers fade out as their face turns away, sooner
 * as settled goes 0..1, until only the front one shows; edges around a face
 * that looks straight at the viewer soften, as the toy's do.
 */
export function dieMarkup(m, settled = 0) {
  const verts = VERTS.map(v => apply(m, v)), flat = verts.map(project);
  const bow = (a, b) => project(mean(verts[a], verts[b]).map(v => v * (1 + BULGE / 0.85)));
  const edges = new Map();
  let faces = '', numbers = '';
  for (const f of FACES) {
    const [a, b, c] = f.v.map(i => flat[i]);
    const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    if (area <= 0.035 * RADIUS * RADIUS) continue;
    const n = apply(m, f.n);
    let d = `M${pt(a)}`;
    f.v.forEach((i, e) => {
      const j = f.v[(e + 1) % 3];
      d += `Q${pt(bow(i, j))} ${pt(flat[j])}`;
      const key = i < j ? `${i},${j}` : `${j},${i}`;
      edges.set(key, Math.max(edges.get(key) ?? 0, n[2]));
    });
    const fill = gray(0.47 + 0.43 * Math.max(0, n[2]));
    faces += `<path d="${d}Z" fill="${fill}" stroke="${fill}" stroke-width="0.3"/>`;

    const opacity = smoothstep(n[2], 0.62 + 0.18 * settled, 0.93);
    if (opacity < 0.01) continue;
    const down = apply(m, unit(minus(f.c, VERTS[f.v[0]])));
    const right = cross(down, n), at = project(apply(m, f.c));
    numbers += `<text transform="matrix(${[right[0], right[1], down[0], down[1], ...at].map(v => v.toFixed(4)).join(' ')})"`
      + ` y="${BASELINE}" font-size="${FONT_SIZE}" opacity="${opacity.toFixed(3)}">${f.label}</text>`;
  }
  let lines = '';
  for (const [key, facing] of edges) {
    const [i, j] = key.split(',').map(Number), soft = smoothstep(facing, 0.93, 0.995);
    lines += `<path d="M${pt(flat[i])}Q${pt(bow(i, j))} ${pt(flat[j])}" fill="none" stroke="${gray(0.4 * soft)}"`
      + ` stroke-width="${EDGE_WIDTH}" opacity="${(1 - 0.25 * soft).toFixed(3)}"/>`;
  }
  return `<g stroke-linecap="round" stroke-linejoin="round">${faces}${lines}</g>`
    + `<g font-family="sans-serif" text-anchor="middle" fill="#000">${numbers}</g>`;
}

// ── Module state ──────────────────────────────────────────────────────────

let App = null;
let _svgEl = null;
let _layerEl = null;     // #delight-layer
let _styleEl = null;     // page <style> holding the hide rules
const _tumbles = new Map();   // toy id -> tumble
let _unsubscribe = [];

export function init(appBus, svgElement) {
  App = appBus;
  _svgEl = svgElement;
  _layerEl = svgElement.querySelector('#delight-layer');
  if (!_layerEl) throw new Error("delight_tumble.init: '#delight-layer' not found");
  for (const t of _tumbles.values()) t.root.remove();
  _tumbles.clear();
  _styleEl?.remove();
  _styleEl = document.createElement('style');
  _styleEl.id = 'tumble-hide-rules';
  document.head.appendChild(_styleEl);
  for (const off of _unsubscribe) off();
  _unsubscribe = [
    App.on('toy:action', ({ ids, namespace, key }) => {
      if (namespace !== 'polyhedron' || key !== 'Roll' || reducedMotion()) return;
      for (const id of ids) tumble(id);
    }),
  ];
}

function reducedMotion() {
  return globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
}

function el(tag, attrs, parent) {
  const node = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  parent.appendChild(node);
  return node;
}

function syncHideRules() {
  _styleEl.textContent = _tumbles.size
    ? `${[..._tumbles.keys()].map(id => `#toys-layer [data-id="${id}"]`).join(',\n')} { opacity: 0 }`
    : '';
}

function tumble(id, rand = Math.random) {
  const toyEl = _svgEl.querySelector(`#toys-layer [data-id="${id}"]`);
  if (toyEl?.getAttribute('data-num-faces') !== '20') return;
  const value = parseInt(toyEl.querySelector('.texts tspan.value')?.textContent, 10);
  const svg = toyEl.querySelector(':scope > svg');
  if (!svg || !(value >= 1 && value <= 20)) return;

  _tumbles.get(id)?.root.remove();   // rolled again mid-tumble
  const a = rand() * 2 * Math.PI;
  const root = el('g', { class: 'delight-tumble' }, _layerEl);
  const filterId = toyEl.querySelector('.tt_color_filter')?.id;
  const t = {
    id, toyEl, svg, value, root, t0: performance.now(), landed: 0,
    axis: unit([Math.cos(a), Math.sin(a), 0.35]),
    shadow: el('ellipse', { cx: CX, cy: CY + 8, rx: RADIUS * 0.9, ry: RADIUS * 0.86, fill: '#000', opacity: SHADOW_OPACITY }, root),
    die: el('g', filterId ? { filter: `url(#${filterId})` } : {}, root),
  };
  _tumbles.set(id, t);
  syncHideRules();
  render(t, t.t0);
  animate(frame);
}

function finish(t) {
  t.root.remove();
  _tumbles.delete(t.id);
  syncHideRules();
}

// ── Rendering ─────────────────────────────────────────────────────────────

// The toy's 100×100 space in the delight layer's: read each frame, so a die
// dragged, or a container moved, mid-tumble keeps its tumble with it.
function placement({ toyEl, svg }) {
  const num = (name) => parseFloat(svg.getAttribute(name)) || 0;
  const own = `translate(${num('x')} ${num('y')}) scale(${(num('width') || 100) / 100})`;
  const layerCtm = _layerEl.getCTM?.(), toyCtm = toyEl.getCTM?.();
  const m = layerCtm && toyCtm && relativeMatrix(layerCtm, toyCtm);
  return m ? `matrix(${m.a} ${m.b} ${m.c} ${m.d} ${m.e} ${m.f}) ${own}` : own;
}

function render(t, now) {
  const u = (now - t.t0) / MS;
  if (u >= 1 || !t.toyEl.isConnected) { finish(t); return; }
  const h = heightAt(u), lift = 1 + h / 100;
  t.root.setAttribute('transform', placement(t));
  t.shadow.setAttribute('opacity', SHADOW_OPACITY * (1 - h / 60));
  t.die.setAttribute('transform', `translate(${CX} ${CY - h}) scale(${lift})`);
  t.die.innerHTML = dieMarkup(tumblePose(u, t.value, t.axis), smoothstep(u, 0.75, 1));
  if (t.landed < HOPS.length && u >= HOPS[t.landed][1]) {
    t.landed++;
    puff(t);
  }
}

function puff({ toyEl, svg }) {
  const num = (name) => parseFloat(svg.getAttribute(name)) || 0;
  const w = num('width'), h = num('height');
  let x = num('x') + w / 2, y = num('y') + h / 2;
  const layerCtm = _layerEl.getCTM?.(), toyCtm = toyEl.getCTM?.();
  const m = layerCtm && toyCtm && relativeMatrix(layerCtm, toyCtm);
  if (m) [x, y] = [m.a * x + m.c * y + m.e, m.b * x + m.d * y + m.f];
  spawnPuff(_layerEl, { x, y, w, h }, App.getViewScale?.() ?? 1);
}

function frame(now) {
  for (const t of [..._tumbles.values()]) render(t, now);
  return _tumbles.size > 0;
}
