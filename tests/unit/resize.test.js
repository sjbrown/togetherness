// @vitest-environment jsdom
import * as Y from 'yjs'
import { describe, test, expect, beforeEach } from 'vitest'
import {
  addToyEl, computeResize, applyResize, resizeLimits,
  RESIZE_CORNER_SE,
  reparentEl,
  _clearSvgTextCache,
} from '../../src/layer_toys.js'
import { resizeCorners, PAD } from '../../src/overlay.js'

const SVG_NS = 'http://www.w3.org/2000/svg'

// A tray fixture matching every real tray_*.svg asset's convention: root
// <svg class="... tray"> + a nested <svg class="tt_wh_follow_resize"> with matching
// width/height/viewBox (see src/toy/tray_sum.svg and siblings).
const TRAY_SVG = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="200" height="150" id="tray_fixture" class="tray_fixture tray">
  <svg id="resizable_bg" class="tt_wh_follow_resize" x="0" y="0" width="200" height="150" viewBox="0 0 200 150">
    <rect id="bg_rect" width="200" height="150" />
  </svg>
  <g id="tt_contents" class="tt_contents"></g>
</svg>`

// The tray fixture with its own resize limits declared.
const LIMITED_SVG = TRAY_SVG
  .replace('id="tray_fixture"', 'id="tray_fixture" data-tt-resize-min="50 60" data-tt-resize-max="300 250"')

// A toy that draws by scaling: no tt_wh_follow_resize parts, and a viewBox
// smaller than its size (see src/toy/supply.svg).
const SCALING_SVG = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="150" height="225" viewBox="0 0 100 150" id="scaling_fixture" class="scaling_fixture tt_mode_resize">
  <circle cx="50" cy="75" r="40" />
</svg>`

// A reflowing toy whose only follow parts are tt_xy_follow_resize: a dot and
// a rect that should keep their relative spots, a percentage the platform
// must leave alone, and an unclassed label that should not move.
const XY_SVG = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100" viewBox="0 0 200 100" id="xy_fixture" class="xy_fixture tt_mode_resize">
  <circle id="dot" class="tt_xy_follow_resize" cx="100" cy="40" r="10" />
  <rect id="slot" class="tt_xy_follow_resize" x="90" y="70" width="20" height="10" />
  <ellipse id="pct" class="tt_xy_follow_resize" cx="50%" cy="50%" rx="5" ry="5" />
  <text id="label" x="10" y="20">label</text>
</svg>`

const NON_TRAY_SVG = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="200" height="150" id="board_fixture" class="board_fixture">
</svg>`

function freshLayer() {
  const layerEl = document.createElementNS(SVG_NS, 'g')
  layerEl.id = 'toys-layer'
  return layerEl
}

function place(ydoc, layerEl, id, toyType, svgText, cx, cy) {
  return addToyEl(ydoc, layerEl, { id, toyType, x: cx, y: cy, color: '#fff' }, svgText)
}

beforeEach(() => {
  _clearSvgTextCache()
})

describe('computeResize — layer_toys.js’s own wrapper around the shared corner algorithm', () => {
  // Full corner-by-corner coverage of the algorithm itself (same fixture
  // numbers) lives in tests/unit/geometry.test.js now — this just checks
  // layer_toys.js wires MIN_TOY_SIZE through as the clamp floor.
  const startRect = { x: 100, y: 100, width: 200, height: 150 } // right=300, bottom=250

  test('delegates to computeResizeCornerRect with MIN_TOY_SIZE as the floor', () => {
    const rect = computeResize('sel-resize', startRect, RESIZE_CORNER_SE, 50, 50)
    expect(rect).toEqual({ x: 100, y: 100, width: 30, height: 30 }) // MIN_TOY_SIZE
  })
})

