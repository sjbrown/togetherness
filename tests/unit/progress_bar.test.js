// @vitest-environment jsdom
import * as fs from 'fs'
import * as path from 'path'
import { fileURLToPath } from 'url'
import * as Y from 'yjs'
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest'
import { ensureLayerId } from '../../src/op_layers.js'
import {
  TOYS_LAYER, addToyEl, activateLayerToyScripts, findEl, makeLayerAPI,
  getMenuActions, invokeMenuAction, runInitializers, getTtStateSchema, editEl, resizeLimits,
  applyRotate, _clearSvgTextCache, _resetToyScriptState,
} from '../../src/layer_toys.js'
import { toyTypeDef } from '../../src/toy_registry.js'
import { paramDefaults } from '../../src/tools-schema.js'
import { getOps } from '../../src/op_dag.js'
import { paramSpec, buildSpokes } from '../../src/ui_radial.js'

const SVG_NS = 'http://www.w3.org/2000/svg'
const TABLE  = 'test-table'
const AUTHOR = 'tester'
const __dir  = path.dirname(fileURLToPath(import.meta.url))
const BAR_SVG = fs.readFileSync(path.resolve(__dir, '../../src/toy/progress_bar.svg'), 'utf8')
const TRAY_JS = fs.readFileSync(path.resolve(__dir, '../../src/toy/js/tray.js'), 'utf8')

const DEFAULTS = paramDefaults(toyTypeDef('progress_bar').params)
const placeArgs = (over = {}) => {
  const { fill, ...rest } = DEFAULTS
  return { color: fill, ...rest, ...over }
}

beforeEach(() => {
  _clearSvgTextCache()
  _resetToyScriptState()
  delete globalThis.progress_bar
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    if (url === 'toy/progress_bar.svg') return { ok: true, text: async () => BAR_SVG }
    throw new Error(`unexpected fetch: ${url}`)
  }))
})
afterEach(() => { vi.unstubAllGlobals() })

async function table(initArgs = placeArgs()) {
  const ydoc = new Y.Doc()
  const layerEl = document.createElementNS(SVG_NS, 'g')
  layerEl.id = 'toys-layer'
  ensureLayerId(layerEl, TOYS_LAYER)
  const el = addToyEl(ydoc, layerEl, { id: 'b1', toyType: 'progress_bar', x: 200, y: 200, color: initArgs.color }, BAR_SVG)
  activateLayerToyScripts(ydoc, layerEl)
  await new Promise(r => setTimeout(r, 0))
  runInitializers(el, 'progress_bar', initArgs)
  const api = makeLayerAPI(ydoc, () => layerEl, { id: AUTHOR }, TABLE)
  const run = (key, params) => invokeMenuAction(ydoc, layerEl, findEl(layerEl, 'b1'), 'progress_bar', key, {}, AUTHOR, TABLE, params)
  return { ydoc, layerEl, api, run, bar: () => findEl(layerEl, 'b1') }
}

const own = (el, sel) => el.querySelector(`:scope > svg ${sel}`)
const attr = (el, sel, name) => own(el, sel).getAttribute(name)
const num = (el, sel, name) => parseFloat(attr(el, sel, name))
const svgOf = (el) => el.querySelector(':scope > svg')

