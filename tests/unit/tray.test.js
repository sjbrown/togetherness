// @vitest-environment jsdom
import * as fs from 'fs'
import * as path from 'path'
import { fileURLToPath } from 'url'
import * as Y from 'yjs'
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest'
import { TOYS_LAYER } from '../../src/layer_toys.js'
import * as Toys from '../../src/layer_toys.js'
import {  activateLayerToyScripts, reparentEl, undoToyGesture, _clearSvgTextCache,
         _resetToyScriptState, getNamespacesForType } from '../../src/layer_toys.js'
import { addToy } from '../helpers/toys.js'
import { getOps } from '../../src/op_dag.js'

const TABLE  = 'test-table'
const AUTHOR = 'tester'

const SVG_NS  = 'http://www.w3.org/2000/svg'
const __dir   = path.dirname(fileURLToPath(import.meta.url))
const TOY_DIR = path.resolve(__dir, '../../src/toy')

// Exercise the real, production toy files — not fixtures — same convention
// as tests/unit/dice-d6.test.js.
const TRAY_SUM_SVG = fs.readFileSync(path.join(TOY_DIR, 'tray_sum.svg'), 'utf8')
const TRAY_JS       = fs.readFileSync(path.join(TOY_DIR, 'js/tray.js'), 'utf8')
const D6_SVG         = fs.readFileSync(path.join(TOY_DIR, 'dice_d6.svg'), 'utf8')
const DICE_UTILS_JS  = fs.readFileSync(path.join(TOY_DIR, 'js/dice_utils.js'), 'utf8')

function freshLayer() {
  const layerEl = document.createElementNS(SVG_NS, 'g')
  layerEl.id = 'toys-layer'
  return layerEl
}

function stubToyFetch() {
  return vi.fn(async (url) => {
    if (url === 'toy/tray_sum.svg')     return { ok: true, text: async () => TRAY_SUM_SVG }
    if (url === 'toy/js/tray.js')       return { ok: true, text: async () => TRAY_JS }
    if (url === 'toy/dice_d6.svg')      return { ok: true, text: async () => D6_SVG }
    if (url === 'toy/js/dice_utils.js') return { ok: true, text: async () => DICE_UTILS_JS }
    throw new Error(`unexpected fetch: ${url}`)
  })
}

async function placeAndActivate(ydoc, layerEl, toyType, id) {
  await addToy(ydoc, layerEl, { id, toyType, x: 0, y: 0, color: '#fff' })
  activateLayerToyScripts(ydoc, layerEl)
  await new Promise(r => setTimeout(r, 0)) // flush the fire-and-forget script activation
  return { layerEl, toyEl: layerEl.querySelector(`[data-id="${id}"]`) }
}

beforeEach(() => {
  _clearSvgTextCache()
  _resetToyScriptState()
  delete globalThis.tray
  delete globalThis.tray_sum
  delete globalThis.dice
  delete globalThis.d6
  vi.stubGlobal('fetch', stubToyFetch())
})
afterEach(() => {
  vi.unstubAllGlobals()
})

