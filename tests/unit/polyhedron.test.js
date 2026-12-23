/** polyhedron.svg: initialize prunes to one graphic, and a supply clone keeps it. */

// @vitest-environment jsdom
import * as fs from 'fs'
import * as path from 'path'
import { fileURLToPath } from 'url'
import * as Y from 'yjs'
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest'
import { ensureLayerId } from '../../src/op_layers.js'
import * as Toys from '../../src/layer_toys.js'
import {
  TOYS_LAYER, toolInitArgs, findEl, activateLayerToyScripts,
  makeLayerAPI, getSnapPoints, initializeToy, runInitializers, invokeMenuAction, getMenuActions,
  getNamespacesForType, _clearSvgTextCache, _resetToyScriptState,
} from '../../src/layer_toys.js'
import { toyTypeDef, paletteTools } from '../../src/toy_registry.js'
import { paramDefaults } from '../../src/tools-schema.js'
import * as Events from '../../src/events.js'
import { getOps, getContent, heads } from '../../src/op_dag.js'
import { projectFrom } from '../../src/op_checkpoint.js'

const SVG_NS  = 'http://www.w3.org/2000/svg'
const TABLE   = 'test-table'
const AUTHOR  = 'tester'
const __dir   = path.dirname(fileURLToPath(import.meta.url))
const TOY_DIR = path.resolve(__dir, '../../src/toy')

const POLY_SVG      = fs.readFileSync(path.join(TOY_DIR, 'polyhedron.svg'), 'utf8')
const SUPPLY_SVG    = fs.readFileSync(path.join(TOY_DIR, 'supply.svg'), 'utf8')
const DICE_UTILS_JS = fs.readFileSync(path.join(TOY_DIR, 'js/dice_utils.js'), 'utf8')

function freshLayer() {
  const layerEl = document.createElementNS(SVG_NS, 'g')
  layerEl.id = 'toys-layer'
  ensureLayerId(layerEl, TOYS_LAYER)
  return layerEl
}

function stubToyFetch() {
  return vi.fn(async (url) => {
    if (url === 'toy/polyhedron.svg')   return { ok: true, text: async () => POLY_SVG }
    if (url === 'toy/supply.svg')       return { ok: true, text: async () => SUPPLY_SVG }
    if (url === 'toy/js/dice_utils.js') return { ok: true, text: async () => DICE_UTILS_JS }
    throw new Error(`unexpected fetch: ${url}`)
  })
}

async function activateAll(ydoc, layerEl) {
  activateLayerToyScripts(ydoc, layerEl)
  await new Promise(r => setTimeout(r, 0))
}

// A place gesture, then initialize in its own, so both are in the op log.
async function placeDie(ydoc, layerEl, id, initArgs, at = { x: 0, y: 0 }) {
  await Toys.placeToy(ydoc, layerEl, { id, toyType: 'polyhedron', x: at.x, y: at.y, color: '#ccaa44' },
    { authorId: AUTHOR, tableId: TABLE })
  await activateAll(ydoc, layerEl)
  const el = findEl(layerEl, id)
  initializeToy(ydoc, layerEl, el, 'polyhedron', AUTHOR, TABLE, initArgs)
  return el
}

const count = (el, sel) => el.querySelectorAll(sel).length
const valueOf = (el) => el.querySelector('.texts tspan.value').textContent
const dieOf = (el) => el.querySelector('g[data-die]').getAttribute('data-die')