describe('resize limits — data-tt-resize-min / -max on the toy\u2019s root <svg>', () => {
  const startRect = { x: 100, y: 100, width: 200, height: 150 } // right=300, bottom=250

  test('resizeLimits reads "width height" from the attributes', () => {
    const trayEl = place(new Y.Doc(), freshLayer(), 'tray1', 'tray_fixture', LIMITED_SVG, 100, 100)
    expect(resizeLimits(trayEl)).toEqual({ min: { w: 50, h: 60 }, max: { w: 300, h: 250 }, ratio: null })
  })

  test('resizeLimits falls back to the layer defaults without the attributes', () => {
    const trayEl = place(new Y.Doc(), freshLayer(), 'tray1', 'tray_fixture', TRAY_SVG, 100, 100)
    expect(resizeLimits(trayEl)).toEqual({ min: { w: 30, h: 30 }, max: { w: 4000, h: 4000 }, ratio: null })
  })

  test('computeResize stops the drag at the toy\u2019s own min and max', () => {
    const trayEl = place(new Y.Doc(), freshLayer(), 'tray1', 'tray_fixture', LIMITED_SVG, 100, 100)
    expect(computeResize('sel-resize', startRect, RESIZE_CORNER_SE, 110, 110, trayEl))
      .toEqual({ x: 100, y: 100, width: 50, height: 60 })
    expect(computeResize('sel-resize', startRect, RESIZE_CORNER_SE, 900, 900, trayEl))
      .toEqual({ x: 100, y: 100, width: 300, height: 250 })
  })

  test('applyResize clamps to the toy\u2019s own limits', () => {
    const trayEl = place(new Y.Doc(), freshLayer(), 'tray1', 'tray_fixture', LIMITED_SVG, 100, 100)
    applyResize(trayEl, 0, 0, 900, 10)
    const svg = trayEl.querySelector('svg')
    expect(svg.getAttribute('width')).toBe('300')
    expect(svg.getAttribute('height')).toBe('60')
  })
})

describe('applyResize', () => {
  test('writes x/y/width/height/viewBox to the toy\u2019s own root <svg>', () => {
    const ydoc = new Y.Doc()
    const layerEl = freshLayer()
    const trayEl = place(ydoc, layerEl, 'tray1', 'tray_fixture', TRAY_SVG, 100, 100)

    applyResize(trayEl, 40, 50, 300, 220)

    const svg = trayEl.querySelector('svg')
    expect(svg.getAttribute('x')).toBe('40')
    expect(svg.getAttribute('y')).toBe('50')
    expect(svg.getAttribute('width')).toBe('300')
    expect(svg.getAttribute('height')).toBe('220')
    expect(svg.getAttribute('viewBox')).toBe('0 0 300 220')
  })

  test('keeps the viewBox of a toy with no tt_wh_follow_resize parts, so its artwork scales', () => {
    const ydoc = new Y.Doc()
    const layerEl = freshLayer()
    const toyEl = place(ydoc, layerEl, 'sup1', 'scaling_fixture', SCALING_SVG, 100, 100)

    applyResize(toyEl, 0, 0, 300, 450)

    const svg = toyEl.querySelector('svg')
    expect(svg.getAttribute('width')).toBe('300')
    expect(svg.getAttribute('height')).toBe('450')
    expect(svg.getAttribute('viewBox')).toBe('0 0 100 150')
  })

  test('mirrors the new size onto all elements with tt_wh_follow_resize class', () => {
    const ydoc = new Y.Doc()
    const layerEl = freshLayer()
    const trayEl = place(ydoc, layerEl, 'tray1', 'tray_fixture', TRAY_SVG, 100, 100)

    applyResize(trayEl, 40, 50, 300, 220)

    const whFollowResizeEls = trayEl.querySelectorAll('.tt_wh_follow_resize')
    expect(whFollowResizeEls.length).toBeGreaterThan(0)
    for (const el of whFollowResizeEls) {
      expect(el.getAttribute('width')).toBe('300')
      expect(el.getAttribute('height')).toBe('220')
    }
  })

  test('clamps below the minimum toy size rather than writing a degenerate rect', () => {
    const ydoc = new Y.Doc()
    const layerEl = freshLayer()
    const trayEl = place(ydoc, layerEl, 'tray1', 'tray_fixture', TRAY_SVG, 100, 100)

    applyResize(trayEl, 0, 0, 5, 5)

    const svg = trayEl.querySelector('svg')
    expect(Number(svg.getAttribute('width'))).toBeGreaterThanOrEqual(30)
    expect(Number(svg.getAttribute('height'))).toBeGreaterThanOrEqual(30)
  })

  test('is a no-op (never throws) when the toy has no #resizable_bg', () => {
    const ydoc = new Y.Doc()
    const layerEl = freshLayer()
    const boardEl = place(ydoc, layerEl, 'board1', 'board_fixture', NON_TRAY_SVG, 100, 100)

    expect(() => applyResize(boardEl, 0, 0, 100, 100)).not.toThrow()
    expect(boardEl.querySelector('svg').getAttribute('width')).toBe('100')
  })

  test('is a no-op (never throws) for a null element', () => {
    expect(() => applyResize(null, 0, 0, 100, 100)).not.toThrow()
  })
})