describe('progress_bar toy', () => {
  test('declares its resize limits; the toolbar offers its options', async () => {
    const { bar } = await table()
    expect(resizeLimits(bar())).toEqual({ min: { w: 50, h: 36 }, max: { w: 200, h: 150 } })
    expect(Object.keys(toyTypeDef('progress_bar').params.properties)).toEqual([
      'fill', 'empty_color', 'bg_color', 'max', 'style', 'corners', 'name', 'show_name', 'show_value',
    ])
    const slider = (key) => toyTypeDef('progress_bar').params.properties[key]
    expect(slider('style')).toMatchObject({ type: 'integer', minimum: 0, maximum: Object.keys(globalThis.progress_bar.STYLES).length - 1 })
    expect(slider('corners')).toMatchObject({ type: 'integer', minimum: 0, maximum: 1 })
  })

  test('placing it starts full, with the value in the fill line and max in the viewBox', async () => {
    const { bar } = await table(placeArgs({ max: 7 }))
    expect(attr(bar(), '.bar', 'viewBox')).toBe('0 0 7 1')
    expect(attr(bar(), '.track', 'x2')).toBe('7')
    expect(attr(bar(), '.fill', 'x2')).toBe('7')
    expect(own(bar(), '.tspan_value').textContent).toBe('7')
  })

  test('placing it writes the colours, name and corners', async () => {
    const { bar } = await table(placeArgs({
      color: '#112233', empty_color: '#445566', bg_color: '#778899', name: 'Hit points', corners: 'sharp',
    }))
    expect(attr(bar(), '.fill', 'stroke')).toBe('#112233')
    expect(attr(bar(), '.track', 'stroke')).toBe('#445566')
    expect(attr(bar(), '.bg', 'fill')).toBe('#778899')
    expect(attr(bar(), '.name_ink', 'fill')).toBe('#778899')
    expect(own(bar(), '.tt_name').textContent).toBe('Hit points')
    expect(attr(bar(), '.bg', 'rx')).toBe('0')
  })

  test('a clone keeps what it was copied with', async () => {
    const { run, bar } = await table(placeArgs({ max: 5, style: 'beads' }))
    run('±1', { delta: -1 })
    runInitializers(bar(), 'progress_bar', {})
    expect(attr(bar(), '.fill', 'x2')).toBe('4')
    expect(attr(bar(), '.bar', 'viewBox')).toBe('0 0 5 1')
    expect(globalThis.progress_bar.style_of(bar())).toBe('beads')
  })

  test('±1 steps the fill and stops at 0 and max', async () => {
    const { run, bar } = await table(placeArgs({ max: 3 }))
    run('±1')
    expect(attr(bar(), '.fill', 'x2')).toBe('3')
    for (let i = 0; i < 5; i++) run('±1', { delta: -1 })
    expect(attr(bar(), '.fill', 'x2')).toBe('0')
    expect(own(bar(), '.tspan_value').textContent).toBe('0')
    run('±1', { delta: 1 })
    expect(attr(bar(), '.fill', 'x2')).toBe('1')
  })

  test('an empty fill is hidden so round caps draw nothing', async () => {
    const { run, bar } = await table(placeArgs({ max: 1, style: 'capsule' }))
    run('±1', { delta: -1 })
    expect(attr(bar(), '.fill', 'visibility')).toBe('hidden')
    run('±1', { delta: 1 })
    expect(own(bar(), '.fill').hasAttribute('visibility')).toBe(false)
  })

  test('Set sets the value, clamped to max', async () => {
    const { run, bar } = await table()
    run('Set', { value: 4 })
    expect(attr(bar(), '.fill', 'x2')).toBe('4')
    run('Set', { value: 40 })
    expect(attr(bar(), '.fill', 'x2')).toBe('10')
  })

  test('each style sets only stroke attributes on the two lines', async () => {
    const { bar } = await table()
    const pb = globalThis.progress_bar
    for (const [name, style] of Object.entries(pb.STYLES)) {
      editEl(bar(), { style: name })
      expect(pb.style_of(bar())).toBe(name)
      for (const part of ['track', 'fill']) {
        const line = own(bar(), `.${part}`)
        expect(line.getAttribute('stroke-width')).toBe(String(style[part].w))
        expect(line.getAttribute('stroke-linecap')).toBe(style.cap ?? 'butt')
        expect(line.getAttribute('stroke-dasharray')).toBe(style[part].dash ?? null)
      }
      expect(attr(bar(), '.fill', 'x2')).toBe('10')
    }
  })

  test('style and corners take a slider index or a name', async () => {
    const { bar } = await table(placeArgs({ style: 2, corners: 1 }))
    const pb = globalThis.progress_bar
    expect(pb.style_of(bar())).toBe('beads')
    expect(attr(bar(), '.bg', 'rx')).toBe('0')
    editEl(bar(), { style: 7, corners: 0 })
    expect(pb.style_of(bar())).toBe('capsule')
    expect(attr(bar(), '.bg', 'rx')).toBe('8')
    editEl(bar(), { style: 'rail' })
    expect(getTtStateSchema(bar()).style).toBe(5)
  })

  test('changing max rewrites the viewBox and track, and clamps the fill', async () => {
    const { bar } = await table()
    editEl(bar(), { max: 4 })
    expect(attr(bar(), '.bar', 'viewBox')).toBe('0 0 4 1')
    expect(attr(bar(), '.track', 'x2')).toBe('4')
    expect(attr(bar(), '.fill', 'x2')).toBe('4')
    editEl(bar(), { max: 500 })
    expect(attr(bar(), '.track', 'x2')).toBe('100')
    expect(attr(bar(), '.fill', 'x2')).toBe('4')
  })

  describe('the value on the bar', () => {
    test('high: right-aligned inside the fill, inked with the full colour', async () => {
      const { run, bar } = await table()
      run('Set', { value: 6 })
      const x = num(bar(), '.bar', 'x'), w = num(bar(), '.bar', 'width')
      expect(attr(bar(), '.value_text', 'text-anchor')).toBe('end')
      expect(num(bar(), '.value_text', 'x')).toBeCloseTo(x + 0.6 * w - 6, 1)
      expect(attr(bar(), '.value_ink', 'fill')).toBe(DEFAULTS.fill)
    })

    test('low: left-aligned past the fill, inked with the empty colour', async () => {
      const { run, bar } = await table()
      run('Set', { value: 4 })
      const x = num(bar(), '.bar', 'x'), w = num(bar(), '.bar', 'width')
      expect(attr(bar(), '.value_text', 'text-anchor')).toBe('start')
      expect(num(bar(), '.value_text', 'x')).toBeCloseTo(x + 0.4 * w + 6, 1)
      expect(attr(bar(), '.value_ink', 'fill')).toBe(DEFAULTS.empty_color)
    })

    test('low text starts past a solid fill’s round cap', async () => {
      const { run, bar } = await table(placeArgs({ style: 'capsule' }))
      run('Set', { value: 2 })
      const x = num(bar(), '.bar', 'x'), w = num(bar(), '.bar', 'width')
      expect(num(bar(), '.value_text', 'x')).toBeCloseTo(x + 0.2 * w + 6 + 0.35 * w / 10, 1)
    })

    test('the ink is masked by the text and polarized by the filter', async () => {
      const { bar } = await table()
      const ink = own(bar(), '.value_ink')
      const mask = own(bar(), '.value_text').closest('mask')
      expect(ink.getAttribute('mask')).toBe(`url(#${mask.id})`)
      expect(ink.getAttribute('filter')).toMatch(/^url\(#.*pb-polarize\)$/)
    })

    test('show_value hides the ink', async () => {
      const { bar } = await table(placeArgs({ show_value: false }))
      expect(attr(bar(), '.value_ink', 'display')).toBe('none')
      editEl(bar(), { show_value: true })
      expect(own(bar(), '.value_ink').hasAttribute('display')).toBe(false)
    })
  })

  describe('show_name', () => {
    test('off collapses the name row about the toy’s centre', async () => {
      const { bar } = await table()
      const svg = svgOf(bar())
      const centre = () => parseFloat(svg.getAttribute('y')) + parseFloat(svg.getAttribute('height')) / 2
      const before = { centre: centre(), h: parseFloat(svg.getAttribute('height')), barH: num(bar(), '.bar', 'height') }
      editEl(bar(), { show_name: false })
      expect(attr(bar(), '.label_row', 'display')).toBe('none')
      expect(parseFloat(svg.getAttribute('height'))).toBe(before.h - 24)
      expect(centre()).toBe(before.centre)
      expect(num(bar(), '.bar', 'height')).toBe(before.barH)
      expect(resizeLimits(bar()).min).toEqual({ w: 50, h: 12 })
      editEl(bar(), { show_name: true })
      expect(parseFloat(svg.getAttribute('height'))).toBe(before.h)
      expect(centre()).toBe(before.centre)
      expect(resizeLimits(bar()).min).toEqual({ w: 50, h: 36 })
    })

    test('keeps the viewBox centre, so a rotated bar keeps its pivot', async () => {
      const { bar } = await table()
      applyRotate(bar(), 90)
      const vb = () => svgOf(bar()).getAttribute('viewBox').split(' ').map(Number)
      const centre = ([, y, , h]) => y + h / 2
      const before = centre(vb())
      editEl(bar(), { show_name: false })
      expect(centre(vb())).toBe(before)
    })

    test('the bar sits inside the visible viewBox either way', async () => {
      const { bar } = await table()
      for (const show of [false, true]) {
        editEl(bar(), { show_name: show })
        const [, vy, , vh] = svgOf(bar()).getAttribute('viewBox').split(' ').map(Number)
        const y = num(bar(), '.bar', 'y'), h = num(bar(), '.bar', 'height')
        expect(y).toBeGreaterThanOrEqual(vy)
        expect(y + h).toBeLessThanOrEqual(vy + vh)
        expect(num(bar(), '.bg', 'y')).toBe(vy)
      }
    })
  })

  test('a resize lays the bar out again, in the resize’s own op', async () => {
    const { ydoc, api, bar } = await table()
    const before = getOps(ydoc, TOYS_LAYER).size
    api.applyResize(bar(), 0, 0, 120, 80)
    expect(num(bar(), '.bar', 'width')).toBe(120 - 16)
    expect(num(bar(), ".bar", "height")).toBe(80 - 28 - 4)
    expect(num(bar(), '.value_ink', 'width')).toBe(120 - 16)
    expect(getOps(ydoc, TOYS_LAYER).size - before).toBe(1)
  })

  test('a resize stops at its limits', async () => {
    const { api, bar } = await table()
    api.applyResize(bar(), 0, 0, 900, 5)
    const svg = svgOf(bar())
    expect([svg.getAttribute('width'), svg.getAttribute('height')]).toEqual(['200', '36'])
  })

  test('the Edit panel offers every option; name is the built-in field', async () => {
    const { bar } = await table(placeArgs({ name: 'Mana' }))
    const schema = getTtStateSchema(bar())
    expect(schema.name).toBe('Mana')
    expect(schema).toMatchObject({ max: 10, value: 10, style: 0, corners: 0, show_name: true, show_value: true })
    expect(schema.types.style).toMatchObject({ type: 'number', minimum: 0, maximum: 7, multipleOf: 1 })
    expect(schema.types.full_color).toMatchObject({ type: 'string', format: 'color-hsl' })
    editEl(bar(), { name: 'Stamina', full_color: '#000000', corners: 'sharp' })
    expect(own(bar(), '.tt_name').textContent).toBe('Stamina')
    expect(attr(bar(), '.fill', 'stroke')).toBe('#000000')
    expect(attr(bar(), '.bg', 'rx')).toBe('0')
  })

  test('a sum tray reads the value, even when the name is a number', async () => {
    const { run, bar } = await table(placeArgs({ name: '99' }))
    run('Set', { value: 3 })
    ;(0, eval)(TRAY_JS)
    expect(globalThis.tray.get_numeric_value(bar())).toBe(3)
    editEl(bar(), { show_value: false })
    expect(globalThis.tray.get_numeric_value(bar())).toBe(3)
    delete globalThis.tray
  })

  test('its radial menu is valid: ±1 with two segments, then Set', async () => {
    const { bar } = await table()
    const items = Object.entries(globalThis.progress_bar.menu).map(([key, m]) => ({
      namespace: 'progress_bar', key, label: key, enabled: m.applicable(bar()),
      radial: typeof m.radial === 'function' ? m.radial(bar()) : m.radial,
    }))
    const { spokes, error } = buildSpokes(items)
    expect(error).toBeUndefined()
    expect(spokes.map(s => s.key)).toEqual(['±1', 'Set'])
    expect(paramSpec(items[0].radial).param).toMatchObject({ values: [-1, 1], default: 1 })
    expect(paramSpec(items[1].radial).param).toMatchObject({ min: 0, max: 10, default: 10 })
  })

  test('the readyMenu offers neither ±1 nor Set', async () => {
    const { bar } = await table()
    const readyMenu = getMenuActions(bar(), { forReadyMenu: true }).map(a => a.key)
    expect(readyMenu).not.toContain('±1')
    expect(readyMenu).not.toContain('Set')
  })
})