describe('tray.js + tray_sum — script activation', () => {
  test('placing a tray_sum defines window.tray and window.tray_sum, loaded like dice_utils.js', async () => {
    const ydoc = new Y.Doc()
    const layerEl = freshLayer()
    await placeAndActivate(ydoc, layerEl, 'tray_sum', 't1')

    expect(typeof globalThis.tray.visit_contents).toBe('function')
    expect(typeof globalThis.tray.getValue).toBe('function')
    expect(typeof globalThis.tray.get_numeric_value).toBe('function')
    expect(typeof globalThis.tray_sum.on_contents_changed).toBe('function')
    expect(getNamespacesForType('tray_sum')).toContain('tray')
  })

  test('activating a tray whose very first render already has a toy nested inside it does not leak the nested toy\u2019s namespaces onto the tray\u2019s own type (regression: this is exactly what a page load of a synced doc looks like \u2014 the tray and its contents all arrive, and get mirrored, in one shot)', async () => {
    const ydoc = new Y.Doc()
    const layerEl = freshLayer()
    // Build the layer "off camera" — as if this were state already synced
    // from a peer before this client ever activates anything.
    await addToy(ydoc, layerEl, { id: 'tray1', toyType: 'tray_sum', x: 0, y: 0, color: '#fff' })
    await addToy(ydoc, layerEl, { id: 'die1', toyType: 'dice_d6', x: 0, y: 0, color: '#fff' })
    reparentEl(layerEl, 'die1', 'tray1')

    // Now this client activates for the very first time — tray1 already has
    // die1 nested, before 'tray_sum' has ever been activated.
    activateLayerToyScripts(ydoc, layerEl)
    await new Promise(r => setTimeout(r, 0))

    expect(getNamespacesForType('tray_sum')).toEqual(['tray', 'tray_sum'])
    expect(getNamespacesForType('dice_d6')).toEqual(['dice', 'd6'])

    const trayEl = layerEl.querySelector('[data-id="tray1"]')
    const actionKeys = Toys.getMenuActions(trayEl).map(a => a.key)
  })

  test('the nested toy namespace still gets activated (not skipped entirely) even though it is never a top-level entry', async () => {
    const ydoc = new Y.Doc()
    const layerEl = freshLayer()
    await addToy(ydoc, layerEl, { id: 'tray1', toyType: 'tray_sum', x: 0, y: 0, color: '#fff' })
    await addToy(ydoc, layerEl, { id: 'die1', toyType: 'dice_d6', x: 0, y: 0, color: '#fff' })
    reparentEl(layerEl, 'die1', 'tray1')

    activateLayerToyScripts(ydoc, layerEl)
    await new Promise(r => setTimeout(r, 0))

    expect(typeof globalThis.dice.roll_handler).toBe('function')
    expect(typeof globalThis.d6.menu['Roll'].handler).toBe('function')
    // and Roll All can actually find and roll it, proving the die's own
    // menu action is really live, not just present as dead data
    const trayEl = layerEl.querySelector('[data-id="tray1"]')
    const dieEl  = layerEl.querySelector('[data-id="die1"]')
    globalThis.tray.roll_all(trayEl)
    const rolled = Number(dieEl.querySelector('tspan').textContent)
    expect(rolled).toBeGreaterThanOrEqual(1)
    expect(rolled).toBeLessThanOrEqual(6)
  })

})

describe('tray.js — visit_contents', () => {
  function makeTrayWithContents(childIds) {
    const elem  = document.createElementNS(SVG_NS, 'g')
    const group = document.createElementNS(SVG_NS, 'g')
    group.classList.add('tt_contents')
    elem.appendChild(group)
    const children = childIds.map(id => {
      const child = document.createElementNS(SVG_NS, 'g')
      child.classList.add('toy')
      child.setAttribute('data-id', id)
      group.appendChild(child)
      return child
    })
    return { elem, group, children }
  }

  test('visits each direct .toy child of .tt_contents, in order', () => {
    ;(0, eval)(TRAY_JS)
    const { elem, children } = makeTrayWithContents(['a', 'b', 'c'])
    const seen = []
    tray.visit_contents(elem, (child) => seen.push(child.getAttribute('data-id')))
    expect(seen).toEqual(['a', 'b', 'c'])
  })

})

describe('tray.js — getValue / getUnderstoodNumber', () => {
  function makeTrayWithResult(text) {
    const elem = document.createElementNS(SVG_NS, 'g')
    const resultContainer = document.createElementNS(SVG_NS, 'svg')
    resultContainer.classList.add('result_container')
    const tspan = document.createElementNS(SVG_NS, 'tspan')
    tspan.classList.add('tspan_result')
    tspan.textContent = text
    resultContainer.appendChild(tspan)
    elem.appendChild(resultContainer)
    return elem
  }

  test('reads the trimmed text content of .tspan_result', () => {
    ;(0, eval)(TRAY_JS)
    const elem = makeTrayWithResult('  12  ')
    expect(tray.getValue(elem)).toBe('12')
  })

  test('getUnderstoodNumber parses numbers and FATE +/- faces, else null', () => {
    ;(0, eval)(TRAY_JS)
    expect(tray.getUnderstoodNumber('7')).toBe(7)
    expect(tray.getUnderstoodNumber('+')).toBe(1)
    expect(tray.getUnderstoodNumber('-')).toBe(-1)
    expect(tray.getUnderstoodNumber('blank')).toBeNull()
  })
})

