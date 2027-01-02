// @vitest-environment jsdom
/**
 * tests/unit/toy-animations.test.js
 *
 * layer_toys.js's getAnimations: which init / hold / down a toy gets for an
 * action, across the namespaces its scripts declare.
 */
import * as fs from 'fs'
import * as path from 'path'
import { fileURLToPath } from 'url'
import * as Y from 'yjs'
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest'
import { getAnimations, activateLayerToyScripts, _clearSvgTextCache, _resetToyScriptState } from '../../src/layer_toys.js'
import { addToy } from '../helpers/toys.js'

const SVG_NS  = 'http://www.w3.org/2000/svg'
const TOY_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src/toy')
const D6_SVG        = fs.readFileSync(path.join(TOY_DIR, 'dice_d6.svg'), 'utf8')
const DICE_UTILS_JS = fs.readFileSync(path.join(TOY_DIR, 'js/dice_utils.js'), 'utf8')

let d6El
const fn = (name) => Object.assign(() => {}, { label: name })

beforeEach(async () => {
  _clearSvgTextCache()
  _resetToyScriptState()
  delete globalThis.dice
  delete globalThis.d6
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    if (url === 'toy/dice_d6.svg')      return { ok: true, text: async () => D6_SVG }
    if (url === 'toy/js/dice_utils.js') return { ok: true, text: async () => DICE_UTILS_JS }
    throw new Error(`unexpected fetch: ${url}`)
  }))
  const layerEl = document.createElementNS(SVG_NS, 'g')
  d6El = await addToy(new Y.Doc(), layerEl, { id: 't1', toyType: 'dice_d6', x: 0, y: 0, color: '#fff' })
  activateLayerToyScripts(new Y.Doc(), layerEl)
  await new Promise(r => setTimeout(r, 0))
})
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

const labels = (res) => Object.fromEntries(Object.entries(res).map(([phase, r]) => [phase, `${r.ns}['${r.ctx}'].${r.fn.label}`]))

describe('getAnimations', () => {
  test('is empty for a toy that declares none', () => {
    expect(getAnimations(d6El, 'Roll', 'd6')).toEqual({})
  })

  test("a 'menu:<key>' context beats '*', phase by phase", () => {
    globalThis.d6.animations = {
      '*': { init: fn('init*'), hold: fn('hold*'), down: fn('down*') },
      'menu:Roll': { down: fn('downRoll') },
    }
    expect(labels(getAnimations(d6El, 'Roll', 'd6'))).toEqual({
      init: "d6['*'].init*", hold: "d6['*'].hold*", down: "d6['menu:Roll'].downRoll",
    })
    expect(labels(getAnimations(d6El, 'Turn Up', 'd6')).down).toBe("d6['*'].down*")
  })

  test("specificity wins across namespaces: the shared dice namespace's 'menu:Roll' beats d6's '*'", () => {
    globalThis.dice.animations = { 'menu:Roll': { down: fn('diceRoll') } }
    globalThis.d6.animations = { '*': { down: fn('d6any') } }
    expect(labels(getAnimations(d6El, 'Roll', 'd6')).down).toBe("dice['menu:Roll'].diceRoll")
  })

  test("a tie goes to the action's own namespace, then to script order", () => {
    globalThis.dice.animations = { '*': { down: fn('dice') } }
    globalThis.d6.animations = { '*': { down: fn('d6') } }
    expect(labels(getAnimations(d6El, 'Roll', 'd6')).down).toBe("d6['*'].d6")
    expect(labels(getAnimations(d6El, 'Roll', undefined)).down).toBe("dice['*'].dice")
  })

  test('warns once about a phase or context nothing reads, and ignores it', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    globalThis.d6.animations = { '*': { 'init ': fn('typo'), down: fn('down') }, 'dblclick': { down: fn('x') } }
    const res = getAnimations(d6El, 'Roll', 'd6')
    getAnimations(d6El, 'Roll', 'd6')
    expect(Object.keys(res)).toEqual(['down'])
    expect(warn).toHaveBeenCalledTimes(2)
    expect(warn.mock.calls.map(c => c[0]).join('\n')).toMatch(/unknown phase 'init '[\s\S]*unknown context 'dblclick'/)
  })

  test('is empty for an element that is not a toy', () => {
    expect(getAnimations(document.createElementNS(SVG_NS, 'g'), 'Roll')).toEqual({})
    expect(getAnimations(null, 'Roll')).toEqual({})
  })
})
