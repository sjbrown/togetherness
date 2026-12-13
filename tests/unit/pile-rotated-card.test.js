// @vitest-environment jsdom
import * as fs from 'fs'
import * as path from 'path'
import { fileURLToPath } from 'url'
import * as Y from 'yjs'
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest'
import { ensureLayerId } from '../../src/op_layers.js'
import {
  TOYS_LAYER, addToyEl, activateLayerToyScripts, findEl, invokeMenuAction,
  runInitializers, reparentEl, ensureEnvelope, deleteEl, applyRotate, getGeom,
  _clearSvgTextCache, _resetToyScriptState,
} from '../../src/layer_toys.js'

const SVG_NS = 'http://www.w3.org/2000/svg'
const __dir  = path.dirname(fileURLToPath(import.meta.url))
const TOY    = (f) => fs.readFileSync(path.resolve(__dir, '../../src/toy', f), 'utf8')
const SVGS   = {
  'toy/poker_card_pile.svg':    TOY('poker_card_pile.svg'),
  'toy/single_poker_card.svg':  TOY('single_poker_card.svg'),
}
const JS = fs.readFileSync(path.resolve(__dir, '../../src/toy/js/container.js'), 'utf8')
const DECK_JS = fs.readFileSync(path.resolve(__dir, '../../src/toy/js/deck.js'), 'utf8')

let onReparent, onDelete
beforeEach(() => {
  _clearSvgTextCache()
  _resetToyScriptState()
  delete globalThis.poker_card_pile
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    if (SVGS[url]) return { ok: true, text: async () => SVGS[url] }
    if (url === 'toy/js/container.js') return { ok: true, text: async () => JS }
    if (url === 'toy/js/deck.js') return { ok: true, text: async () => DECK_JS }
    throw new Error(`unexpected fetch: ${url}`)
  }))
})
afterEach(() => {
  vi.unstubAllGlobals()
  document.removeEventListener('toy:reparent', onReparent)
  document.removeEventListener('toy:delete', onDelete)
})

const rotorOf = (el) => el.querySelector(':scope > svg > .tt_rotor')

describe('a rotated card drawn from a pile', () => {
  // The card turns inside its own <svg>, about its viewBox centre, wherever
  // the pile puts it.
  test('keeps rotating about its own centre', async () => {
    const ydoc = new Y.Doc()
    const layerEl = document.createElementNS(SVG_NS, 'g')
    layerEl.id = 'toys-layer'
    ensureLayerId(layerEl, TOYS_LAYER)
    const opts = { gesture: 'test', authorId: 'a', tableId: 't' }
    onReparent = (e) => ensureEnvelope(ydoc, layerEl, () => reparentEl(layerEl, e.detail.id, e.detail.containerId), opts)
    onDelete   = (e) => ensureEnvelope(ydoc, layerEl, () => deleteEl(layerEl, e.detail.id), opts)
    document.addEventListener('toy:reparent', onReparent)
    document.addEventListener('toy:delete', onDelete)

    const ids = ['c1', 'c2', 'c3']
    ids.forEach((id, i) => addToyEl(ydoc, layerEl,
      { id, toyType: 'single_poker_card', x: 100 + 300 * i, y: 100, color: '#fff' }, SVGS['toy/single_poker_card.svg']))
    addToyEl(ydoc, layerEl, { id: 'p', toyType: 'poker_card_pile', x: 600, y: 600, color: '#fff' }, SVGS['toy/poker_card_pile.svg'])
    activateLayerToyScripts(ydoc, layerEl)
    await new Promise(r => setTimeout(r, 0))

    applyRotate(findEl(layerEl, 'c3'), 90)
    ensureEnvelope(ydoc, layerEl, () => runInitializers(findEl(layerEl, 'p'), 'poker_card_pile', ids), opts)

    invokeMenuAction(ydoc, layerEl, findEl(layerEl, 'p'), 'poker_card_pile', 'Draw', {}, 'a', 't')

    const drawn = findEl(layerEl, 'c3')
    expect(drawn.parentElement).toBe(layerEl)
    expect(drawn.hasAttribute('transform')).toBe(false)
    expect(rotorOf(drawn).getAttribute('transform')).toBe('rotate(90 50 75)')
    const g = getGeom(drawn)
    expect({ cx: g.x + g.width / 2, cy: g.y + g.height / 2 }).toEqual({ cx: 730, cy: 600 })
  })
})