describe('tray.js — get_numeric_value', () => {
  // A d6-shaped contained toy: <g class="toy" data-toy-type="dice_d6"><svg>...<tspan>N</tspan></svg></g>
  function makeDieToy(value, toyType = 'dice_d6') {
    const wrapper = document.createElementNS(SVG_NS, 'g')
    wrapper.classList.add('toy')
    wrapper.setAttribute('data-toy-type', toyType)
    const svg = document.createElementNS(SVG_NS, 'svg')
    const tspan = document.createElementNS(SVG_NS, 'tspan')
    tspan.textContent = String(value)
    svg.appendChild(tspan)
    wrapper.appendChild(svg)
    return wrapper
  }

  test('falls back to the topmost numeric tspan when the toy type has no getValue namespace', () => {
    ;(0, eval)(TRAY_JS)
    const die = makeDieToy(4, 'unregistered_toy_type')
    expect(tray.get_numeric_value(die)).toBe(4)
  })

  test('unrecognized content contributes 0, never NaN', () => {
    ;(0, eval)(TRAY_JS)
    const wrapper = document.createElementNS(SVG_NS, 'g')
    wrapper.classList.add('toy')
    wrapper.setAttribute('data-toy-type', 'unregistered_toy_type')
    expect(tray.get_numeric_value(wrapper)).toBe(0)
  })

  test('uses the toy type\u2019s getValue() when it has one', async () => {
    const ydoc = new Y.Doc()
    const layerEl = freshLayer()
    await placeAndActivate(ydoc, layerEl, 'tray_sum', 'tray1')
    await placeAndActivate(ydoc, layerEl, 'dice_d6', 'die1')
    // dice.getValue sums the tspans, so this only passes if it was asked.
    const wrapper = makeDieToy(3)
    wrapper.querySelector('svg').appendChild(document.createElementNS(SVG_NS, 'tspan')).textContent = '4'
    expect(tray.get_numeric_value(wrapper)).toBe(7)
  })

  // A toy of a type with no getValue, holding this SVG markup.
  function makeToy(markup) {
    const wrapper = document.createElementNS(SVG_NS, 'g')
    wrapper.classList.add('toy')
    wrapper.setAttribute('data-toy-type', 'unregistered_toy_type')
    wrapper.innerHTML = `<svg>${markup}</svg>`
    return wrapper
  }

  test.each([
    ['the final .tt_value wins over later text', '<text class="tt_value">1</text><text class="tt_value">5</text><text>99</text>', 5],
    ['a .tt_value is found inside an inner svg', '<svg><text><tspan class="tt_value">8</tspan></text></svg><text>99</text>', 8],
    ['a name beginning with a number is not the value', '<text><tspan class="tt_value">2</tspan><tspan class="tt_name">7 Wonders</tspan></text>', 2],
    ['a <text> with no tspan counts', '<text>6</text>', 6],
    ['text that is not a number is skipped', '<text>5</text><text>HP</text>', 5],
    ['a .tt_value that is not a number is 0', '<text>5</text><text class="tt_value">none</text>', 0],
    ['a FATE minus is -1', '<text>-</text>', -1],
    ['a nested toy does not count', '<text class="tt_value">3</text><g class="toy"><svg><text class="tt_value">50</text></svg></g>', 3],
  ])('%s', (_name, markup, value) => {
    ;(0, eval)(TRAY_JS)
    expect(tray.get_numeric_value(makeToy(markup))).toBe(value)
  })

  test('a toy sharing the tray namespace, but with no result, is not an error', () => {
    ;(0, eval)(TRAY_JS)
    expect(tray.getValue(makeToy('<text>bag</text>'))).toBeNull()
  })

  test('a nested tray contributes its own displayed (result tspan) value, not a raw tspan scan', () => {
    ;(0, eval)(TRAY_JS)
    const nestedTray = document.createElementNS(SVG_NS, 'g')
    nestedTray.classList.add('toy')
    nestedTray.setAttribute('data-toy-type', 'tray_sum')
    const svg = document.createElementNS(SVG_NS, 'svg')
    svg.classList.add('tray_sum', 'tray')
    const resultContainer = document.createElementNS(SVG_NS, 'svg')
    resultContainer.classList.add('result_container')
    const resultTspan = document.createElementNS(SVG_NS, 'tspan')
    resultTspan.classList.add('tspan_result')
    resultTspan.textContent = '9'
    resultContainer.appendChild(resultTspan)
    svg.appendChild(resultContainer)
    nestedTray.appendChild(svg)

    expect(tray.get_numeric_value(nestedTray)).toBe(9)
  })
})


