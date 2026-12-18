/** hex_tile.svg: a flat-topped hexagon on js/tile.js, with positions layouts 0–7. */

// @vitest-environment jsdom
import * as fs from 'fs'
import * as path from 'path'
import { fileURLToPath } from 'url'
import * as Y from 'yjs'
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest'
import { ensureLayerId } from '../../src/op_layers.js'
import * as Toys from '../../src/layer_toys.js'
import {
  TOYS_LAYER, toolInitArgs, findEl, activateLayerToyScripts, makeLayerAPI, getSnapPoints,
  initializeToy, runInitializers, invokeMenuAction, getMenuActions, getTtStateSchema, editEl,
  applyRotate, ROTATE_SNAP_DEG, _clearSvgTextCache, _resetToyScriptState,
} from '../../src/layer_toys.js'
import { snapAngle } from '../../src/geometry.js'
import { toyTypeDef, paletteTools } from '../../src/toy_registry.js'
import { paramDefaults } from '../../src/tools-schema.js'

const SVG_NS  = 'http://www.w3.org/2000/svg'
const TABLE   = 'test-table'
const AUTHOR  = 'tester'
const __dir   = path.dirname(fileURLToPath(import.meta.url))
const TOY_DIR = path.resolve(__dir, '../../src/toy')

const HEX_SVG = fs.readFileSync(path.join(TOY_DIR, 'hex_tile.svg'), 'utf8')
const CARD_JS = fs.readFileSync(path.join(TOY_DIR, 'js/card.js'), 'utf8')
const TILE_JS = fs.readFileSync(path.join(TOY_DIR, 'js/tile.js'), 'utf8')

const R = 9
// Flat-topped, circumradius 50: 100 wide, 2 × inradius tall.
const INRADIUS = 25 * Math.sqrt(3)
const CX = 50, CY = INRADIUS
const NORMALS = [90, 30, -30, -90, 150, 210].map(d => [Math.cos(d * Math.PI / 180), Math.sin(d * Math.PI / 180)])
// Gap between a circle at (x, y) and the nearest side of the hexagon.
const edgeGap = ([x, y]) => INRADIUS - Math.max(...NORMALS.map(([nx, ny]) => nx * (x - CX) + ny * (y - CY))) - R

function freshLayer() {
  const layerEl = document.createElementNS(SVG_NS, 'g')
  layerEl.id = 'toys-layer'
  ensureLayerId(layerEl, TOYS_LAYER)
  return layerEl
}

async function placeHex(ydoc, layerEl, id, initArgs, at = { x: 0, y: 0 }) {
  await Toys.placeToy(ydoc, layerEl, { id, toyType: 'hex_tile', x: at.x, y: at.y, color: '#e8d9b5' },
    { authorId: AUTHOR, tableId: TABLE })
  activateLayerToyScripts(ydoc, layerEl)
  await new Promise(r => setTimeout(r, 0))
  const el = findEl(layerEl, id)
  initializeToy(ydoc, layerEl, el, 'hex_tile', AUTHOR, TABLE, initArgs)
  return el
}

const circles = (el) => [...el.querySelectorAll(':scope > svg > .tt_rotor > .tt_positions circle')]
const layoutsOf = (el) => [...el.querySelectorAll(':scope > svg > .tt_rotor > .tt_positions > .layout')]
const layoutOf = (el) => {
  expect(layoutsOf(el)).toEqual([])
  const ns = new Set(circles(el).map(c => c.id.match(/l(\d)_pos\d$/)[1]))
  expect(ns.size).toBeLessThanOrEqual(1)
  return 'layout_' + (ns.size ? [...ns][0] : 0)
}
const fills = (el) => ({
  front: el.querySelector(':scope > svg .card_front > .face').getAttribute('fill'),
  back:  el.querySelector(':scope > svg .card_back > .face').getAttribute('fill'),
})
const topFace = (el) => el.querySelector(':scope > svg .card_front + .card_back') ? 'back' : 'front'