describe('overlay.js — resizeCorners', () => {
  const geo = { x: 100, y: 100, width: 200, height: 150 }

  test('resizeCorners returns nw->sw padded out by PAD', () => {
    const corners = resizeCorners(geo)
    expect(corners).toEqual([
      { x: 100 - PAD,       y: 100 - PAD },
      { x: 300 + PAD,       y: 100 - PAD },
      { x: 300 + PAD,       y: 250 + PAD },
      { x: 100 - PAD,       y: 250 + PAD },
    ])
  })
})

describe('applyResize — tt_xy_follow_resize', () => {
  const placeXy = (id = 'xy1') => place(new Y.Doc(), freshLayer(), id, 'xy_fixture', XY_SVG, 100, 50)
  const part = (toyEl, id) => toyEl.querySelector(`#${toyEl.getAttribute('data-id')}__${id}`)

  test('moves a circle’s centre in proportion to the new size, keeping its radius', () => {
    const toyEl = placeXy()
    applyResize(toyEl, 0, 0, 400, 300)
    const dot = part(toyEl, 'dot')
    expect(dot.getAttribute('cx')).toBe('200')
    expect(dot.getAttribute('cy')).toBe('120')
    expect(dot.getAttribute('r')).toBe('10')
  })

  test('keeps a sized element’s centre proportional, not its top-left, and keeps its size', () => {
    const toyEl = placeXy()
    applyResize(toyEl, 0, 0, 400, 300)
    const slot = part(toyEl, 'slot')
    expect(slot.getAttribute('x')).toBe('190')    // centre 100 -> 200
    expect(slot.getAttribute('y')).toBe('220')    // centre 75 -> 225
    expect(slot.getAttribute('width')).toBe('20')
    expect(slot.getAttribute('height')).toBe('10')
  })

  test('leaves percentages and unclassed parts alone', () => {
    const toyEl = placeXy()
    applyResize(toyEl, 0, 0, 400, 300)
    expect(part(toyEl, 'pct').getAttribute('cx')).toBe('50%')
    expect(part(toyEl, 'label').getAttribute('x')).toBe('10')
  })

  test('makes the toy reflow: its viewBox takes the new size', () => {
    const toyEl = placeXy()
    applyResize(toyEl, 0, 0, 400, 300)
    expect(toyEl.querySelector('svg').getAttribute('viewBox')).toBe('0 0 400 300')
  })

  test('a run of resizes back to the start size puts parts back where they began', () => {
    const toyEl = placeXy()
    for (const [w, h] of [[300, 170], [137, 91], [55, 260], [200, 100]]) applyResize(toyEl, 0, 0, w, h)
    const dot = part(toyEl, 'dot'), slot = part(toyEl, 'slot')
    expect(Number(dot.getAttribute('cx'))).toBeCloseTo(100, 2)
    expect(Number(dot.getAttribute('cy'))).toBeCloseTo(40, 2)
    expect(Number(slot.getAttribute('x'))).toBeCloseTo(90, 2)
    expect(Number(slot.getAttribute('y'))).toBeCloseTo(70, 2)
  })

  test('a size clamped at the minimum still scales by what was actually applied', () => {
    const toyEl = placeXy()
    applyResize(toyEl, 0, 0, 5, 5)                 // clamps to the minimum
    applyResize(toyEl, 0, 0, 200, 100)
    expect(Number(part(toyEl, 'dot').getAttribute('cx'))).toBeCloseTo(100, 2)
  })

  test('resizing a container does not move a contained toy’s own tt_xy_follow_resize parts', () => {
    const ydoc = new Y.Doc()
    const layerEl = freshLayer()
    const trayEl = place(ydoc, layerEl, 'outer', 'tray_fixture', TRAY_SVG, 300, 300)
    place(ydoc, layerEl, 'inner', 'xy_fixture', XY_SVG, 100, 50)
    reparentEl(layerEl, 'inner', 'outer')

    applyResize(trayEl, 0, 0, 400, 300)

    expect(layerEl.querySelector('#inner__dot').getAttribute('cx')).toBe('100')
  })
})