describe('tray_sum — on_contents_changed', () => {
  test('sums every contained die value and writes it to the result tspan', async () => {
    const ydoc = new Y.Doc()
    const layerEl = freshLayer()
    const { toyEl } = await placeAndActivate(ydoc, layerEl, 'tray_sum', 'tray1')

    // Hand-build two dice-shaped children directly inside the rendered
    // tray's tt_contents (phase 5.2's reparentToy op is what will do
    // this for real — this test exercises the handler in isolation).
    const group = toyEl.querySelector('.tt_contents')
    ;[5, 2].forEach((value, i) => {
      const child = document.createElementNS(SVG_NS, 'g')
      child.classList.add('toy')
      child.setAttribute('data-toy-type', 'dice_d6')
      const svg = document.createElementNS(SVG_NS, 'svg')
      const tspan = document.createElementNS(SVG_NS, 'tspan')
      tspan.textContent = String(value)
      svg.appendChild(tspan)
      child.appendChild(svg)
      group.appendChild(child)
    })

    globalThis.tray_sum.on_contents_changed(toyEl)

    expect(toyEl.querySelector('.tspan_result').textContent).toBe('7')
  })

  test('an empty tray sums to 0', async () => {
    const ydoc = new Y.Doc()
    const layerEl = freshLayer()
    const { toyEl } = await placeAndActivate(ydoc, layerEl, 'tray_sum', 'tray1')

    globalThis.tray_sum.on_contents_changed(toyEl)

    expect(toyEl.querySelector('.tspan_result').textContent).toBe('0')
  })

  test('writes to its OWN result tspan, never a nested sub-tray — regardless of document order (regression: on_contents_changed used to use a plain, unscoped .tspan_result selector, which matches .tt_contents before .result_container in the markup and so silently overwrote a nested tray\u2019s own result instead of its own)', async () => {
    const ydoc = new Y.Doc()
    const layerEl = freshLayer()
    const { toyEl: outerEl } = await placeAndActivate(ydoc, layerEl, 'tray_sum', 'outer')

    // Hand-build a nested sub-tray directly inside outer's tt_contents,
    // with the SAME shape a real placed tray_sum has: its own
    // .result_container > .tspan_result, already showing a value, as if it
    // were dropped in with a pre-existing sum (e.g. reparentToy moving a
    // tray that already had contents summed).
    const group = outerEl.querySelector('.tt_contents')
    const nestedTray = document.createElementNS(SVG_NS, 'g')
    nestedTray.classList.add('toy')
    nestedTray.setAttribute('data-toy-type', 'tray_sum')
    const nestedSvg = document.createElementNS(SVG_NS, 'svg')
    nestedSvg.classList.add('tray_sum', 'tray')
    const nestedResultContainer = document.createElementNS(SVG_NS, 'svg')
    nestedResultContainer.classList.add('result_container')
    const nestedTspan = document.createElementNS(SVG_NS, 'tspan')
    nestedTspan.classList.add('tspan_result')
    nestedTspan.textContent = '5' // the nested tray's own, already-computed sum
    nestedResultContainer.appendChild(nestedTspan)
    nestedSvg.appendChild(nestedResultContainer)
    nestedTray.appendChild(nestedSvg)
    group.appendChild(nestedTray)

    globalThis.tray_sum.on_contents_changed(outerEl)

    // outer's own result reflects the nested tray's contribution (5) —
    // read via the real tray.getValue(), so this assertion exercises the
    // same boundary-safe lookup on_contents_changed itself uses.
    expect(globalThis.tray.getValue(outerEl)).toBe('5')
    // ...and the nested tray's OWN tspan is untouched, still showing its
    // own original value — proving the write landed on outer's own result,
    // not the nested tray's.
    expect(nestedTspan.textContent).toBe('5')
  })
})



