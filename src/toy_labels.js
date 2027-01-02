/**
 * toy_labels.js — keeps a toy's tt_label groups placed and fitted
 *
 * A toy asks for this by giving a <g class="tt_label"> one tt_label_v_* and
 * one tt_label_h_* class. layoutLabels() then writes the coordinates of the
 * group's <text> and the shape of its .tt_label_plate into the document, in
 * the units of the toy's viewBox.
 *
 * The view's zoom plays no part here: that is the .tt_label rules in ui.css,
 * which never touch the document.
 */
import { getRotation } from './geometry.js'

const SVG_NS = 'http://www.w3.org/2000/svg'

// Between a label and the edge of the toy's box, and between the text and the
// edge of its plate.
const INSET = 4
const PAD_X = 7
const PAD_Y = 4
// A plate's corner radius, as a share of half its height, and the exponent of
// the superellipse its corners follow.
const RADIUS = 0.8
const SQUIRCLE = 3
// A label with a name in it is narrowed to fit this share of the toy's width,
// but to no less than MIN_SQUEEZE of its natural width.
const MAX_WIDTH = 0.9
const MIN_SQUEEZE = 0.75
// Height of a capital or a digit, as a share of the font size.
const CAP_HEIGHT = 0.7

// Text is measured while laying out a label, so its font has to be there.
if (typeof document !== 'undefined') document.fonts?.load("12px 'Literata'").catch(() => {})

/** Whether a mutation could leave a label of its toy misplaced or unfitted. */
export function affectsLabels(record) {
  const el = record.target.nodeType === 1 ? record.target : record.target.parentElement
  if (!el) return false
  if (el.closest('.tt_label')) return true
  if (record.type !== 'attributes') return false
  if (el.matches('.toy')) return record.attributeName === 'data-rotate'
  return ['width', 'height', 'viewBox'].includes(record.attributeName)
    && !!el.parentElement?.matches('.toy')
}

/** Place and fit every label of toyEl's own that has position classes. */
export function layoutLabels(toyEl) {
  const svg = toyEl.querySelector(':scope > svg')
  const box = svg && boxOf(svg)
  if (!box) return
  for (const label of svg.querySelectorAll('.tt_label')) {
    if (label.closest('.toy') !== toyEl) continue
    const v = { top: -1, mid: 0, bottom: 1 }[positionOf(label, 'v')]
    const h = { left: -1, mid: 0, right: 1 }[positionOf(label, 'h')]
    if (v !== undefined && h !== undefined) layoutLabel(label, box, getRotation(toyEl), v, h)
  }
}

function positionOf(label, axis) {
  const prefix = `tt_label_${axis}_`
  return [...label.classList].find(c => c.startsWith(prefix))?.slice(prefix.length)
}

function boxOf(svg) {
  const [x, y, w, h] = (svg.getAttribute('viewBox') ?? '').trim().split(/[\s,]+/).map(Number)
  return w > 0 && h > 0 ? { x, y, w, h } : null
}

function layoutLabel(label, box, deg, v, h) {
  const text = label.querySelector('text')
  if (!text) return
  const plate = label.querySelector('.tt_label_plate')
  const shown = [...text.querySelectorAll('.tt_name, .tt_value')].filter(isShown)
  for (const sep of text.querySelectorAll('.tt_label_sep')) show(sep, shown.length > 1)
  const empty = text.querySelector('.tt_name, .tt_value') ? !shown.length : !text.textContent.trim()
  if (plate) show(plate, !empty)
  if (empty) return

  // Inside the rotor a label is placed on the unturned toy and turns with it.
  const turnsWithToy = !!label.closest('.tt_rotor')
  const spot = edgePoint(box, turnsWithToy ? 0 : deg, v, h)

  let width = naturalWidth(text)
  const limit = spot.width * MAX_WIDTH - 2 * PAD_X
  if (shown.some(el => el.matches('.tt_name')) && width > limit) {
    width = Math.max(limit, width * MIN_SQUEEZE)
    set(text, 'textLength', round(width))
    set(text, 'lengthAdjust', 'spacingAndGlyphs')
  } else {
    text.removeAttribute('textLength')
    text.removeAttribute('lengthAdjust')
  }

  const cap = CAP_HEIGHT * Math.max(...(shown.length ? shown : [text]).map(fontSize))
  const plateH = cap + 2 * PAD_Y
  const plateW = Math.max(plateH, width + 2 * PAD_X)
  const cx = spot.x - h * (plateW / 2 + INSET)
  const cy = spot.y - v * (plateH / 2 + INSET)

  const anchor = text.getAttribute('text-anchor')
  set(text, 'x', round(cx + (anchor === 'middle' ? 0 : anchor === 'end' ? width / 2 : -width / 2)))
  set(text, 'y', round(cy + cap / 2))
  // On the text, because ui.css owns the transform of the group.
  if (turnsWithToy && deg > 90 && deg < 270) set(text, 'transform', `rotate(180 ${round(cx)} ${round(cy)})`)
  else text.removeAttribute('transform')

  if (plate) fitPlate(plate, cx - plateW / 2, cy - plateH / 2, plateW, plateH)
}

