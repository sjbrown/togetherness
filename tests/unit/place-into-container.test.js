/**
 * tests/unit/place-into-container.test.js
 *
 * Adding a toy with a toy tool over a container puts it inside that
 * container, as a dragged toy dropped there would be.
 * findDropTargetForType is the hover/commit hit-test; placeToy's
 * containerId does the placing, in the one 'place' gesture.
 */

// @vitest-environment jsdom
import * as fs from 'fs'
import * as path from 'path'
import { fileURLToPath } from 'url'
import * as Y from 'yjs'
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest'
import { ensureLayerId } from '../../src/op_layers.js'
import {
  TOYS_LAYER, findDropTargetForType, fetchToySvgText, placeToy, projectLayer,
  getContentsGroup, getGeom, _clearSvgTextCache, _resetToyScriptState,
} from '../../src/layer_toys.js'
import { addToy } from '../helpers/toys.js'
import { getOps } from '../../src/op_dag.js'
import { getHead } from '../../src/op_head.js'

const SVG_NS  = 'http://www.w3.org/2000/svg'
const __dir   = path.dirname(fileURLToPath(import.meta.url))
const TOY_DIR = path.resolve(__dir, '../../src/toy')
const read = (f) => fs.readFileSync(path.join(TOY_DIR, f), 'utf8')

const FILES = {
  'toy/tray_sum.svg':          read('tray_sum.svg'),
  'toy/js/tray.js':            read('js/tray.js'),
  'toy/dice_d6.svg':           read('dice_d6.svg'),
  'toy/js/dice_utils.js':      read('js/dice_utils.js'),
  'toy/poker_card_pile.svg':   read('poker_card_pile.svg'),
  'toy/single_poker_card.svg': read('single_poker_card.svg'),
}

beforeEach(() => {
  localStorage.clear()
  _clearSvgTextCache(); _resetToyScriptState()
  delete globalThis.tray; delete globalThis.tray_sum; delete globalThis.dice
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    if (url in FILES) return { ok: true, text: async () => FILES[url] }
    // Script fetches for toys this file doesn't care about
    if (url.startsWith('toy/js/')) return { ok: true, text: async () => '' }
    throw new Error(`unexpected fetch: ${url}`)
  }))
})
afterEach(() => { vi.unstubAllGlobals() })

function freshLayer() {
  const layerEl = ensureLayerId(document.createElementNS(SVG_NS, 'g'), TOYS_LAYER)
  layerEl.id = 'toys-layer'
  return layerEl
}

describe('findDropTargetForType', () => {
  test('a point inside a tray finds it; a point outside finds nothing', async () => {
    const layerEl = freshLayer()
    await addToy(new Y.Doc(), layerEl, { id: 'tray1', toyType: 'tray_sum', x: 400, y: 375, color: '#fff' })

    expect(findDropTargetForType(layerEl, 'dice_d6', 400, 375)).toBe('tray1')
    expect(findDropTargetForType(layerEl, 'dice_d6', 5000, 5000)).toBeNull()
  })

  test('a container with data-tt-matches takes only toy types that match it', async () => {
    const layerEl = freshLayer()
    await addToy(new Y.Doc(), layerEl, { id: 'pile1', toyType: 'poker_card_pile', x: 300, y: 300, color: '#fff' })
    await fetchToySvgText('single_poker_card')
    await fetchToySvgText('dice_d6')

    expect(findDropTargetForType(layerEl, 'single_poker_card', 300, 300)).toBe('pile1')
    expect(findDropTargetForType(layerEl, 'dice_d6', 300, 300)).toBeNull()
  })

  test('a data-tt-matches container is no target until the type’s template is cached', async () => {
    const layerEl = freshLayer()
    await addToy(new Y.Doc(), layerEl, { id: 'pile1', toyType: 'poker_card_pile', x: 300, y: 300, color: '#fff' })

    expect(findDropTargetForType(layerEl, 'single_poker_card', 300, 300)).toBeNull()
  })

  test('nested containers are not targets', async () => {
    const layerEl = freshLayer()
    await addToy(new Y.Doc(), layerEl, { id: 'tray1', toyType: 'tray_sum', x: 400, y: 375, color: '#fff' })
    await addToy(new Y.Doc(), layerEl, { id: 'tray2', toyType: 'tray_sum', x: 0, y: 0, color: '#fff' })
    getContentsGroup(layerEl.querySelector('[data-id="tray1"]'))
      .appendChild(layerEl.querySelector('[data-id="tray2"]'))

    expect(findDropTargetForType(layerEl, 'dice_d6', 400, 375)).toBe('tray1')
  })
})

describe('placeToy with a containerId', () => {
  const TABLE = 'place-into-table'

  async function trayTable() {
    const ydoc = new Y.Doc()
    const layerEl = freshLayer()
    projectLayer(ydoc, layerEl, { tableId: TABLE, authorId: 'user-a', isCreator: true })
    await placeToy(ydoc, layerEl, { id: 'tray1', toyType: 'tray_sum', x: 400, y: 375, color: '#fff' },
                   { authorId: 'user-a', tableId: TABLE })
    return { ydoc, layerEl }
  }

  test('the new toy lands inside the tray, centred on the placement point', async () => {
    const { ydoc, layerEl } = await trayTable()
    const trayEl = layerEl.querySelector('[data-id="tray1"]')
    const trayGeom = getGeom(trayEl)

    const toyEl = await placeToy(ydoc, layerEl, { id: 'die1', toyType: 'dice_d6', x: 350, y: 340, color: '#fff' },
                                 { authorId: 'user-a', tableId: TABLE, containerId: 'tray1' })

    expect(toyEl.parentNode).toBe(getContentsGroup(trayEl))
    const g = getGeom(toyEl)
    expect(g.x + g.width / 2).toBe(350 - trayGeom.x)
    expect(g.y + g.height / 2).toBe(340 - trayGeom.y)
  })

  test('placement and reparent are one place operation, and project onto a peer', async () => {
    const { ydoc, layerEl } = await trayTable()
    const before = [...getOps(ydoc, TOYS_LAYER).values()].length

    await placeToy(ydoc, layerEl, { id: 'die1', toyType: 'dice_d6', x: 350, y: 340, color: '#fff' },
                   { authorId: 'user-a', tableId: TABLE, containerId: 'tray1' })

    const ops = [...getOps(ydoc, TOYS_LAYER).values()]
    expect(ops.length).toBe(before + 1)
    expect(getOps(ydoc, TOYS_LAYER).get(getHead(TABLE, TOYS_LAYER)).gesture).toBe('place')

    const peer = freshLayer()
    projectLayer(ydoc, peer, { tableId: 'peer', authorId: 'user-b' })
    expect(peer.querySelector('[data-id="tray1"] [data-id="die1"]')).toBeTruthy()
    expect(peer.innerHTML).toBe(layerEl.innerHTML)
  })

  test('a container gone by placement time leaves the toy on the table', async () => {
    const { ydoc, layerEl } = await trayTable()

    const toyEl = await placeToy(ydoc, layerEl, { id: 'die1', toyType: 'dice_d6', x: 350, y: 340, color: '#fff' },
                                 { authorId: 'user-a', tableId: TABLE, containerId: 'no-such-tray' })

    expect(toyEl.parentNode).toBe(layerEl)
  })
})