beforeEach(() => {
  _clearSvgTextCache()
  _resetToyScriptState()
  delete globalThis.dice
  delete globalThis.polyhedron
  delete globalThis.supply
  vi.stubGlobal('fetch', stubToyFetch())
})
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('polyhedron — tool entry', () => {
  test('is registered, and passes numFaces and showNumFaces through as init args', () => {
    const def = paletteTools().find(t => t.toyType === 'polyhedron')
    expect(toyTypeDef('polyhedron')).toBe(def)
    expect(paramDefaults(def.params)).toMatchObject({ numFaces: 20, showNumFaces: true })
    expect(def.params.properties.numFaces).toMatchObject({ type: 'integer', 'x-show': ['add'] })
    expect(def.params.properties.showNumFaces).toMatchObject({ type: 'boolean', 'x-show': ['add'] })
    expect(toolInitArgs(def, { color: '#fff', numFaces: 7, showNumFaces: false }, '#000'))
      .toMatchObject({ numFaces: 7, showNumFaces: false })
  })

  test('an unset color falls back to the caller\'s', () => {
    const def = toyTypeDef('polyhedron')
    expect(toolInitArgs(def, {}, '#123456').color).toBe('#123456')
  })

  test('uses the dice helper namespace alongside its own', async () => {
    const ydoc = new Y.Doc()
    const layerEl = freshLayer()
    await placeDie(ydoc, layerEl, 'p1', { numFaces: 20 })
    expect(getNamespacesForType('polyhedron')).toEqual(['dice', 'polyhedron'])
  })
})

describe('polyhedron — file layout', () => {
  const doc = new DOMParser().parseFromString(POLY_SVG, 'image/svg+xml')
  const wrappers = [...doc.querySelectorAll('svg > g[data-die]')]

  test('d20 is last, so it is what the button icon shows, and it is the only one visible', () => {
    expect(wrappers.map(g => g.getAttribute('data-die'))).toEqual(['d4', 'd6', 'd8', 'd10', 'd12', 'dn', 'd20'])
    expect(wrappers.filter(g => g.getAttribute('display') !== 'none').map(g => g.getAttribute('data-die'))).toEqual(['d20'])
  })

  test('each die is an Inkscape layer holding one shadow, one colour group and one texts group', () => {
    for (const g of wrappers) {
      const name = g.getAttribute('data-die')
      expect(g.getAttribute('inkscape:groupmode'), name).toBe('layer')
      expect(g.getAttribute('inkscape:label'), name).toBe(name)
      expect([...g.children].map(c => c.getAttribute('class').split(' ').pop()), name)
        .toEqual(['shadow', 'tt_colored', 'texts'])
    }
  })
})