beforeEach(() => {
  _clearSvgTextCache()
  _resetToyScriptState()
  delete globalThis.tile
  delete globalThis.card
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    if (url === 'toy/hex_tile.svg') return { ok: true, text: async () => HEX_SVG }
    if (url === 'toy/js/card.js')   return { ok: true, text: async () => CARD_JS }
    if (url === 'toy/js/tile.js')   return { ok: true, text: async () => TILE_JS }
    throw new Error(`unexpected fetch: ${url}`)
  }))
})
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('hex_tile — tool entry', () => {
  test('is registered after the square tile, with positions 0–7 set only when added', () => {
    const palette = paletteTools().map(t => t.toyType)
    expect(palette.indexOf('hex_tile')).toBe(palette.indexOf('square_tile') + 1)
    const def = toyTypeDef('hex_tile')
    expect(def.url).toBe('toy/hex_tile.svg')
    expect(paramDefaults(def.params)).toMatchObject({ fill: '#e8d9b5', back_fill: '#8a7445', positions: 1 })
    expect(def.params.properties.positions).toMatchObject({ type: 'integer', minimum: 0, maximum: 7, 'x-show': ['add'] })
    expect(toolInitArgs(def, { fill: '#111111', back_fill: '#222222', positions: 6 }, '#000'))
      .toMatchObject({ color: '#111111', back_fill: '#222222', positions: 6 })
  })
})

