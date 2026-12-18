/** square_tile.svg: initialize prunes to one positions layout; flip, edit and clone keep it. */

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
  selectorMatchesToy, _clearSvgTextCache, _resetToyScriptState,
} from '../../src/layer_toys.js'
import { toyTypeDef, paletteTools } from '../../src/toy_registry.js'
import { paramDefaults } from '../../src/tools-schema.js'
import * as Events from '../../src/events.js'
import { buildSpokes } from '../../src/ui_radial.js'

const SVG_NS  = 'http://www.w3.org/2000/svg'
const TABLE   = 'test-table'
const AUTHOR  = 'tester'
const __dir   = path.dirname(fileURLToPath(import.meta.url))
const TOY_DIR = path.resolve(__dir, '../../src/toy')

const TILE_SVG   = fs.readFileSync(path.join(TOY_DIR, 'square_tile.svg'), 'utf8')
const SUPPLY_SVG = fs.readFileSync(path.join(TOY_DIR, 'supply.svg'), 'utf8')
const CARD_JS    = fs.readFileSync(path.join(TOY_DIR, 'js/card.js'), 'utf8')
const TILE_JS    = fs.readFileSync(path.join(TOY_DIR, 'js/tile.js'), 'utf8')

const R = 9

function freshLayer() {
  const layerEl = document.createElementNS(SVG_NS, 'g')
  layerEl.id = 'toys-layer'
  ensureLayerId(layerEl, TOYS_LAYER)
  return layerEl
}

async function placeTile(ydoc, layerEl, id, initArgs, at = { x: 0, y: 0 }) {
  await Toys.placeToy(ydoc, layerEl, { id, toyType: 'square_tile', x: at.x, y: at.y, color: '#e8d9b5' },
    { authorId: AUTHOR, tableId: TABLE })
  activateLayerToyScripts(ydoc, layerEl)
  await new Promise(r => setTimeout(r, 0))
  const el = findEl(layerEl, id)
  initializeToy(ydoc, layerEl, el, 'square_tile', AUTHOR, TABLE, initArgs)
  return el
}

const count = (el, sel) => el.querySelectorAll(sel).length
const circles = (el) => [...el.querySelectorAll(':scope > svg > .tt_rotor > .tt_positions circle')]
const layoutsOf = (el) => [...el.querySelectorAll(':scope > svg > .tt_rotor > .tt_positions > .layout')]
// initialize unwraps the kept layout, so it is read back from circle ids
// (l<n>_pos<i>); no circles means layout 0.
const layoutOf = (el) => {
  expect(layoutsOf(el)).toEqual([])
  const ns = new Set(circles(el).map(c => c.id.match(/l(\d)_pos\d$/)[1]))
  expect(ns.size).toBeLessThanOrEqual(1)
  return 'layout_' + (ns.size ? [...ns][0] : 0)
}
const fills = (el) => ({
  front: el.querySelector(':scope > svg .card_front rect').getAttribute('fill'),
  back:  el.querySelector(':scope > svg .card_back rect').getAttribute('fill'),
})
const topFace = (el) => el.querySelector(':scope > svg .card_front + .card_back') ? 'back' : 'front'

beforeEach(() => {
  _clearSvgTextCache()
  _resetToyScriptState()
  delete globalThis.tile
  delete globalThis.card
  delete globalThis.supply
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    if (url === 'toy/square_tile.svg') return { ok: true, text: async () => TILE_SVG }
    if (url === 'toy/supply.svg')      return { ok: true, text: async () => SUPPLY_SVG }
    if (url === 'toy/js/card.js')      return { ok: true, text: async () => CARD_JS }
    if (url === 'toy/js/tile.js')      return { ok: true, text: async () => TILE_JS }
    throw new Error(`unexpected fetch: ${url}`)
  }))
})
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('square_tile — tool entry', () => {
  test('is registered, and passes positions and back_fill through as add-only init args', () => {
    const def = paletteTools().find(t => t.toyType === 'square_tile')
    expect(toyTypeDef('square_tile')).toBe(def)
    expect(def.url).toBe('toy/square_tile.svg')
    expect(paramDefaults(def.params)).toMatchObject({ fill: '#e8d9b5', back_fill: '#8a7445', positions: 1 })
    expect(def.params.properties.positions).toMatchObject({ type: 'integer', minimum: 0, maximum: 9, 'x-show': ['add'] })
    expect(def.params.properties.back_fill).toMatchObject({ type: 'string', format: 'color', 'x-show': ['add'] })
    expect(toolInitArgs(def, { fill: '#111111', back_fill: '#222222', positions: 7 }, '#000'))
      .toMatchObject({ color: '#111111', back_fill: '#222222', positions: 7 })
  })
})

