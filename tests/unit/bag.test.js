// @vitest-environment jsdom
import * as fs from 'fs'
import * as path from 'path'
import { fileURLToPath } from 'url'
import * as Y from 'yjs'
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest'
import { ensureLayerId } from '../../src/op_layers.js'
import {
  TOYS_LAYER, addToyEl, activateLayerToyScripts, reparentEl, findEl,
  getRadialItems, invokeMenuAction, computeResize, applyResize, runGesture, _clearSvgTextCache, _resetToyScriptState,
} from '../../src/layer_toys.js'
import { buildSpokes } from '../../src/ui_radial.js'
import { getOps } from '../../src/op_dag.js'

const SVG_NS  = 'http://www.w3.org/2000/svg'
const TABLE   = 'test-table'
const AUTHOR  = 'tester'
const __dir   = path.dirname(fileURLToPath(import.meta.url))
const TOY_DIR = path.resolve(__dir, '../../src/toy')

// The real, production toy files, as supply.test.js does.
const BAG_SVG  = fs.readFileSync(path.join(TOY_DIR, 'bag.svg'), 'utf8')
const CHIP_SVG = fs.readFileSync(path.join(TOY_DIR, 'chip.svg'), 'utf8')
const TRAY_JS  = fs.readFileSync(path.join(TOY_DIR, 'js/tray.js'), 'utf8')

function freshLayer() {
  const layerEl = document.createElementNS(SVG_NS, 'g')
  layerEl.id = 'toys-layer'
  ensureLayerId(layerEl, TOYS_LAYER)
  return layerEl
}

beforeEach(() => {
  _clearSvgTextCache()
  _resetToyScriptState()
  delete globalThis.bag
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    if (url === 'toy/bag.svg')    return { ok: true, text: async () => BAG_SVG }
    if (url === 'toy/chip.svg')   return { ok: true, text: async () => CHIP_SVG }
    if (url === 'toy/js/tray.js') return { ok: true, text: async () => TRAY_JS }
    throw new Error(`unexpected fetch: ${url}`)
  }))
})
afterEach(() => { vi.unstubAllGlobals() })

// A bag holding `count` chips.
async function bagOf(count) {
  const ydoc = new Y.Doc()
  const layerEl = freshLayer()
  addToyEl(ydoc, layerEl, { id: 'bag1', toyType: 'bag', x: 100, y: 100, color: '#fff' }, BAG_SVG)
  for (let i = 0; i < count; i++) {
    addToyEl(ydoc, layerEl, { id: `chip${i}`, toyType: 'chip', x: 100, y: 100, color: '#fff' }, CHIP_SVG)
    reparentEl(layerEl, `chip${i}`, 'bag1')
  }
  activateLayerToyScripts(ydoc, layerEl)
  await new Promise(r => setTimeout(r, 0))
  return { ydoc, layerEl, bagEl: findEl(layerEl, 'bag1') }
}

const loose = (layerEl) => layerEl.querySelectorAll(':scope > [data-toy-type="chip"]').length
const takeRadial = (bagEl) => getRadialItems(bagEl).find(i => i.key === 'Take').radial['How many']

describe('bag radial menu', () => {
  test("Take's max is the number of things in the bag", async () => {
    const { bagEl } = await bagOf(3)
    expect(takeRadial(bagEl)).toMatchObject({ min: 1, max: 3, default: 1 })
  })

  test('an empty bag greys Take out, with a range that still lays out', async () => {
    const { bagEl } = await bagOf(0)
    const items = getRadialItems(bagEl)
    expect(items.find(i => i.key === 'Take').enabled).toBe(false)
    expect(takeRadial(bagEl)).toMatchObject({ min: 1, max: 1 })
    expect(buildSpokes(items).error).toBeUndefined()
  })

  test('Take and Shake both get spokes', async () => {
    const { bagEl } = await bagOf(2)
    expect(buildSpokes(getRadialItems(bagEl)).spokes.map(s => s.key)).toEqual(['Take', 'Shake'])
  })

  test('Take with num: 2 pulls two out, in one op', async () => {
    const { ydoc, layerEl, bagEl } = await bagOf(3)
    const opsBefore = getOps(ydoc, TOYS_LAYER).size

    invokeMenuAction(ydoc, layerEl, bagEl, 'bag', 'Take', undefined, AUTHOR, TABLE, { num: 2 })

    expect(loose(layerEl)).toBe(2)
    expect(takeRadial(bagEl).max).toBe(1)
    expect(getOps(ydoc, TOYS_LAYER).size).toBe(opsBefore + 1)
  })

  test('asking for more than the bag holds takes what is there', async () => {
    const { ydoc, layerEl, bagEl } = await bagOf(2)

    invokeMenuAction(ydoc, layerEl, bagEl, 'bag', 'Take', undefined, AUTHOR, TABLE, { num: 5 })

    expect(loose(layerEl)).toBe(2)
  })

  test('a plain Take, with no pick, takes one', async () => {
    const { ydoc, layerEl, bagEl } = await bagOf(3)

    invokeMenuAction(ydoc, layerEl, bagEl, 'bag', 'Take', undefined, AUTHOR, TABLE)

    expect(loose(layerEl)).toBe(1)
  })
})

describe('bag resize', () => {
  const size = (bagEl) => ['width', 'height'].map(a => Number(bagEl.querySelector('svg').getAttribute(a)))

  test('a corner drag keeps its proportions, however often it is resized', async () => {
    const { bagEl } = await bagOf(0)
    const [w0, h0] = size(bagEl)
    for (const [px, py] of [[400, 150], [120, 500], [0, 0], [330, 170]]) {
      const [width, height] = size(bagEl)
      const r = computeResize('sel-resize', { x: 100, y: 100, width, height }, 2, px, py, bagEl)
      applyResize(bagEl, r.x, r.y, r.width, r.height)
      const [w, h] = size(bagEl)
      expect(Math.abs(w * h0 / w0 - h)).toBeLessThanOrEqual(1)
    }
    expect(size(bagEl)[0]).toBe(230)
  })

  test('its artwork follows the new size', async () => {
    const { bagEl } = await bagOf(0)
    applyResize(bagEl, 100, 100, 244, 232)
    expect(bagEl.querySelector('svg').getAttribute('viewBox')).toBe('0 0 244 232')
    const cover = bagEl.querySelector('.cover_illustration')
    expect([cover.hasAttribute('width'), cover.hasAttribute('height')]).toEqual([false, false])
  })
})

describe('bag contents', () => {
  const rect = (el) => ['x', 'y', 'width', 'height'].map(a => Number(el.querySelector('svg').getAttribute(a)))

  test('are brought in to its contents_bounds rect, behind the artwork', async () => {
    const { ydoc, layerEl, bagEl } = await bagOf(1)
    const chip = bagEl.querySelector('[data-id="chip0"]')
    const svg = chip.querySelector('svg')
    const move = (w, x, y) => runGesture(ydoc, layerEl, () => {
      svg.setAttribute('width', w); svg.setAttribute('height', w)
      svg.setAttribute('x', x); svg.setAttribute('y', y)
    }, { gesture: 'test', authorId: AUTHOR, tableId: TABLE })

    // The middle half of a 122 x 116 bag: 30.5..91.5 by 29..87.
    move(20, 0, 0)
    expect(rect(chip)).toEqual([30.5, 29, 20, 20])
    move(20, 110, 110)
    expect(rect(chip)).toEqual([71.5, 67, 20, 20])
    move(80, 0, 0)
    expect(rect(chip)).toEqual([21, 18, 80, 80])
  })
})