// Where a label attaches: from the toy's centre towards that side of its box
// as turned on screen, the point where the box ends. Unturned, that is the
// middle of an edge, or a corner. width is how wide the turned box is.
function edgePoint({ x, y, w, h }, deg, v, hz) {
  const a = deg * Math.PI / 180, cos = Math.cos(a), sin = Math.sin(a)
  const reachX = (w * Math.abs(cos) + h * Math.abs(sin)) / 2
  const reachY = (w * Math.abs(sin) + h * Math.abs(cos)) / 2
  const dx = hz * reachX, dy = v * reachY
  const until = (half, d) => Math.abs(d) < 1e-6 ? Infinity : half / Math.abs(d)
  const t = dx || dy
    ? Math.min(until(w / 2, dx * cos + dy * sin), until(h / 2, dy * cos - dx * sin))
    : 0
  return { x: x + w / 2 + t * dx, y: y + h / 2 + t * dy, width: 2 * reachX }
}

const isShown = (el) => el.getAttribute('display') !== 'none' && el.textContent.trim() !== ''

function show(el, on) {
  if (on) el.removeAttribute('display')
  else    set(el, 'display', 'none')
}

function fontSize(el) {
  return parseFloat(el.closest('[font-size]')?.getAttribute('font-size')) || 12
}

// Measured on a copy outside the toy, drawn 1:1, so the answer is the same at
// any zoom, for a toy that isn't on the table, and inside a gesture.
let _ruler = null
function naturalWidth(text) {
  if (typeof text.getComputedTextLength !== 'function') return estimatedWidth(text)
  if (!_ruler?.isConnected) {
    _ruler = document.createElementNS(SVG_NS, 'svg')
    _ruler.setAttribute('width', '0')
    _ruler.setAttribute('height', '0')
    _ruler.setAttribute('aria-hidden', 'true')
    _ruler.style.cssText = 'position:absolute;visibility:hidden'
    document.body.appendChild(_ruler)
  }
  const copy = text.cloneNode(true)
  copy.removeAttribute('textLength')
  copy.removeAttribute('transform')
  copy.removeAttribute('id')
  _ruler.replaceChildren(copy)
  const width = copy.getComputedTextLength()
  _ruler.replaceChildren()
  return width
}

// For a DOM with no layout engine.
function estimatedWidth(text) {
  const parts = [...text.querySelectorAll('tspan')].filter(isShown)
  return (parts.length ? parts : [text]).reduce((sum, el) =>
    sum + [...el.textContent].length * 0.55 * fontSize(el), 0)
}

function fitPlate(plate, x, y, w, h) {
  if (plate.localName === 'rect') {
    for (const [name, value] of Object.entries({ x, y, width: w, height: h })) set(plate, name, round(value))
  } else if (plate.localName === 'path') {
    set(plate, 'd', squircle(x, y, w, h, Math.min(w, h) / 2 * RADIUS))
  }
}

// A rectangle whose corners are quarter superellipses of radius r.
function squircle(x, y, w, h, r) {
  const STEPS = 6
  const pts = []
  for (const [cx, cy, from] of [[x + w - r, y + r, -90], [x + w - r, y + h - r, 0], [x + r, y + h - r, 90], [x + r, y + r, 180]]) {
    for (let i = 0; i <= STEPS; i++) {
      const a = (from + 90 * i / STEPS) * Math.PI / 180, cos = Math.cos(a), sin = Math.sin(a)
      const px = cx + Math.sign(cos) * r * Math.abs(cos) ** (2 / SQUIRCLE)
      const py = cy + Math.sign(sin) * r * Math.abs(sin) ** (2 / SQUIRCLE)
      pts.push(`${round(px)} ${round(py)}`)
    }
  }
  return `M${pts.join('L')}Z`
}

const round = (n) => Math.round(n * 10) / 10

// Writes only a change, so a label already in place adds nothing to an op.
function set(el, name, value) {
  if (el.getAttribute(name) !== String(value)) el.setAttribute(name, String(value))
}
