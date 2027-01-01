// @vitest-environment jsdom
import * as fs from 'fs'
import * as path from 'path'
import { fileURLToPath } from 'url'
import * as Y from 'yjs'
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest'
import { ensureLayerId } from '../../src/op_layers.js'
import {
  TOYS_LAYER, addToyEl, activateLayerToyScripts, findEl, makeLayerAPI,
  getMenuActions, getRadialItems, invokeMenuAction, runInitializers, getEditFields, editEl, resizeLimits,
  _clearSvgTextCache, _resetToyScriptState,
} from '../../src/layer_toys.js'
import { toyTypeDef } from '../../src/toy_registry.js'
import { paramDefaults } from '../../src/tools-schema.js'
import { getOps } from '../../src/op_dag.js'
import { paramSpec, buildSpokes } from '../../src/ui_radial.js'

const SVG_NS  = 'http://www.w3.org/2000/svg'
const TABLE   = 'test-table'
const AUTHOR  = 'tester'
const __dir   = path.dirname(fileURLToPath(import.meta.url))
const CARD_SVG = fs.readFileSync(path.resolve(__dir, '../../src/toy/note_card.svg'), 'utf8')
const CARD_JS = fs.readFileSync(path.resolve(__dir, '../../src/toy/js/card.js'), 'utf8')

const LONG = 'The innkeeper lies: he sold the caravan’s route to the bandits for forty gold pieces and a mule.'

beforeEach(() => {
  _clearSvgTextCache()
  _resetToyScriptState()
  delete globalThis.note_card
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    if (url === 'toy/note_card.svg') return { ok: true, text: async () => CARD_SVG }
    if (url === 'toy/js/card.js') return { ok: true, text: async () => CARD_JS }
    throw new Error(`unexpected fetch: ${url}`)
  }))
})
afterEach(() => { vi.unstubAllGlobals() })

async function table(initArgs = { front_text: 'Ask the innkeeper about the missing caravan', back_text: LONG }) {
  const ydoc = new Y.Doc()
  const layerEl = document.createElementNS(SVG_NS, 'g')
  layerEl.id = 'toys-layer'
  ensureLayerId(layerEl, TOYS_LAYER)
  const card = addToyEl(ydoc, layerEl, { id: 'n1', toyType: 'note_card', x: 200, y: 200, color: '#f4ffb3' }, CARD_SVG)
  activateLayerToyScripts(ydoc, layerEl)
  await new Promise(r => setTimeout(r, 0))
  runInitializers(card, 'note_card', initArgs)
  const api = makeLayerAPI(ydoc, () => layerEl, { id: AUTHOR }, TABLE)
  const run = (key, params) => invokeMenuAction(ydoc, layerEl, findEl(layerEl, 'n1'), 'note_card', key, {}, AUTHOR, TABLE, params)
  return { ydoc, layerEl, api, run, card: () => findEl(layerEl, 'n1') }
}

const lines = (card, side) => [...card.querySelectorAll(`:scope > svg .text_${side} > text`)]
const lineText = (card, side) => lines(card, side).map(t => t.textContent)
const size = (card) => {
  const svg = card.querySelector(':scope > svg')
  return [svg.getAttribute('width'), svg.getAttribute('height')]
}

describe('note_card.layout', () => {
  beforeEach(async () => { await table() })
  const layout = (...args) => globalThis.note_card.layout(...args)

  test('the smaller side picks the font, in 50px steps', () => {
    expect(layout('x', 150, 100).font).toBe(11)
    expect(layout('x', 300, 50).font).toBe(9)
    expect(layout('x', 300, 300).font).toBe(18)
    expect(layout('x', 199, 199).font).toBe(12)
  })

  test('the offset is added to the font, within its limits', () => {
    expect(layout('x', 150, 100, 3).font).toBe(14)
    expect(layout('x', 50, 50, -10).font).toBe(6)
    expect(layout('x', 300, 300, 40).font).toBe(36)
  })

  test('limits change only when a side crosses a 50px step', () => {
    const a = layout(LONG, 150, 100), b = layout(LONG, 199, 149)
    expect([b.chars, b.maxLines]).toEqual([a.chars, a.maxLines])
    const c = layout(LONG, 200, 150)
    expect(c.chars).not.toBe(a.chars)
    expect(c.maxLines).not.toBe(a.maxLines)
  })

  test('characters per line come from Fira Mono’s advance; lines from the height step', () => {
    const l = layout('x', 150, 100)               // width step 150, height step 100, 11px
    expect(l.chars).toBe(Math.floor((150 - 8) / (11 * 0.6)))
    expect(l.maxLines).toBe(Math.floor((100 - 8) / (11 * 1.2)))
  })

  test('short text wraps unsqueezed', () => {
    const l = layout('Ask the innkeeper about the missing caravan', 150, 100)
    expect(l.lines).toEqual(['Ask the innkeeper', 'about the missing', 'caravan'])
    expect(l.squeezed).toEqual([false, false, false])
  })

  test('text past the lines widens the budget and squeezes the long lines', () => {
    const l = layout(LONG, 100, 60)
    expect(l.lines.length).toBeLessThanOrEqual(l.maxLines)
    expect(l.squeezed.some(Boolean)).toBe(true)
    l.lines.forEach((line, i) => expect(l.squeezed[i]).toBe(line.length > l.chars || line.length * l.font * 0.6 > l.innerWidth))
  })

  test('text that still doesn’t fit is cut with an ellipsis', () => {
    const l = layout(LONG + ' ' + LONG, 50, 50)
    expect(l.lines).toHaveLength(l.maxLines)
    expect(l.lines.at(-1).endsWith('…')).toBe(true)
  })

  test('empty text lays out no lines', () => {
    expect(layout('', 150, 100).lines).toEqual([])
    expect(layout(null, 150, 100).lines).toEqual([])
  })
})