// ─────────────────────────────────────────────────────────────────────────────
// The gesture-triggered cascade (invokeMenuAction's DOM-based
// runContentsChangeCascadeInto): run-once-per-tray, nested trays, and a
// handler that reaches a tray that ISN'T an ancestor of the original change.
// ─────────────────────────────────────────────────────────────────────────────

describe('tray_sum — contents stay inside', () => {
  // A 220 x 130 tray at (0, 0) and a die (80 x 100), dropped centred on (x, y).
  async function dropAt(x, y, prepare = () => {}) {
    const ydoc = new Y.Doc()
    const layerEl = freshLayer()
    await placeAndActivate(ydoc, layerEl, 'tray_sum', 't1')
    await placeAndActivate(ydoc, layerEl, 'dice_d6', 'd1')
    const trayEl = layerEl.querySelector('[data-id="t1"]'), die = layerEl.querySelector('[data-id="d1"]')
    Toys.applyMove(trayEl, 110, 65)
    prepare(die)
    const run = (gesture, fn, opts) => Toys.runGesture(ydoc, layerEl, fn, { gesture, authorId: AUTHOR, tableId: TABLE, ...opts })
    run('drop', () => Toys.moveIntoContainer(layerEl, 'd1', 't1', x, y))
    const xy = () => ['x', 'y'].map(a => Number(layerEl.querySelector('[data-id="d1"] > svg').getAttribute(a)))
    return { ydoc, layerEl, trayEl, run, xy }
  }

  test.each([
    ['past the top left',     5,   5,   [0, 0]],
    ['past the bottom right', 215, 125, [140, 30]],
    ['past one edge only',    110, 125, [70, 30]],
    ['already inside',        110, 65,  [70, 15]],
  ])('a die dropped %s', async (_where, x, y, expected) => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { xy, ydoc } = await dropAt(x, y)
    expect(xy()).toEqual(expected)
    expect(errorSpy).not.toHaveBeenCalled()
    errorSpy.mockRestore()
    expect(getOps(ydoc, TOYS_LAYER).size).toBe(1)   // the nudge is part of the drop
  })

  test('a turned toy is measured as it is drawn', async () => {
    // On its side the die is 100 x 80 about the same centre.
    const { xy } = await dropAt(0, 0, die => die.setAttribute('data-rotate', '90'))
    expect(xy()).toEqual([10, -10])
  })

  test('shrinking the tray brings its contents in, and undo puts them back', async () => {
    const { ydoc, layerEl, trayEl, run, xy } = await dropAt(215, 65)
    expect(xy()).toEqual([140, 15])
    run('resize', () => Toys.applyResize(trayEl, 0, 0, 150, 110), { resizedIds: ['t1'] })
    expect(xy()).toEqual([70, 10])
    undoToyGesture(ydoc, layerEl, TABLE, AUTHOR)
    expect(xy()).toEqual([140, 15])
  })
})