describe('polyhedron — initialize prunes to one graphic', () => {
  test.each([4, 6, 8, 10, 12, 20])('d%i keeps its own art and nothing else', async (n) => {
    const ydoc = new Y.Doc()
    const layerEl = freshLayer()
    const el = await placeDie(ydoc, layerEl, 'p1', { numFaces: n })

    expect(el.getAttribute('data-num-faces')).toBe(String(n))
    expect(count(el, '.shadow')).toBe(1)
    expect(count(el, '.tt_colored')).toBe(1)
    expect(count(el, '.texts')).toBe(1)
    expect(count(el, 'g[data-die]')).toBe(1)
    expect([...el.querySelectorAll('[data-die]')].every(g => g.getAttribute('data-die') === `d${n}`)).toBe(true)
    expect(count(el, '[display="none"]')).toBe(0)
    expect(valueOf(el)).toBe(String(n))
    expect(count(el, 'tspan.label')).toBe(0)
  })

  test.each([3, 7, 30, 100])('d%i uses the generic die with a d%i label', async (n) => {
    const ydoc = new Y.Doc()
    const layerEl = freshLayer()
    const el = await placeDie(ydoc, layerEl, 'p1', { numFaces: n })

    expect(dieOf(el)).toBe('dn')
    expect(el.querySelector('tspan.label').textContent).toBe(`d${n}`)
    expect(el.querySelector('text.label_text').getAttribute('display')).not.toBe('none')
    expect(valueOf(el)).toBe(String(n))
    expect(count(el, '.shadow')).toBe(1)
    expect(count(el, '.tt_colored')).toBe(1)
    expect(count(el, '.texts')).toBe(1)
  })

  test('showNumFaces: false hides the generic die’s label but keeps it in the DOM', async () => {
    const ydoc = new Y.Doc()
    const layerEl = freshLayer()
    const el = await placeDie(ydoc, layerEl, 'p1', { numFaces: 30, showNumFaces: false })
    expect(el.querySelector('text.label_text').getAttribute('display')).toBe('none')
    expect(el.querySelector('tspan.label').textContent).toBe('d30')
  })

  test('the surviving colour group still points at a filter that exists', async () => {
    const ydoc = new Y.Doc()
    const layerEl = freshLayer()
    for (const [id, n] of [['a', 6], ['b', 30]]) {
      const el = await placeDie(ydoc, layerEl, id, { numFaces: n })
      const filterId = el.querySelector('.tt_colored').getAttribute('filter').match(/url\(#([^)]+)\)/)[1]
      expect(el.querySelector(`defs [id="${filterId}"]`)).toBeTruthy()
    }
  })

  test('gradients the surviving art refers to are kept, and nobody else’s are', async () => {
    const ydoc = new Y.Doc()
    const layerEl = freshLayer()
    const el = await placeDie(ydoc, layerEl, 'p1', { numFaces: 10 })
    const defIds = [...el.querySelectorAll('defs [data-die]')].map(d => d.getAttribute('data-die'))
    expect(defIds.length).toBeGreaterThan(0)
    expect(new Set(defIds)).toEqual(new Set(['d10']))
    const used = [...el.innerHTML.matchAll(/url\(#([^)]+)\)/g)].map(m => m[1])
    for (const id of used) expect(el.querySelector(`[id="${id}"]`), id).toBeTruthy()
  })

  test('no numFaces at all gives a d20', async () => {
    const ydoc = new Y.Doc()
    const layerEl = freshLayer()
    const el = await placeDie(ydoc, layerEl, 'p1', undefined)
    expect(el.getAttribute('data-num-faces')).toBe('20')
    expect(dieOf(el)).toBe('d20')
  })

  test('numFaces below 2 falls back to a d20, and above 1000 is capped', async () => {
    const ydoc = new Y.Doc()
    const layerEl = freshLayer()
    const low = await placeDie(ydoc, layerEl, 'low', { numFaces: 1 })
    const high = await placeDie(ydoc, layerEl, 'high', { numFaces: 5000 })
    expect(low.getAttribute('data-num-faces')).toBe('20')
    expect(high.getAttribute('data-num-faces')).toBe('1000')
  })
})

describe('polyhedron — initialize on a die that is already pruned', () => {
  test('changes nothing, whatever it is passed', async () => {
    const ydoc = new Y.Doc()
    const layerEl = freshLayer()
    const el = await placeDie(ydoc, layerEl, 'p1', { numFaces: 12 })
    const before = el.innerHTML

    runInitializers(el, 'polyhedron', undefined)
    runInitializers(el, 'polyhedron', {})
    runInitializers(el, 'polyhedron', { numFaces: 100, showNumFaces: false })

    expect(el.innerHTML).toBe(before)
    expect(el.getAttribute('data-num-faces')).toBe('12')
  })

  test('keeps a rolled value', async () => {
    const ydoc = new Y.Doc()
    const layerEl = freshLayer()
    const el = await placeDie(ydoc, layerEl, 'p1', { numFaces: 12 })
    el.querySelector('tspan.value').textContent = '5'
    runInitializers(el, 'polyhedron', undefined)
    expect(valueOf(el)).toBe('5')
  })
})

describe('polyhedron — verbs', () => {
  test('menu offers Roll first, then Turn Up, like the d6', async () => {
    const ydoc = new Y.Doc()
    const layerEl = freshLayer()
    const el = await placeDie(ydoc, layerEl, 'p1', { numFaces: 8 })
    const names = getMenuActions(el).map(a => a.key ?? a.name ?? a.label)
    expect(names.slice(0, 2)).toEqual(['Roll', 'Turn Up'])
  })

  test('Roll lands on 1..numFaces, including the top and bottom face', async () => {
    const ydoc = new Y.Doc()
    const layerEl = freshLayer()
    const el = await placeDie(ydoc, layerEl, 'p1', { numFaces: 30 })

    const rnd = vi.spyOn(Math, 'random')
    rnd.mockReturnValue(0)
    invokeMenuAction(ydoc, layerEl, el, 'polyhedron', 'Roll', {}, AUTHOR, TABLE)
    expect(valueOf(el)).toBe('1')
    rnd.mockReturnValue(0.999999)
    invokeMenuAction(ydoc, layerEl, el, 'polyhedron', 'Roll', {}, AUTHOR, TABLE)
    expect(valueOf(el)).toBe('30')
  })

  test('Turn Up counts up and wraps from the top face to 1', async () => {
    const ydoc = new Y.Doc()
    const layerEl = freshLayer()
    const el = await placeDie(ydoc, layerEl, 'p1', { numFaces: 4 })
    const seen = []
    for (let i = 0; i < 5; i++) {
      invokeMenuAction(ydoc, layerEl, el, 'polyhedron', 'Turn Up', {}, AUTHOR, TABLE)
      seen.push(valueOf(el))
    }
    expect(seen).toEqual(['1', '2', '3', '4', '1'])
  })

  test('Turn Up’s label names the next face', async () => {
    const ydoc = new Y.Doc()
    const layerEl = freshLayer()
    const el = await placeDie(ydoc, layerEl, 'p1', { numFaces: 6 })
    const entry = globalThis.polyhedron.menu['Turn Up']
    expect(entry.uiLabel(el)).toBe('Turn to 1')
    el.querySelector('tspan.value').textContent = '3'
    expect(entry.uiLabel(el)).toBe('Turn to 4')
  })

  test('the generic die’s number gets a smaller font as it gets longer', async () => {
    const ydoc = new Y.Doc()
    const layerEl = freshLayer()
    const el = await placeDie(ydoc, layerEl, 'p1', { numFaces: 100 })
    const size = () => el.querySelector('tspan.value').style.fontSize
    expect(valueOf(el)).toBe('100')
    expect(size()).toBe('31px')

    const rnd = vi.spyOn(Math, 'random')
    rnd.mockReturnValue(0.5)
    invokeMenuAction(ydoc, layerEl, el, 'polyhedron', 'Roll', {}, AUTHOR, TABLE)
    expect(valueOf(el)).toBe('51')
    expect(size()).toBe('34px')
  })

  test('dice.getValue reads the face, not the d<n> label, so trays sum it', async () => {
    const ydoc = new Y.Doc()
    const layerEl = freshLayer()
    const el = await placeDie(ydoc, layerEl, 'p1', { numFaces: 30 })
    el.querySelector('tspan.value').textContent = '17'
    expect(globalThis.dice.getValue(el)).toBe(17)
  })
})

describe('polyhedron — supply clone', () => {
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

  async function setUp(initArgs) {
    const ydoc = new Y.Doc()
    const layerEl = freshLayer()
    await Toys.placeToy(ydoc, layerEl, { id: 'supply1', toyType: 'supply', x: 100, y: 100, color: '#fff' },
      { authorId: AUTHOR, tableId: TABLE })
    const die = await placeDie(ydoc, layerEl, 'die1', initArgs, { x: 100, y: 300 })

    // Roll to 2 so a re-run of initialize that reset the value would show.
    vi.spyOn(Math, 'random').mockReturnValue(1.5 / die.getAttribute('data-num-faces'))
    invokeMenuAction(ydoc, layerEl, die, 'polyhedron', 'Roll', {}, AUTHOR, TABLE)
    vi.restoreAllMocks()
    expect(valueOf(die)).toBe('2')

    const api = makeLayerAPI(ydoc, () => layerEl, { id: AUTHOR }, TABLE)
    const supplyPoint = getSnapPoints(layerEl).find(p => p.ownerId === 'supply1')
    api.applyMoveCommit(api.find('die1'), supplyPoint.cx, supplyPoint.cy)
    const supplyEl = findEl(layerEl, 'supply1')
    expect(supplyEl.getAttribute('data-below')).toBe('die1')

    const unbind = bindSupplyHarness(ydoc, layerEl)
    invokeMenuAction(ydoc, layerEl, supplyEl, 'supply', 'Take', {}, AUTHOR, TABLE, { num: 1 })
    unbind()
    const clone = [...layerEl.querySelectorAll('[data-toy-type="polyhedron"]')]
      .find(el => el.getAttribute('data-id') !== 'die1')
    return { ydoc, layerEl, die, clone }
  }

  const shape = (el) => ({
    shadow: count(el, '.shadow'), colored: count(el, '.tt_colored'), texts: count(el, '.texts'),
    hidden: count(el, '[display="none"]'), defs: count(el, 'defs > *'), die: dieOf(el),
  })

  test.each([[6, 'a standard die'], [30, 'a generic die']])('d%i (%s): the clone is the same die with the same value', async (n) => {
    const { die, clone } = await setUp({ numFaces: n })
    expect(clone).toBeTruthy()
    expect(clone.getAttribute('data-id')).not.toBe('die1')
    expect(clone.getAttribute('data-num-faces')).toBe(String(n))
    expect(valueOf(clone)).toBe('2')
    expect(shape(clone)).toEqual(shape(die))
    expect(shape(clone)).toMatchObject({ shadow: 1, colored: 1, texts: 1, hidden: 0 })
  })

  test('a generic die’s label choice carries over to the clone', async () => {
    const { clone } = await setUp({ numFaces: 30, showNumFaces: false })
    expect(clone.querySelector('tspan.label').textContent).toBe('d30')
    expect(clone.querySelector('text.label_text').getAttribute('display')).toBe('none')
  })

  test('the clone rolls within its own range and the original is untouched', async () => {
    const { ydoc, layerEl, die, clone } = await setUp({ numFaces: 6 })
    vi.spyOn(Math, 'random').mockReturnValue(0.999999)
    invokeMenuAction(ydoc, layerEl, clone, 'polyhedron', 'Roll', {}, AUTHOR, TABLE)
    expect(valueOf(clone)).toBe('6')
    expect(valueOf(die)).toBe('2')
  })

  test('the clone’s colour filter and gradients resolve inside the clone', async () => {
    const { clone } = await setUp({ numFaces: 10 })
    const used = [...clone.innerHTML.matchAll(/url\(#([^)]+)\)/g)].map(m => m[1])
    expect(used.length).toBeGreaterThan(0)
    for (const id of used) expect(clone.querySelector(`[id="${id}"]`), id).toBeTruthy()
  })

  test('replaying the op log gives the same pruned die, so peers and reloads agree', async () => {
    const { ydoc, layerEl, clone } = await setUp({ numFaces: 30 })
    const ops = getOps(ydoc, TOYS_LAYER)
    const reloaded = freshLayer()
    projectFrom(reloaded, ops, getContent(ydoc, TOYS_LAYER), heads(ops)[0] ?? null)

    const again = reloaded.querySelector(`[data-id="${clone.getAttribute('data-id')}"]`)
    expect(again).toBeTruthy()
    expect(shape(again)).toEqual(shape(clone))
    expect(again.getAttribute('data-num-faces')).toBe('30')
    expect(valueOf(again)).toBe('2')
    expect(layerEl.querySelectorAll('[data-toy-type="polyhedron"]').length)
      .toBe(reloaded.querySelectorAll('[data-toy-type="polyhedron"]').length)
  })
})