describe('note_card toy', () => {
  test('declares its resize limits and default colour', async () => {
    const { card } = await table()
    expect(resizeLimits(card())).toEqual({ min: { w: 50, h: 50 }, max: { w: 300, h: 300 }, ratio: null })
    expect(paramDefaults(toyTypeDef('note_card').params).color).toBe('#f4ffb3')
  })

  test('placing it writes both texts and draws them, in the default font', async () => {
    const { card } = await table()
    expect(card().getAttribute('data-front-text')).toBe('Ask the innkeeper about the missing caravan')
    expect(card().getAttribute('data-font')).toBe('Atkinson Hyperlegible')
    expect(lineText(card(), 'front')).toEqual(['Ask the innkeeper', 'about the missing', 'caravan'])
    expect(lineText(card(), 'back').join(' ').replace('…', '')).toContain('The innkeeper lies')
    expect(lines(card(), 'front')[0].getAttribute('font-family')).toContain('Atkinson Hyperlegible')
  })

  test('a squeezed line carries textLength; an unsqueezed one doesn’t', async () => {
    const { card } = await table({ front_text: 'short', back_text: 'Supercalifragilisticexpialidocious' })
    expect(lines(card(), 'front')[0].hasAttribute('textLength')).toBe(false)
    const back = lines(card(), 'back')[0]
    expect(back.getAttribute('textLength')).toBe('142')
    expect(back.getAttribute('lengthAdjust')).toBe('spacingAndGlyphs')
  })

  test('the front has ruled lines; the back has none', async () => {
    const { card } = await table()
    expect(card().querySelectorAll(':scope > svg .card_front .rules line').length).toBeGreaterThan(3)
    expect(card().querySelectorAll(':scope > svg .card_back line')).toHaveLength(0)
  })

  test('a clone keeps the text, font and offset it was copied with', async () => {
    const { card } = await table()
    card().setAttribute('data-font', 'Literata')
    card().setAttribute('data-font-offset', '2')
    runInitializers(card(), 'note_card', {})
    expect(card().getAttribute('data-front-text')).toBe('Ask the innkeeper about the missing caravan')
    expect(card().getAttribute('data-font')).toBe('Literata')
    expect(lines(card(), 'front')[0].getAttribute('font-size')).toBe('13')
  })

  test('a resize re-fits the text, in the resize’s own op', async () => {
    const { ydoc, api, card } = await table()
    expect(lines(card(), 'front')[0].getAttribute('font-size')).toBe('11')
    const before = getOps(ydoc, TOYS_LAYER).size
    api.applyResize(card(), 0, 0, 280, 220)
    expect(size(card())).toEqual(['280', '220'])
    expect(lines(card(), 'front')[0].getAttribute('font-size')).toBe('14')
    expect(lineText(card(), 'front')).toEqual(['Ask the innkeeper about the', 'missing caravan'])
    expect(getOps(ydoc, TOYS_LAYER).size - before).toBe(1)
  })

  test('a resize stops at 50 and 300', async () => {
    const { api, card } = await table()
    api.applyResize(card(), 0, 0, 900, 10)
    expect(size(card())).toEqual(['300', '50'])
  })

  test('a resize keeps the position circle at the same relative spot, and its size', async () => {
    const { api, card } = await table()
    const circle = () => card().querySelector('.n1__tt_positions circle')
    const at = () => [circle().getAttribute('cx'), circle().getAttribute('cy'), circle().getAttribute('r')]
    expect(at()).toEqual(['75', '35', '10'])
    api.applyResize(card(), 0, 0, 300, 200)
    expect(at()).toEqual(['150', '70', '10'])
    api.applyResize(card(), 0, 0, 60, 250)
    expect(at()).toEqual(['30', '87.5', '10'])
    api.applyResize(card(), 0, 0, 150, 100)
    expect(at()).toEqual(['75', '35', '10'])
  })

  test('Font sets the font on both faces', async () => {
    const { run, card } = await table()
    run('Font', { font: 'Shantell Sans' })
    expect(card().getAttribute('data-font')).toBe('Shantell Sans')
    for (const t of [...lines(card(), 'front'), ...lines(card(), 'back')]) {
      expect(t.getAttribute('font-family')).toContain('Shantell Sans')
    }
  })

  test('Font ignores a name it doesn’t know', async () => {
    const { run, card } = await table()
    run('Font', { font: 'Comic Sans MS' })
    expect(card().getAttribute('data-font')).toBe('Atkinson Hyperlegible')
  })

  test('Size steps the font up and down; no step does nothing', async () => {
    const { run, card } = await table()
    const font = () => lines(card(), 'front')[0].getAttribute('font-size')
    run('Size', { step: 1 })
    run('Size', { step: 1 })
    expect(font()).toBe('13')
    run('Size', { step: -1 })
    expect(font()).toBe('12')
    expect(card().getAttribute('data-font-offset')).toBe('1')
    run('Size', { step: null })
    expect(font()).toBe('12')
  })

  test('the offset carries through a resize', async () => {
    const { run, api, card } = await table()
    run('Size', { step: 1 })
    api.applyResize(card(), 0, 0, 280, 220)
    expect(lines(card(), 'front')[0].getAttribute('font-size')).toBe('15')
  })

  test('Flip swaps which face is on top', async () => {
    const { run, card } = await table()
    const top = () => card().querySelector(':scope > svg > .tt_rotor > .card_front + .card_back') ? 'back' : 'front'
    expect(top()).toBe('front')
    run('Flip')
    expect(top()).toBe('back')
    run('Flip')
    expect(top()).toBe('front')
  })

  test('the Edit panel edits both texts', async () => {
    const { card } = await table()
    const fields = getEditFields(card())
    expect(fields.values.front_text).toBe('Ask the innkeeper about the missing caravan')
    expect(fields.types.back_text.type).toBe('string')
    editEl(card(), { front_text: 'New   front' })
    expect(card().getAttribute('data-front-text')).toBe('New front')
    expect(lineText(card(), 'front')).toEqual(['New front'])
  })

  test('its radial menu is valid: Flip, Font with five fonts, Size with −− − + ++', async () => {
    const { card } = await table()
    const items = Object.entries(globalThis.note_card.menu).map(([key, m]) => ({
      namespace: 'note_card', key, label: key, enabled: m.applicable(card()),
      radial: typeof m.radial === 'function' ? m.radial(card()) : m.radial,
    }))
    const { spokes, error } = buildSpokes(items)
    expect(error).toBeUndefined()
    expect(spokes.map(s => s.key)).toEqual(['Flip', 'Font', 'Size'])
    const font = paramSpec(items[2].radial).param
    expect(font.values).toHaveLength(5)
    expect(font.default).toBe('Atkinson Hyperlegible')
    expect(font.labelFor('Literata').textContent).toBe('0Az')
    const sizeSpec = paramSpec(items[3].radial).param
    expect(sizeSpec).toMatchObject({ values: [-6, -2, 2, 6], labels: ['--', '−', '+', '++'], default: null })
  })

  test('the toolbar offers it with front and back text', () => {
    expect(Object.keys(toyTypeDef('note_card').params.properties)).toEqual(['color', 'front_text', 'back_text'])
  })

  test('the readyMenu omits Font and Size; the radial menu keeps them', async () => {
    const { layerEl } = await table()
    const el = findEl(layerEl, 'n1')
    const readyMenu = getMenuActions(el, { forReadyMenu: true }).map(a => a.key)
    expect(readyMenu).toContain('Flip')
    expect(readyMenu).not.toContain('Font')
    expect(readyMenu).not.toContain('Size')
    expect(getRadialItems(el).map(a => a.key)).toEqual(expect.arrayContaining(['Font', 'Size']))
  })

  test('menu actions are listed', async () => {
    const { layerEl } = await table()
    expect(getMenuActions(findEl(layerEl, 'n1')).map(a => a.key)).toEqual(expect.arrayContaining(['Flip', 'Font', 'Size']))
  })
})
