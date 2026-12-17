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
<svg xmlns="http://www.w3.org/2000/svg" width="150" height="225" viewBox="0 0 100 150" id="scaling_fixture" class="scaling_fixture tt-mode-resize">
  <circle cx="50" cy="75" r="40" />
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
    expect(resizeLimits(trayEl)).toEqual({ min: { w: 50, h: 60 }, max: { w: 300, h: 250 } })
  })

  test('resizeLimits falls back to the layer defaults without the attributes', () => {
    const trayEl = place(new Y.Doc(), freshLayer(), 'tray1', 'tray_fixture', TRAY_SVG, 100, 100)
    expect(resizeLimits(trayEl)).toEqual({ min: { w: 30, h: 30 }, max: { w: 4000, h: 4000 } })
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