describe('invokeMenuAction — the DOM-based cascade itself', () => {
  test('a doubly-nested tray: rolling the innermost die updates both sums, inner then outer, in ONE transaction', async () => {
    const ydoc = new Y.Doc()
    const layerEl = freshLayer()
    await addToy(ydoc, layerEl, { id: 'outer', toyType: 'tray_sum', x: 0, y: 0, color: '#fff' })
    await addToy(ydoc, layerEl, { id: 'inner', toyType: 'tray_sum', x: 0, y: 0, color: '#fff' })
    await addToy(ydoc, layerEl, { id: 'die1',  toyType: 'dice_d6',  x: 0, y: 0, color: '#fff' })
    Toys.reparentEl(layerEl, 'inner', 'outer')
    Toys.reparentEl(layerEl, 'die1', 'inner')

    activateLayerToyScripts(ydoc, layerEl)
    await new Promise(r => setTimeout(r, 0))
    const dieEl = layerEl.querySelector('[data-id="die1"]')

    const roll = Toys.getMenuActions(dieEl).find(a => a.eventName === 'die_roll')

    const before = getOps(ydoc, TOYS_LAYER).size
    Toys.invokeMenuAction(ydoc, layerEl, dieEl, roll.namespace, roll.key, undefined, AUTHOR, TABLE)

    expect(getOps(ydoc, TOYS_LAYER).size - before).toBe(1) // die's roll + both trays' recompute, one operation

    const dieValue = Number(layerEl.querySelector('[data-id="die1"]').querySelector('tspan').textContent)
    const innerEl = layerEl.querySelector('[data-id="inner"]')
    const outerEl = layerEl.querySelector('[data-id="outer"]')
    expect(globalThis.tray.getValue(innerEl)).toBe(String(dieValue))
    expect(globalThis.tray.getValue(outerEl)).toBe(String(dieValue)) // outer's only content is inner
  })

  test('a handler that touches TWO unrelated (non-nested) trays cascades both', async () => {
    const ydoc = new Y.Doc()
    const layerEl = freshLayer()
    await addToy(ydoc, layerEl, { id: 'trayA', toyType: 'tray_sum', x: 0, y: 0, color: '#fff' })
    await addToy(ydoc, layerEl, { id: 'trayB', toyType: 'tray_sum', x: 0, y: 0, color: '#fff' })
    await addToy(ydoc, layerEl, { id: 'dieA', toyType: 'dice_d6', x: 0, y: 0, color: '#fff' })
    await addToy(ydoc, layerEl, { id: 'dieB', toyType: 'dice_d6', x: 0, y: 0, color: '#fff' })
    Toys.reparentEl(layerEl, 'dieA', 'trayA')
    Toys.reparentEl(layerEl, 'dieB', 'trayB')

    activateLayerToyScripts(ydoc, layerEl)
    await new Promise(r => setTimeout(r, 0))

    // A synthetic "roll both" menu action, installed directly on the real
    // d6 namespace (where the actual Roll action lives — dice_utils.js's
    // "dice" namespace is shared utility functions with no menu of its
    // own), that rolls dieA AND reaches over and rolls dieB too — touching
    // two SEPARATE, non-nested trays' tt_contentss in one handler.
    // Exercises affectedTrayIdsFromRecords across two disjoint chains, not
    // just one.
    const dieAEl = layerEl.querySelector('[data-id="dieA"]')
    const dieBEl = layerEl.querySelector('[data-id="dieB"]')
    globalThis.d6.menu.__rollBoth = {
      eventName: 'roll_both_test',
      applicable: () => true,
      handler: function() {
        globalThis.dice.roll_handler(dieAEl, 6)
        globalThis.dice.roll_handler(dieBEl, 6)
      },
    }

    const before = getOps(ydoc, TOYS_LAYER).size
    Toys.invokeMenuAction(ydoc, layerEl, dieAEl, 'd6', '__rollBoth', undefined, AUTHOR, TABLE)

    expect(getOps(ydoc, TOYS_LAYER).size - before).toBe(1)
    const dieAValue = Number(layerEl.querySelector('[data-id="dieA"]').querySelector('tspan').textContent)
    const dieBValue = Number(layerEl.querySelector('[data-id="dieB"]').querySelector('tspan').textContent)
    expect(globalThis.tray.getValue(layerEl.querySelector('[data-id="trayA"]'))).toBe(String(dieAValue))
    expect(globalThis.tray.getValue(layerEl.querySelector('[data-id="trayB"]'))).toBe(String(dieBValue))
  })

  test('a genuine cross-tray cycle runs each tray at most once, logs the conflict, and does not hang', async () => {
    // Reuses the meeple / dice_d6 toyType slots (addToy requires a
    // toy registry entry) with entirely custom fetch-stubbed SVG +
    // script content — same technique as toy-menu.test.js's widget_root.
    const LOOP_A_SVG = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" id="loop_a" class="toy">
  <script type="text/javascript" data-namespace="loop_a" id="script_loop_a"><![CDATA[
    var loop_a = {
      menu: {
        'Trigger': {
          eventName: 'loop_trigger',
          applicable: () => true,
          handler: function() {
            const groupB = document.querySelector('[data-toy-type="dice_d6"] .tt_contents')
            if (groupB) groupB.appendChild(document.createElementNS('http://www.w3.org/2000/svg', 'rect'))
          },
        },
      },
      on_contents_changed: function(elem) {
        elem.setAttribute('data-a-recomputed', String(Number(elem.getAttribute('data-a-recomputed') || 0) + 1))
        const groupB = document.querySelector('[data-toy-type="dice_d6"] .tt_contents')
        if (groupB) groupB.appendChild(document.createElementNS('http://www.w3.org/2000/svg', 'rect'))
      },
    }
  ]]></script>
  <g class="tt_contents"></g>
</svg>`
    const LOOP_B_SVG = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" id="loop_b" class="toy">
  <script type="text/javascript" data-namespace="loop_b" id="script_loop_b"><![CDATA[
    var loop_b = {
      on_contents_changed: function(elem) {
        elem.setAttribute('data-b-recomputed', String(Number(elem.getAttribute('data-b-recomputed') || 0) + 1))
        const groupA = document.querySelector('[data-toy-type="meeple"] .tt_contents')
        if (groupA) groupA.appendChild(document.createElementNS('http://www.w3.org/2000/svg', 'circle'))
      },
    }
  ]]></script>
  <g class="tt_contents"></g>
</svg>`
    vi.stubGlobal('fetch', vi.fn(async (url) => {
      if (url === 'toy/meeple.svg') return { ok: true, text: async () => LOOP_A_SVG }
      if (url === 'toy/dice_d6.svg')       return { ok: true, text: async () => LOOP_B_SVG }
      throw new Error(`unexpected fetch: ${url}`)
    }))

    const ydoc = new Y.Doc()
    const layerEl = freshLayer()
    await addToy(ydoc, layerEl, { id: 'loopA', toyType: 'meeple', x: 0, y: 0, color: '#fff' })
    await addToy(ydoc, layerEl, { id: 'loopB', toyType: 'dice_d6', x: 0, y: 0, color: '#fff' })
    activateLayerToyScripts(ydoc, layerEl)
    // The handler scripts above use document.querySelector to reach across
    // toys (same as production code now legitimately can) — that only
    // finds anything if the layer is actually attached to the page, unlike
    // this file's other tests, whose detached layerEl is fine since they
    // never need document-wide lookups.
    document.body.appendChild(layerEl)
    await new Promise(r => setTimeout(r, 0))

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const loopAEl = layerEl.querySelector('[data-id="loopA"]')

    const before = getOps(ydoc, TOYS_LAYER).size
    expect(() => {
      Toys.invokeMenuAction(ydoc, layerEl, loopAEl, 'loop_a', 'Trigger', undefined, AUTHOR, TABLE)
    }).not.toThrow()

    expect(getOps(ydoc, TOYS_LAYER).size - before).toBe(1) // still one atomic operation, cycle and all
    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('loopB'))

    const loopBEl = layerEl.querySelector('[data-id="loopB"]')
    // Each ran its own on_contents_changed exactly once, never twice —
    // elem in on_contents_changed(elem) is the tray's own top-level
    // wrapper (matching tray_sum's real contract), not its tt_contents.
    expect(loopAEl.getAttribute('data-a-recomputed')).toBe('1')
    expect(loopBEl.getAttribute('data-b-recomputed')).toBe('1')

    errorSpy.mockRestore()
    layerEl.remove()
  })
})