describe('hex_tile — file layout', () => {
  const doc = new DOMParser().parseFromString(HEX_SVG, 'image/svg+xml')
  const root = doc.documentElement
  const rotor = root.querySelector(':scope > .tt_rotor')
  const layouts = [...rotor.querySelectorAll(':scope > .tt_positions > .layout')]
  const pts = (n) => [...layouts[n].querySelectorAll('circle')]
    .map(c => [Number(c.getAttribute('cx')), Number(c.getAttribute('cy'))])

  test('is 300 px corner to corner over a 100-unit viewBox, flat-topped, and rotatable', () => {
    expect(root.getAttribute('width')).toBe('300')
    const [, , w, h] = root.getAttribute('viewBox').split(' ').map(Number)
    expect(w).toBe(100)
    expect(h).toBeCloseTo(2 * INRADIUS, 1)
    expect(Number(root.getAttribute('height'))).toBeCloseTo(3 * h, 1)
    expect(root.classList.contains('tt_able_rotate')).toBe(true)
    const corners = rotor.querySelector('.card_front > .face').getAttribute('points').split(' ')
      .map(p => p.split(',').map(Number))
    expect(corners).toHaveLength(6)
    for (const [x, y] of corners) expect(Math.hypot(x - CX, y - CY)).toBeCloseTo(50, 1)
    expect(corners.filter(([, y]) => Math.abs(y) < 0.1)).toHaveLength(2)
  })

  test('back, front, then positions on top; both faces are the same hexagon', () => {
    expect([...rotor.children].map(c => c.getAttribute('class'))).toEqual(['card_back', 'card_front', 'tt_positions'])
    expect(rotor.querySelector('.card_back > .face').getAttribute('points'))
      .toBe(rotor.querySelector('.card_front > .face').getAttribute('points'))
  })

  test('uses card.js and tile.js, with no script of its own', () => {
    expect([...root.querySelectorAll(':scope > script')].map(s => [s.getAttribute('data-namespace'), s.getAttribute('src')]))
      .toEqual([['card', 'js/card.js'], ['tile', 'js/tile.js']])
  })

  test('layouts 0–7 hold that many circles of r 9, and only layout 1 shows', () => {
    expect(layouts.map(g => g.getAttribute('class'))).toEqual([...Array(8).keys()].map(n => `layout layout_${n}`))
    layouts.forEach((g, n) => expect(g.querySelectorAll('circle').length, `layout ${n}`).toBe(n))
    expect(layouts.filter(g => g.getAttribute('display') !== 'none')).toEqual([layouts[1]])
    expect([...rotor.querySelectorAll('circle')].every(c => c.getAttribute('r') === String(R))).toBe(true)
    expect(rotor.querySelector('.tt_positions').getAttribute('data-tt-matches')).toBe('.toy')
  })

  test('every circle is inside the hexagon, and no two overlap', () => {
    layouts.forEach((_, n) => {
      const p = pts(n)
      for (const q of p) expect(edgeGap(q), `layout ${n}`).toBeGreaterThan(0)
      for (let i = 0; i < p.length; i++) for (let j = i + 1; j < p.length; j++) {
        expect(Math.hypot(p[i][0] - p[j][0], p[i][1] - p[j][1]), `layout ${n}`).toBeGreaterThan(2 * R)
      }
    })
  })

  test.each([3, 5, 6, 7])('layout %i: the gap between neighbours equals the gap to the nearest side', (n) => {
    const p = pts(n)
    const gapToSide = Math.min(...p.map(edgeGap))
    let nearest = Infinity
    for (let i = 0; i < p.length; i++) for (let j = i + 1; j < p.length; j++) {
      nearest = Math.min(nearest, Math.hypot(p[i][0] - p[j][0], p[i][1] - p[j][1]))
    }
    expect(nearest - 2 * R).toBeCloseTo(gapToSide, 1)
  })

  test('the triangle is centred on the hexagon and points at its top side', () => {
    const p = pts(3)
    expect(p.reduce((s, [x]) => s + x, 0) / 3).toBeCloseTo(CX, 1)
    expect(p.reduce((s, [, y]) => s + y, 0) / 3).toBeCloseTo(CY, 1)
    expect(p[0][0]).toBeCloseTo(CX, 2)
    expect(p[0][1]).toBeLessThan(CY)
  })

  test('the six-ring points at the corners, and the pair is its left and right points', () => {
    for (const [x, y] of pts(6)) {
      const deg = Math.atan2(y - CY, x - CX) * 180 / Math.PI
      expect(Math.abs(((deg % 60) + 60) % 60 - 0) < 0.5 || Math.abs(((deg % 60) + 60) % 60 - 60) < 0.5).toBe(true)
    }
    expect(pts(2)).toEqual(pts(6).filter(([, y]) => Math.abs(y - CY) < 0.01))
  })

  test('layout 4 is the centres of the tile box’s quadrants, and 5 is that shape pulled in, plus the centre', () => {
    expect(pts(4).map(([x, y]) => [x, Math.round(y * 100) / 100]))
      .toEqual([[25, Math.round(CY / 2 * 100) / 100], [75, Math.round(CY / 2 * 100) / 100],
                [25, Math.round(CY * 1.5 * 100) / 100], [75, Math.round(CY * 1.5 * 100) / 100]])
    const five = pts(5)
    expect(five).toContainEqual([50, Math.round(CY * 100) / 100])
    const k = (five[0][0] - CX) / (pts(4)[0][0] - CX)
    expect(k).toBeGreaterThan(0)
    expect(k).toBeLessThan(1)
    expect((five[0][1] - CY) / (pts(4)[0][1] - CY)).toBeCloseTo(k, 2)
  })

  test('each layout is in reading order', () => {
    layouts.forEach((_, n) => {
      const p = pts(n)
      const sorted = [...p].sort((a, b) => (Math.round((a[1] - b[1]) * 100)) || (a[0] - b[0]))
      expect(p, `layout ${n}`).toEqual(sorted)
    })
  })
})

describe('hex_tile — initialize', () => {
  test.each([...Array(8).keys()])('positions: %i keeps that layout as bare circles', async (n) => {
    const ydoc = new Y.Doc()
    const layerEl = freshLayer()
    const el = await placeHex(ydoc, layerEl, 'h1', { positions: n })
    expect(layoutOf(el)).toBe(`layout_${n}`)
    expect(el.querySelectorAll(':scope > svg > .tt_rotor > .tt_positions > circle').length).toBe(n)
  })

  test.each([8, 9, -1, 2.5, undefined])('positions %p, which the hex has no layout for, falls back to 1', async (positions) => {
    const ydoc = new Y.Doc()
    const layerEl = freshLayer()
    const el = await placeHex(ydoc, layerEl, 'h1', { positions })
    expect(layoutOf(el)).toBe('layout_1')
  })

  test('sets the front and back colours, and a second initialize changes nothing', async () => {
    const ydoc = new Y.Doc()
    const layerEl = freshLayer()
    const el = await placeHex(ydoc, layerEl, 'h1', { color: '#336699', back_fill: '#993322', positions: 7 })
    expect(fills(el)).toEqual({ front: '#336699', back: '#993322' })
    const before = el.innerHTML
    runInitializers(el, 'hex_tile', { positions: 2, color: '#000000' })
    expect(el.innerHTML).toBe(before)
  })
})