describe('applyResize — nested-toy isolation (ownYClassSelector)', () => {
  // Regression coverage for the id-prefix-matching rewrite of
  // findWhFollowResizeYEls/findContentsGroupYEl: resizing a tray must only
  // ever touch that tray's OWN tt_wh_follow_resize elements, never a nested
  // tray's — no matter how deep the nesting goes. A one-level, unprefixed
  // class scan would get this right for depth 1 by accident (nested toys
  // live inside .tt_contents, one level further in than a bare scan
  // reaches) but wrong at depth 2+, which is what these tests pin down.

  test('resizing an outer tray does not touch a directly-nested inner tray\u2019s own tt_wh_follow_resize element', () => {
    const ydoc = new Y.Doc()
    const layerEl = freshLayer()
    place(ydoc, layerEl, 'outer', 'tray_fixture', TRAY_SVG, 100, 100)
    place(ydoc, layerEl, 'inner', 'tray_fixture', TRAY_SVG, 100, 100)
    reparentEl(layerEl, 'inner', 'outer')

    applyResize(layerEl.querySelector('[data-id="outer"]'), 40, 50, 300, 220)

    const outerBg = layerEl.querySelector('[data-id="outer"] .outer__tt_wh_follow_resize')
    const innerBg = layerEl.querySelector('[data-id="inner"] .inner__tt_wh_follow_resize')
    expect(outerBg.getAttribute('width')).toBe('300')
    expect(outerBg.getAttribute('height')).toBe('220')
    // The inner tray was never resized — still its native 200x150 size.
    expect(innerBg.getAttribute('width')).toBe('200')
    expect(innerBg.getAttribute('height')).toBe('150')
  })

  test('resizing an outer tray does not touch a doubly-nested (tray-in-tray-in-tray) tt_wh_follow_resize element', () => {
    const ydoc = new Y.Doc()
    const layerEl = freshLayer()
    place(ydoc, layerEl, 'outer', 'tray_fixture', TRAY_SVG, 100, 100)
    place(ydoc, layerEl, 'mid', 'tray_fixture', TRAY_SVG, 100, 100)
    place(ydoc, layerEl, 'inner', 'tray_fixture', TRAY_SVG, 100, 100)
    reparentEl(layerEl, 'mid', 'outer')
    reparentEl(layerEl, 'inner', 'mid')

    applyResize(layerEl.querySelector('[data-id="outer"]'), 0, 0, 400, 400)

    const midBg   = layerEl.querySelector('[data-id="mid"] .mid__tt_wh_follow_resize')
    const innerBg = layerEl.querySelector('[data-id="inner"] .inner__tt_wh_follow_resize')
    // Neither the mid nor the doubly-nested inner tray were touched —
    // a naive full recursive walk matching the BARE "tt_wh_follow_resize"
    // class (rather than the id-prefixed one) would have caught both.
    expect(midBg.getAttribute('width')).toBe('200')
    expect(innerBg.getAttribute('width')).toBe('200')
  })

  test('resizing the innermost tray of a nest only touches its own element, not its ancestors\u2019', () => {
    const ydoc = new Y.Doc()
    const layerEl = freshLayer()
    place(ydoc, layerEl, 'outer', 'tray_fixture', TRAY_SVG, 100, 100)
    place(ydoc, layerEl, 'inner', 'tray_fixture', TRAY_SVG, 100, 100)
    reparentEl(layerEl, 'inner', 'outer')

    applyResize(layerEl.querySelector('[data-id="inner"]'), 0, 0, 90, 90)

    const outerBg = layerEl.querySelector('[data-id="outer"] .outer__tt_wh_follow_resize')
    const innerBg = layerEl.querySelector('[data-id="inner"] .inner__tt_wh_follow_resize')
    expect(innerBg.getAttribute('width')).toBe('90')
    expect(outerBg.getAttribute('width')).toBe('200') // untouched
  })
})