describe('square_tile — file layout', () => {
  const doc = new DOMParser().parseFromString(TILE_SVG, 'image/svg+xml')
  const root = doc.documentElement
  const rotor = root.querySelector(':scope > .tt_rotor')
  const layouts = [...rotor.querySelectorAll(':scope > .tt_positions > .layout')]
  const pts = (n) => [...layouts[n].querySelectorAll('circle')]
    .map(c => [Number(c.getAttribute('cx')), Number(c.getAttribute('cy'))])

  test('is 300×300 px over a 100-unit viewBox, and rotatable', () => {
    expect(root.getAttribute('width')).toBe('300')
    expect(root.getAttribute('height')).toBe('300')
    expect(root.getAttribute('viewBox')).toBe('0 0 100 100')
    expect(root.classList.contains('tt_able_rotate')).toBe(true)
  })

  test('back, front, then positions on top of both, front drawn last so it starts face up', () => {
    expect([...rotor.children].map(c => c.getAttribute('class'))).toEqual(['card_back', 'card_front', 'tt_positions'])
  })

  test('layouts 0–9 hold that many circles, and only layout 1 shows, for the button icon', () => {
    expect(layouts.map(g => g.getAttribute('class'))).toEqual([...Array(10).keys()].map(n => `layout layout_${n}`))
    layouts.forEach((g, n) => expect(g.querySelectorAll('circle').length, `layout ${n}`).toBe(n))
    expect(layouts.filter(g => g.getAttribute('display') !== 'none')).toEqual([layouts[1]])
  })

  test('the positions accept any toy and carry no data-snap-radius; each circle is r 9', () => {
    const g = rotor.querySelector('.tt_positions')
    expect(g.getAttribute('data-tt-matches')).toBe('.toy')
    expect(g.getAttribute('data-bounpos-type')).toBe('pos-set')
    expect(g.hasAttribute('data-snap-radius')).toBe(false)
    expect([...g.querySelectorAll('circle')].every(c => c.getAttribute('r') === String(R))).toBe(true)
  })

  test('circle ids are unique', () => {
    const ids = [...root.querySelectorAll('[id]')].map(e => e.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  test('every circle is inside the tile, and no two snap circles overlap', () => {
    layouts.forEach((_, n) => {
      const p = pts(n)
      for (const [x, y] of p) {
        expect(Math.min(x, y, 100 - x, 100 - y), `layout ${n}`).toBeGreaterThan(R)
      }
      for (let i = 0; i < p.length; i++) for (let j = i + 1; j < p.length; j++) {
        expect(Math.hypot(p[i][0] - p[j][0], p[i][1] - p[j][1]), `layout ${n}`).toBeGreaterThan(2 * R)
      }
    })
  })

  test.each([5, 6, 7, 8, 9])('layout %i: the gap between neighbours equals the gap to the edge', (n) => {
    const p = pts(n)
    const edgeGap = Math.min(...p.map(([x, y]) => Math.min(x, y, 100 - x, 100 - y))) - R
    let nearest = Infinity
    for (let i = 0; i < p.length; i++) for (let j = i + 1; j < p.length; j++) {
      nearest = Math.min(nearest, Math.hypot(p[i][0] - p[j][0], p[i][1] - p[j][1]))
    }
    expect(nearest - 2 * R).toBeCloseTo(edgeGap, 1)
  })

  test('each layout is in reading order: top to bottom, then left to right', () => {
    layouts.forEach((_, n) => {
      const p = pts(n)
      const sorted = [...p].sort((a, b) => (a[1] - b[1]) || (a[0] - b[0]))
      expect(p, `layout ${n}`).toEqual(sorted)
    })
  })
})

describe('square_tile — initialize', () => {
  test.each([...Array(10).keys()])('positions: %i keeps that layout as bare circles, with no layout groups', async (n) => {
    const ydoc = new Y.Doc()
    const layerEl = freshLayer()
    const el = await placeTile(ydoc, layerEl, 't1', { positions: n })
    expect(layoutOf(el)).toBe(`layout_${n}`)
    expect(circles(el).length).toBe(n)
    expect(el.querySelectorAll(':scope > svg > .tt_rotor > .tt_positions > circle').length).toBe(n)
    expect(count(el, '[display="none"]')).toBe(0)
  })

  test.each([
    [undefined, 'missing'], [null, 'null'], ['', 'empty'], [10, 'too high'], [-1, 'negative'],
    [2.5, 'fractional'], ['x', 'not a number'],
  ])('positions %p (%s) falls back to 1', async (positions) => {
    const ydoc = new Y.Doc()
    const layerEl = freshLayer()
    const el = await placeTile(ydoc, layerEl, 't1', { positions })
    expect(layoutOf(el)).toBe('layout_1')
  })

  test('a numeric string from a slider works', async () => {
    const ydoc = new Y.Doc()
    const layerEl = freshLayer()
    const el = await placeTile(ydoc, layerEl, 't1', { positions: '4' })
    expect(layoutOf(el)).toBe('layout_4')
  })

  test('no init args at all gives one centre position and the file colours', async () => {
    const ydoc = new Y.Doc()
    const layerEl = freshLayer()
    const el = await placeTile(ydoc, layerEl, 't1', undefined)
    expect(layoutOf(el)).toBe('layout_1')
    expect(fills(el)).toEqual({ front: '#e8d9b5', back: '#8a7445' })
  })

  test('sets the front from color and the back from back_fill', async () => {
    const ydoc = new Y.Doc()
    const layerEl = freshLayer()
    const el = await placeTile(ydoc, layerEl, 't1', { color: '#336699', back_fill: '#993322', positions: 3 })
    expect(fills(el)).toEqual({ front: '#336699', back: '#993322' })
  })

  test('on a tile already pruned, changes nothing, whatever it is passed', async () => {
    const ydoc = new Y.Doc()
    const layerEl = freshLayer()
    const el = await placeTile(ydoc, layerEl, 't1', { positions: 6, color: '#336699' })
    const before = el.innerHTML
    runInitializers(el, 'square_tile', undefined)
    runInitializers(el, 'square_tile', {})
    runInitializers(el, 'square_tile', { positions: 9, color: '#000000', back_fill: '#ffffff' })
    expect(el.innerHTML).toBe(before)
  })

  test('layout 0 survives a second initialize too', async () => {
    const ydoc = new Y.Doc()
    const layerEl = freshLayer()
    const el = await placeTile(ydoc, layerEl, 't1', { positions: 0 })
    runInitializers(el, 'square_tile', { positions: 9 })
    expect(layoutOf(el)).toBe('layout_0')
    expect(circles(el).length).toBe(0)
  })
})

describe('square_tile — positions on the table', () => {
  test('offers its circles as snap points, 27 px radius, at 3 px per unit', async () => {
    const ydoc = new Y.Doc()
    const layerEl = freshLayer()
    const el = await placeTile(ydoc, layerEl, 't1', { positions: 9 }, { x: 400, y: 400 })
    const svg = el.querySelector(':scope > svg')
    const ox = Number(svg.getAttribute('x')), oy = Number(svg.getAttribute('y'))
    const pts = getSnapPoints(layerEl).filter(p => p.ownerId === 't1')
    expect(pts.length).toBe(9)
    expect(pts.every(p => Math.abs(p.snapRadius - 27) < 1e-6)).toBe(true)
    const centre = pts[4]
    expect(centre.cx).toBeCloseTo(ox + 150, 6)
    expect(centre.cy).toBeCloseTo(oy + 150, 6)
  })

  test('a blank tile offers none', async () => {
    const ydoc = new Y.Doc()
    const layerEl = freshLayer()
    await placeTile(ydoc, layerEl, 't1', { positions: 0 })
    expect(getSnapPoints(layerEl).filter(p => p.ownerId === 't1')).toEqual([])
  })

  test('another tile matches its positions', async () => {
    const ydoc = new Y.Doc()
    const layerEl = freshLayer()
    await placeTile(ydoc, layerEl, 't1', { positions: 1 })
    const other = await placeTile(ydoc, layerEl, 't2', { positions: 1 }, { x: 600, y: 0 })
    const pt = getSnapPoints(layerEl).find(p => p.ownerId === 't1')
    expect(selectorMatchesToy(pt.matches, other)).toBe(true)
  })
})

describe('square_tile — flip', () => {
  test('Flip is its only action, runs on double-click, and has no radial spoke', async () => {
    const ydoc = new Y.Doc()
    const layerEl = freshLayer()
    const el = await placeTile(ydoc, layerEl, 't1', { positions: 4 })
    expect(getMenuActions(el).map(a => a.key)).toEqual(['Flip'])
    const api = makeLayerAPI(ydoc, () => layerEl, { id: AUTHOR }, TABLE)
    expect(api.doubleClickAction(el)).toMatchObject({ namespace: 'tile', key: 'Flip' })
    const items = Object.entries(globalThis.tile.menu).map(([key, m]) => ({
      namespace: 'tile', key, label: key, enabled: m.applicable(el), radial: m.radial,
    }))
    const { spokes, error } = buildSpokes(items)
    expect(error).toBeUndefined()
    expect(spokes).toEqual([])
  })

  test('starts face up, and Flip turns it over and back', async () => {
    const ydoc = new Y.Doc()
    const layerEl = freshLayer()
    const el = await placeTile(ydoc, layerEl, 't1', { positions: 4 })
    const flip = () => invokeMenuAction(ydoc, layerEl, findEl(layerEl, 't1'), 'tile', 'Flip', {}, AUTHOR, TABLE)
    expect(topFace(el)).toBe('front')
    flip()
    expect(topFace(findEl(layerEl, 't1'))).toBe('back')
    flip()
    expect(topFace(findEl(layerEl, 't1'))).toBe('front')
  })

  test('face down keeps its positions, on top of both faces', async () => {
    const ydoc = new Y.Doc()
    const layerEl = freshLayer()
    await placeTile(ydoc, layerEl, 't1', { positions: 4 })
    const before = getSnapPoints(layerEl).filter(p => p.ownerId === 't1')
    invokeMenuAction(ydoc, layerEl, findEl(layerEl, 't1'), 'tile', 'Flip', {}, AUTHOR, TABLE)
    const el = findEl(layerEl, 't1')
    expect(topFace(el)).toBe('back')
    expect(el.querySelector(':scope > svg > .tt_rotor > :last-child').classList.contains('tt_positions')).toBe(true)
    expect(getSnapPoints(layerEl).filter(p => p.ownerId === 't1')).toEqual(before)
  })
})

describe('square_tile — edit', () => {
  test('the Edit panel offers front and back colours and applies them', async () => {
    const ydoc = new Y.Doc()
    const layerEl = freshLayer()
    const el = await placeTile(ydoc, layerEl, 't1', { color: '#336699', back_fill: '#993322', positions: 2 })
    const schema = getTtStateSchema(el)
    expect(schema).toMatchObject({ front_color: '#336699', back_color: '#993322' })
    expect(schema.types.front_color).toMatchObject({ type: 'string', format: 'color' })
    expect(schema.types.back_color).toMatchObject({ type: 'string', format: 'color' })
    expect(schema.types.positions).toBeUndefined()

    editEl(el, { back_color: '#00ff00' })
    expect(fills(el)).toEqual({ front: '#336699', back: '#00ff00' })
    editEl(el, { front_color: '#0000ff' })
    expect(fills(el)).toEqual({ front: '#0000ff', back: '#00ff00' })
    expect(layoutOf(el)).toBe('layout_2')
  })
})

describe('square_tile — supply clone', () => {
  function bindSupplyHarness(ydoc, layerEl) {
    const svgEl = { querySelector: (sel) => sel === '#toys-layer' ? layerEl : layerEl.querySelector(sel) }
    const fakeApp = {
      getYdoc: () => ydoc,
      user: { id: AUTHOR, name: AUTHOR, color: '#888', gradient: null },
      getTableId: () => TABLE,
      addLog: () => {},
    }
    return Events.init(fakeApp, svgEl, Toys, { toast: () => {}, refreshFromDoc: () => {} })
  }

  test('the clone keeps its layout, colours and face', async () => {
    const ydoc = new Y.Doc()
    const layerEl = freshLayer()
    await Toys.placeToy(ydoc, layerEl, { id: 'supply1', toyType: 'supply', x: 100, y: 100, color: '#fff' },
      { authorId: AUTHOR, tableId: TABLE })
    const tile = await placeTile(ydoc, layerEl, 'tile1',
      { positions: 7, color: '#336699', back_fill: '#993322' }, { x: 100, y: 600 })
    invokeMenuAction(ydoc, layerEl, tile, 'tile', 'Flip', {}, AUTHOR, TABLE)

    const api = makeLayerAPI(ydoc, () => layerEl, { id: AUTHOR }, TABLE)
    const supplyPoint = getSnapPoints(layerEl).find(p => p.ownerId === 'supply1')
    api.applyMoveCommit(api.find('tile1'), supplyPoint.cx, supplyPoint.cy)
    const supplyEl = findEl(layerEl, 'supply1')
    expect(supplyEl.getAttribute('data-below')).toBe('tile1')

    const unbind = bindSupplyHarness(ydoc, layerEl)
    invokeMenuAction(ydoc, layerEl, supplyEl, 'supply', 'Take', {}, AUTHOR, TABLE, { num: 1 })
    unbind()
    const clone = [...layerEl.querySelectorAll('[data-toy-type="square_tile"]')]
      .find(el => el.getAttribute('data-id') !== 'tile1')
    expect(clone).toBeTruthy()
    expect(layoutOf(clone)).toBe('layout_7')
    expect(circles(clone).length).toBe(7)
    expect(fills(clone)).toEqual({ front: '#336699', back: '#993322' })
    expect(topFace(clone)).toBe('back')
  })
})