describe('hex_tile — on the table', () => {
  test('offers its circles as snap points, the centre at the hexagon’s centre', async () => {
    const ydoc = new Y.Doc()
    const layerEl = freshLayer()
    const el = await placeHex(ydoc, layerEl, 'h1', { positions: 7 }, { x: 400, y: 400 })
    const svg = el.querySelector(':scope > svg')
    const ox = Number(svg.getAttribute('x')), oy = Number(svg.getAttribute('y'))
    const pts = getSnapPoints(layerEl).filter(p => p.ownerId === 'h1')
    expect(pts.length).toBe(7)
    expect(pts.every(p => Math.abs(p.snapRadius - 27) < 1e-6)).toBe(true)
    const centre = pts.find(p => Math.abs(p.cx - (ox + 150)) < 0.5)
    expect(centre.cy).toBeCloseTo(oy + 3 * CY, 0)
  })

  test('15° steps reach 60°, and a 60° turn lands the ring on its own points', async () => {
    expect(snapAngle(60, ROTATE_SNAP_DEG)).toBe(60)
    expect(snapAngle(52, ROTATE_SNAP_DEG)).toBe(45)
    const ydoc = new Y.Doc()
    const layerEl = freshLayer()
    const el = await placeHex(ydoc, layerEl, 'h1', { positions: 6 }, { x: 400, y: 400 })
    const key = () => getSnapPoints(layerEl).filter(p => p.ownerId === 'h1')
      .map(p => [Math.round(p.cx), Math.round(p.cy)]).sort((a, b) => a[0] - b[0] || a[1] - b[1])
    const before = key()
    applyRotate(el, 60)
    expect(el.querySelector(':scope > svg > .tt_rotor').getAttribute('transform')).toMatch(/^rotate\(60 50 43\.3/)
    const after = key()
    after.forEach(([x, y], i) => {
      expect(Math.abs(x - before[i][0])).toBeLessThanOrEqual(1)
      expect(Math.abs(y - before[i][1])).toBeLessThanOrEqual(1)
    })
  })

  test('Flip is its only action, runs on double-click, and turns it over and back', async () => {
    const ydoc = new Y.Doc()
    const layerEl = freshLayer()
    const el = await placeHex(ydoc, layerEl, 'h1', { positions: 3 })
    expect(getMenuActions(el).map(a => [a.namespace, a.key])).toEqual([['tile', 'Flip']])
    const api = makeLayerAPI(ydoc, () => layerEl, { id: AUTHOR }, TABLE)
    expect(api.doubleClickAction(el)).toMatchObject({ namespace: 'tile', key: 'Flip' })
    const flip = () => invokeMenuAction(ydoc, layerEl, findEl(layerEl, 'h1'), 'tile', 'Flip', {}, AUTHOR, TABLE)
    expect(topFace(el)).toBe('front')
    flip()
    expect(topFace(findEl(layerEl, 'h1'))).toBe('back')
    flip()
    expect(topFace(findEl(layerEl, 'h1'))).toBe('front')
  })

  test('the Edit panel edits both colours', async () => {
    const ydoc = new Y.Doc()
    const layerEl = freshLayer()
    const el = await placeHex(ydoc, layerEl, 'h1', { color: '#336699', back_fill: '#993322' })
    expect(getTtStateSchema(el)).toMatchObject({ front_color: '#336699', back_color: '#993322' })
    editEl(el, { front_color: '#0000ff', back_color: '#00ff00' })
    expect(fills(el)).toEqual({ front: '#0000ff', back: '#00ff00' })
  })
})
