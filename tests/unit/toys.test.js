// @vitest-environment jsdom
import * as fs from 'fs'
import * as path from 'path'
import { fileURLToPath } from 'url'
import * as Y from 'yjs'
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  svgTextToDom,  addToyEl, deleteEl,
  getGeom, getEditFields, editEl, previewEdit, reparentEl, findEl,
  hslToRgb, colorMatrixValues, selectModes, nextSelectMode,
  _clearSvgTextCache, _resetToyScriptState, activateLayerToyScripts,
  newToyId, _getScriptsFragment, initializeToy,
  syncRotation, resolveRotation, applyRotate,
  applyMove, applyResize, ROTATE_SNAP_DEG, getNamespacesForType,
} from '../../src/layer_toys.js'
import { addToy } from '../helpers/toys.js'
import { getRotation } from '../../src/geometry.js'

const __dir   = path.dirname(fileURLToPath(import.meta.url))
const TOY_DIR = path.resolve(__dir, '../../src/toy')

// Real assets — needed for the name/color tests below, which depend on
// tray_sum's actual .name_container/.tspan_name and .colorable structure
// (the generic TOY_SVG fixture above has neither).
const TRAY_SUM_SVG  = fs.readFileSync(path.join(TOY_DIR, 'tray_sum.svg'), 'utf8')
const TRAY_JS        = fs.readFileSync(path.join(TOY_DIR, 'js/tray.js'), 'utf8')
const D6_SVG         = fs.readFileSync(path.join(TOY_DIR, 'dice_d6.svg'), 'utf8')
const DICE_UTILS_JS  = fs.readFileSync(path.join(TOY_DIR, 'js/dice_utils.js'), 'utf8')
const CHIP_SVG       = fs.readFileSync(path.join(TOY_DIR, 'chip.svg'), 'utf8')
const TOKEN_GLASS_SVG = fs.readFileSync(path.join(TOY_DIR, 'token_glass.svg'), 'utf8')
const SINGLE_POKER_CARD_SVG = fs.readFileSync(path.join(TOY_DIR, 'single_poker_card.svg'), 'utf8')
const CARD_JS = fs.readFileSync(path.join(TOY_DIR, 'js/card.js'), 'utf8')

// ── Fixtures & helpers ──────────────────────────────────────────────────────

const TOY_SVG = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg"
     xmlns:xlink="http://www.w3.org/1999/xlink"
     xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape"
     xmlns:sodipodi="http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd"
     width="80" height="100" id="token_solidcolor" inkscape:version="0.92">
  <defs>
    <filter id="app-filter-colorize"><feColorMatrix id="recolorize-filter-matrix" type="matrix" values="1 0 0 0 0"/></filter>
    <linearGradient id="grad"><stop offset="0"/></linearGradient>
  </defs>
  <sodipodi:namedview id="namedview1" inkscape:zoom="4"/>
  <script type="text/javascript" src="js/dice_utils.js" data-namespace="dice" id="script_dice_utils"/>
  <script type="text/javascript" data-namespace="token_solidcolor" id="script_token_solidcolor"><![CDATA[ var token_solidcolor = { menu: {} } ]]></script>
  <g id="layer1" filter="url(#app-filter-colorize)" inkscape:label="strip-me" class="colorable">
    <circle id="token_front" r="34" cx="40" cy="45" style="fill:url(#grad);filter:url(#app-filter-colorize)"/>
    <text id="label"><tspan id="ts">5</tspan></text>
    <use id="ref" xlink:href="#token_front"/>
  </g>
</svg>`

// First descendant matching a tag name.
const find = (root, tagName) => root.querySelector(tagName)
// All descendants matching a tag name.
const findAll = (root, tagName) => [...root.querySelectorAll(tagName)]

// svgTextToDom returns { svgEl, ... } — a real, immediately-readable DOM element.
function importRoot(svgText, prefix) {
  return svgTextToDom(svgText, prefix).svgEl
}

function sync(a, b) {
  Y.applyUpdate(a, Y.encodeStateAsUpdate(b))
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a))
}

// addToy fetches the toy file; stub it to return our fixture.
beforeEach(() => {
  _clearSvgTextCache()
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, text: async () => TOY_SVG })))
})
afterEach(() => { vi.unstubAllGlobals() })

// ── ID helpers ─────────────────────────────────────────────────────────────────

describe('newToyId', () => {
  test('id starts with tt-t-v1-', () => {
    expect(newToyId().slice(0, 8)).toBe('tt-t-v1-')
  })

  test('successive calls produce distinct ids', () => {
    const ids = new Set(Array.from({ length: 50 }, () => newToyId()))
    expect(ids.size).toBe(50)
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// svgTextToDom — the SVG importer
// ─────────────────────────────────────────────────────────────────────────────

describe('svgTextToDom — namespacing, url rewriting, viewBox synthesis', () => {
  test('namespaces the root id', () => {
    expect(importRoot(TOY_SVG, 'P__').getAttribute('id')).toBe('P__token_solidcolor')
  })

  test('namespaces descendant ids', () => {
    expect(find(importRoot(TOY_SVG, 'P__'), 'circle').getAttribute('id')).toBe('P__token_front')
  })

  test('rewrites url(#id) references in attributes', () => {
    const g = find(importRoot(TOY_SVG, 'P__'), 'g')
    expect(g.getAttribute('filter')).toBe('url(#P__app-filter-colorize)')
  })

  test('rewrites url(#id) references inside style', () => {
    const style = find(importRoot(TOY_SVG, 'P__'), 'circle').getAttribute('style')
    expect(style).toContain('url(#P__grad)')
    expect(style).toContain('url(#P__app-filter-colorize)')
  })

  test('rewrites xlink:href fragment references', () => {
    const XLINK_NS = 'http://www.w3.org/1999/xlink'
    expect(find(importRoot(TOY_SVG, 'P__'), 'use').getAttributeNS(XLINK_NS, 'href')).toBe('#P__token_front')
  })

  test('extracts <script> elements as data, never into the toy\u2019s own subtree', () => {
    const { scripts } = svgTextToDom(TOY_SVG, 'P__')
    expect(scripts.length).toBe(2)

    const srcScript = scripts.find(s => s.src)
    expect(srcScript.src).toBe('js/dice_utils.js')
    expect(srcScript.namespace).toBe('dice')
    expect(srcScript.code).toBe('')

    const inlineScript = scripts.find(s => s.namespace === 'token_solidcolor')
    expect(inlineScript.code).toContain('token_solidcolor')

    // Never in the toy's own subtree itself, live or at rest — see layer_toys.js,
    // "Script hoisting".
    expect(findAll(importRoot(TOY_SVG, 'P__'), 'script').length).toBe(0)
  })

  test('drops foreign-namespace elements (sodipodi/inkscape)', () => {
    expect(find(importRoot(TOY_SVG, 'P__'), 'namedview')).toBeNull()
  })

  test('drops foreign-namespace attributes', () => {
    const root = importRoot(TOY_SVG, 'P__')
    expect(root.getAttribute('inkscape:version')).toBeNull()
    expect(find(root, 'g').getAttribute('inkscape:label')).toBeNull()
  })

  test('preserves element text content', () => {
    const tspan = find(importRoot(TOY_SVG, 'P__'), 'tspan')
    expect(tspan.textContent).toBe('5')
  })

  test('synthesizes a viewBox from width/height when absent', () => {
    expect(importRoot(TOY_SVG, 'P__').getAttribute('viewBox')).toBe('0 0 80 100')
  })

  test('preserves an existing viewBox', () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 26 26" width="100" height="100" id="m"><circle/></svg>`
    expect(importRoot(svg, 'P__').getAttribute('viewBox')).toBe('0 0 26 26')
  })

  test('two instances with different prefixes do not collide', () => {
    const a = importRoot(TOY_SVG, 'A__')
    const b = importRoot(TOY_SVG, 'B__')
    expect(find(a, 'circle').getAttribute('id')).toBe('A__token_front')
    expect(find(b, 'circle').getAttribute('id')).toBe('B__token_front')
    expect(find(a, 'g').getAttribute('filter')).toBe('url(#A__app-filter-colorize)')
    expect(find(b, 'g').getAttribute('filter')).toBe('url(#B__app-filter-colorize)')
  })

  test('assigns IDs to elements that lack them', () => {
    const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" id="root">
  <defs>
    <filter id="filter1">
      <feColorMatrix type="matrix"/>
    </filter>
  </defs>
  <g id="has-id">
    <circle r="10"/>
    <rect width="20" height="20"/>
    <text>No ID</text>
  </g>
  <g>
    <ellipse cx="50" cy="50" rx="10" ry="5"/>
  </g>
</svg>`
    const root = importRoot(svg, 'P__')
    const gs = findAll(root, 'g')
    const circles = findAll(root, 'circle')
    const rects = findAll(root, 'rect')
    const texts = findAll(root, 'text')
    const ellipses = findAll(root, 'ellipse')

    // Elements that had IDs should be prefixed
    expect(find(root, 'filter').getAttribute('id')).toMatch(/^P__filter1/)
    expect(gs[0].getAttribute('id')).toMatch(/^P__has-id/)

    // Elements that lacked IDs should now have generated ones
    expect(circles[0].getAttribute('id')).toMatch(/^P__\d+$/)
    expect(rects[0].getAttribute('id')).toMatch(/^P__\d+$/)
    expect(texts[0].getAttribute('id')).toMatch(/^P__\d+$/)
    expect(ellipses[0].getAttribute('id')).toMatch(/^P__\d+$/)
    expect(gs[1].getAttribute('id')).toMatch(/^P__\d+$/)

    // All generated IDs should be unique
    const allIds = [circles, rects, texts, ellipses, [gs[1]]].flat().map(el => el.getAttribute('id'))
    expect(new Set(allIds).size).toBe(allIds.length)
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// addToy / deleteEl / layerData
// ─────────────────────────────────────────────────────────────────────────────
//
// addToy's own wrapper-attribute/positioning/id-namespacing/script-hoisting
// behavior is comprehensively covered in toys-dom-ops.test.js (it shares
// buildToyEl with addToyEl) -- kept here is what isn't covered there:
// the reject-and-write-nothing failure paths, deleteEl's own return
// contract, and the "scripts never in the toy's own DOM" property.

describe('addToy', () => {
  test('throws on unknown toy type and places nothing', async () => {
    const ydoc = new Y.Doc()
    const layerEl = document.createElementNS('http://www.w3.org/2000/svg', 'g')
    await expect(
      addToy(ydoc, layerEl, { id: 'x', toyType: 'nope', x: 0, y: 0 })
    ).rejects.toThrow(/unknown toy type/)
    expect(layerEl.children.length).toBe(0)
  })

  test('throws when the toy file cannot be loaded', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404 })))
    const ydoc = new Y.Doc()
    const layerEl = document.createElementNS('http://www.w3.org/2000/svg', 'g')
    await expect(
      addToy(ydoc, layerEl, { id: 'x', toyType: 'meeple', x: 0, y: 0 })
    ).rejects.toThrow(/failed to load/)
    expect(layerEl.children.length).toBe(0)
  })
})

describe('deleteEl', () => {
  test('removes the toy <g> from the layer', async () => {
    const ydoc = new Y.Doc()
    const layerEl = document.createElementNS('http://www.w3.org/2000/svg', 'g')
    await addToy(ydoc, layerEl, { id: 't1', toyType: 'meeple', x: 0, y: 0 })
    await addToy(ydoc, layerEl, { id: 't2', toyType: 'meeple', x: 0, y: 0 })

    expect(deleteEl(layerEl, 't1')).toBe(true)
    expect(layerEl.children.length).toBe(1)
    expect(layerEl.children[0].getAttribute('data-id')).toBe('t2')
  })

  test('returns false for an unknown id', () => {
    const layerEl = document.createElementNS('http://www.w3.org/2000/svg', 'g')
    expect(deleteEl(layerEl, 'nope')).toBe(false)
  })
})

describe('layerData / scripts stay out of the toy\'s own DOM', () => {
  test('scripts are never in a placed toy\'s own DOM \u2014 hoisted to the document instead', async () => {
    const ydoc = new Y.Doc()
    const layerEl = document.createElementNS('http://www.w3.org/2000/svg', 'g')
    const toyEl = await addToy(ydoc, layerEl, { id: 't1', toyType: 'meeple', x: 0, y: 0 })

    // Not in the mirrored DOM used for on-screen rendering...
    expect(toyEl.querySelector('script')).toBeNull()
    // ...hoisted into the document's own scripts fragment instead.
    expect(_getScriptsFragment(ydoc).toArray().length).toBe(1) // just the inline 'd6'
  })
})

describe('scoped lookup ($)', () => {
  test('rewrites a bare #id to the toy-instance-namespaced id and finds it', async () => {
    const ydoc = new Y.Doc()
    const layerEl = document.createElementNS('http://www.w3.org/2000/svg', 'g')
    const toyEl = await addToy(ydoc, layerEl, { id: 't1', toyType: 'meeple', x: 0, y: 0 })

    const found = toyEl.$('#token_front')
    expect(found).not.toBeNull()
    expect(found.getAttribute('id')).toBe('t1__token_front')
  })

  test('rewrites every #token in a compound selector, leaving classes alone', async () => {
    const ydoc = new Y.Doc()
    const layerEl = document.createElementNS('http://www.w3.org/2000/svg', 'g')
    const toyEl = await addToy(ydoc, layerEl, { id: 't1', toyType: 'meeple', x: 0, y: 0 })

    const found = toyEl.$('#label #ts')
    expect(found).not.toBeNull()
    expect(found.getAttribute('id')).toBe('t1__ts')
  })

  test('returns null when the rewritten id has no match, same as querySelector', async () => {
    const ydoc = new Y.Doc()
    const layerEl = document.createElementNS('http://www.w3.org/2000/svg', 'g')
    const toyEl = await addToy(ydoc, layerEl, { id: 't1', toyType: 'meeple', x: 0, y: 0 })

    expect(toyEl.$('#does_not_exist')).toBeNull()
  })

  test('two instances of the same type resolve to their own ids, not the other\u2019s', async () => {
    const ydoc = new Y.Doc()
    const layerEl = document.createElementNS('http://www.w3.org/2000/svg', 'g')
    const elA = await addToy(ydoc, layerEl, { id: 'a', toyType: 'meeple', x: 0, y: 0 })
    const elB = await addToy(ydoc, layerEl, { id: 'b', toyType: 'meeple', x: 0, y: 0 })

    expect(elA.$('#token_front').getAttribute('id')).toBe('a__token_front')
    expect(elB.$('#token_front').getAttribute('id')).toBe('b__token_front')
  })

  test('.$() is only on the toy root; a nested element reaches it via closest()', async () => {
    const ydoc = new Y.Doc()
    const layerEl = document.createElementNS('http://www.w3.org/2000/svg', 'g')
    const toyEl = await addToy(ydoc, layerEl, { id: 't1', toyType: 'meeple', x: 0, y: 0 })

    const nested = toyEl.querySelector('#t1__ts')
    expect(nested.$).toBeUndefined()

    const root = nested.closest('[data-toy-type]')
    expect(root).toBe(toyEl)
    expect(root.$('#token_front').getAttribute('id')).toBe('t1__token_front')
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// getGeom — raw bbox from a rendered toy svgEl (PAD lives in the overlay)
// ─────────────────────────────────────────────────────────────────────────────

describe('getGeom (toys)', () => {
  // addToy places the embedded <svg> at x = cx - width/2, y = cy - height/2,
  // using the toy's own native size — TOY_SVG (see top of file) is 80x100,
  // not square, so width/height are tracked separately here on purpose.
  // getGeom reads those attrs off the rendered svgEl — no padding.
  const TOY_WIDTH  = 80
  const TOY_HEIGHT = 100

  test('returns numeric bbox centered on the placement point', async () => {
    const ydoc = new Y.Doc()
    const layerEl = document.createElementNS('http://www.w3.org/2000/svg', 'g')
    const toyEl = await addToy(ydoc, layerEl, { id: 't1', toyType: 'meeple', x: 100, y: 200 })
    const geo = getGeom(toyEl)
    expect(geo).toEqual({ x: 100 - TOY_WIDTH / 2, y: 200 - TOY_HEIGHT / 2, width: TOY_WIDTH, height: TOY_HEIGHT })
    expect(typeof geo.x).toBe('number')
    expect(typeof geo.width).toBe('number')
  })

  test('returns the exact embedded svg bounds', async () => {
    const ydoc = new Y.Doc()
    const layerEl = document.createElementNS('http://www.w3.org/2000/svg', 'g')
    const toyEl = await addToy(ydoc, layerEl, { id: 't1', toyType: 'meeple', x: 50, y: 80 })
    const geo = getGeom(toyEl)
    expect(geo.x).toBe(50 - TOY_WIDTH / 2)
    expect(geo.y).toBe(80 - TOY_HEIGHT / 2)
    expect(geo.width).toBe(TOY_WIDTH)
    expect(geo.height).toBe(TOY_HEIGHT)
  })

  test('returns null for a missing toy / nullish input', () => {
    const layerEl = document.createElementNS('http://www.w3.org/2000/svg', 'g')
    expect(getGeom(layerEl.querySelector('[data-id="nope"]'))).toBeNull()
    expect(getGeom(null)).toBeNull()
  })

  test('returns correct geometry after the embedded svg is repositioned', async () => {
    const ydoc = new Y.Doc()
    const layerEl = document.createElementNS('http://www.w3.org/2000/svg', 'g')
    const toyEl = await addToy(ydoc, layerEl, { id: 't1', toyType: 'meeple', x: 100, y: 100 })

    // simulate a drag: mutate the embedded svg's x and y directly
    const svg = toyEl.querySelector('svg')
    svg.setAttribute('x', '200')
    svg.setAttribute('y', '300')

    const geo = getGeom(toyEl)
    expect(geo.x).toBe(200)
    expect(geo.y).toBe(300)
  })

  test('geometry from two instances does not bleed between them', async () => {
    const ydoc = new Y.Doc()
    const layerEl = document.createElementNS('http://www.w3.org/2000/svg', 'g')
    const toyA = await addToy(ydoc, layerEl, { id: 'a', toyType: 'meeple', x: 100, y: 100 })
    const toyB = await addToy(ydoc, layerEl, { id: 'b', toyType: 'meeple', x: 400, y: 400 })

    const geoA = getGeom(toyA)
    const geoB = getGeom(toyB)
    expect(geoA.x).toBe(100 - TOY_WIDTH / 2)
    expect(geoB.x).toBe(400 - TOY_WIDTH / 2)
    expect(geoA.x).not.toBe(geoB.x)
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// Movement — a committed drag ends up at the embedded <svg>'s x/y. The
// concurrent-move/recolor/converge properties these used to also check
// relied on Yjs XmlFragment's fine-grained attribute-merge CRDT — toys
// don't sync that way anymore (DOM + op log, with the deliberately-designed
// conflict system in toys-layer-api.test.js's resolveToyBranchConflict /
// buildToyForkSeed / adoptToyBranch blocks), so that part is redundant with
// that real coverage now, not a property of movement specifically.
// ─────────────────────────────────────────────────────────────────────────────

function commitMove(toyEl, x, y) {
  const svg = toyEl?.querySelector('svg')
  if (!svg) return false
  svg.setAttribute('x', String(x))
  svg.setAttribute('y', String(y))
  return true
}

describe('selectModes / nextSelectMode', () => {
  // selectModes reads classes off the toy's own embedded <svg>
  // (domEl.querySelector(':scope > svg')) -- a minimal <g><svg class="..">
  // wrapper is enough to exercise it without going through addToy/fetch.
  function makeToyDom(classes = []) {
    const g = document.createElementNS('http://www.w3.org/2000/svg', 'g')
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    if (classes.length) svg.setAttribute('class', classes.join(' '))
    g.appendChild(svg)
    return g
  }

  test('selectModes always includes sel-action, plus sel-resize/sel-rotate/sel-rummage per class', () => {
    expect(selectModes(makeToyDom())).toEqual(['sel-action'])
    expect(selectModes(makeToyDom(['tt_mode_resize']))).toEqual(['sel-action', 'sel-resize'])
    expect(selectModes(makeToyDom(['tt_mode_rotate']))).toEqual(['sel-action', 'sel-rotate'])
    expect(selectModes(makeToyDom(['tt_mode_resize', 'tt_mode_rotate']))).toEqual(['sel-action', 'sel-resize', 'sel-rotate'])
    expect(selectModes(makeToyDom(['tt_mode_resize', 'tt_mode_rummage']))).toEqual(['sel-action', 'sel-resize', 'sel-rummage'])
    expect(selectModes(makeToyDom(['tt_mode_resize', 'tt_mode_rotate', 'tt_mode_rummage'])))
      .toEqual(['sel-action', 'sel-resize', 'sel-rotate', 'sel-rummage'])
  })

  test('nextSelectMode cycles sel-action <-> sel-rotate for a rotatable toy (chip, single_poker_card)', () => {
    const domEl = makeToyDom(['tt_mode_rotate'])
    expect(nextSelectMode(domEl, null)).toBe('sel-action')
    expect(nextSelectMode(domEl, 'sel-action')).toBe('sel-rotate')
    expect(nextSelectMode(domEl, 'sel-rotate')).toBe('sel-action')
  })

  test('nextSelectMode cycles through resize then rotate for a toy declaring both', () => {
    const domEl = makeToyDom(['tt_mode_resize', 'tt_mode_rotate'])
    expect(nextSelectMode(domEl, null)).toBe('sel-action')
    expect(nextSelectMode(domEl, 'sel-action')).toBe('sel-resize')
    expect(nextSelectMode(domEl, 'sel-resize')).toBe('sel-rotate')
    expect(nextSelectMode(domEl, 'sel-rotate')).toBe('sel-action')
  })

  test('nextSelectMode cycles sel-action <-> sel-resize for a resizable toy', () => {
    const domEl = makeToyDom(['tt_mode_resize'])
    expect(nextSelectMode(domEl, null)).toBe('sel-action')
    expect(nextSelectMode(domEl, 'sel-action')).toBe('sel-resize')
    expect(nextSelectMode(domEl, 'sel-resize')).toBe('sel-action')
  })

  test('nextSelectMode always offers sel-action for a toy with no resize capability', () => {
    const domEl = makeToyDom()
    expect(nextSelectMode(domEl, null)).toBe('sel-action')
    expect(nextSelectMode(domEl, 'sel-action')).toBe('sel-action')
  })

  test('nextSelectMode cycles through rummage for a toy that declares it', () => {
    const domEl = makeToyDom(['tt_mode_resize', 'tt_mode_rummage'])
    expect(nextSelectMode(domEl, null)).toBe('sel-action')
    expect(nextSelectMode(domEl, 'sel-action')).toBe('sel-resize')
    expect(nextSelectMode(domEl, 'sel-resize')).toBe('sel-rummage')
    expect(nextSelectMode(domEl, 'sel-rummage')).toBe('sel-action')
  })

  test('a toy with only the rummage capability cycles sel-action <-> sel-rummage', () => {
    const domEl = makeToyDom(['tt_mode_rummage'])
    expect(nextSelectMode(domEl, 'sel-action')).toBe('sel-rummage')
    expect(nextSelectMode(domEl, 'sel-rummage')).toBe('sel-action')
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// Rotation. Only tt_mode_rotate toys rotate, always
// about their own fixed centre -- no placeable pivot the way a rect's
// sel-rotate-pivot has, so this is deliberately the simple half of
// layer_drawing.js's rotation design: a degree count and nothing else.
// ─────────────────────────────────────────────────────────────────────────────

describe('rotation (toys)', () => {
  // getRotation/syncRotation/resolveRotation/applyRotate all read data-rotate
  // off the toy's OUTER <g> (data-id lives there); the transform itself is
  // drawn on the <svg>'s .tt_rotor --
  // mirrors layer_drawing.js's rule that a shape's geometry (here: the embedded
  // svg's x/y/width/height) never reflects its own rotation.
  function makeRotatableToyDom({ x = 50, y = 50, width = 100, height = 100, rotate, rotor = true } = {}) {
    const NS = 'http://www.w3.org/2000/svg'
    const g = document.createElementNS(NS, 'g')
    g.setAttribute('data-id', 't1')
    const svg = document.createElementNS(NS, 'svg')
    svg.setAttribute('class', 'chip tt_mode_rotate')
    svg.setAttribute('x', String(x))
    svg.setAttribute('y', String(y))
    svg.setAttribute('width', String(width))
    svg.setAttribute('height', String(height))
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`)
    if (rotor) {
      const r = document.createElementNS(NS, 'g')
      r.setAttribute('class', 'tt_rotor')
      svg.appendChild(r)
    }
    g.appendChild(svg)
    if (rotate != null) g.setAttribute('data-rotate', String(rotate))
    return g
  }
  const rotorOf = (g) => g.querySelector(':scope > svg > .tt_rotor')

  test('toys turn in 15° steps, so hexes can turn by 60°', () => {
    expect(ROTATE_SNAP_DEG).toBe(15)
  })

  test('getRotation reads data-rotate off the OUTER <g>, defaulting to 0', () => {
    expect(getRotation(makeRotatableToyDom())).toBe(0)
    expect(getRotation(makeRotatableToyDom({ rotate: 90 }))).toBe(90)
    expect(getRotation(null)).toBe(0)
  })

  test('a toy always turns about its own centre, even one carrying pivot attributes', () => {
    const g = makeRotatableToyDom({ x: 50, y: 50, width: 100, height: 100, rotate: 30 })
    g.setAttribute('data-pivot-x', '0')
    g.setAttribute('data-pivot-y', '0')
    expect(resolveRotation(g)).toEqual({ deg: 30, cx: 100, cy: 100 })
    expect(resolveRotation(g, { x: 0, y: 0, width: 40, height: 20 })).toEqual({ deg: 30, cx: 20, cy: 10 })
  })

  test('the centre falls back to the origin when geometry is unavailable', () => {
    const g = document.createElementNS('http://www.w3.org/2000/svg', 'g') // no embedded <svg> at all
    g.setAttribute('data-rotate', '30')
    expect(resolveRotation(g)).toEqual({ deg: 30, cx: 0, cy: 0 })
  })

  test('resolveRotation is null for an unrotated toy, { deg, cx, cy } in canvas space otherwise', () => {
    expect(resolveRotation(makeRotatableToyDom())).toBeNull()
    expect(resolveRotation(makeRotatableToyDom({ rotate: 30 }))).toEqual({ deg: 30, cx: 100, cy: 100 })
  })

  test('syncRotation turns the .tt_rotor about the centre of the toy\'s own viewBox', () => {
    const g = makeRotatableToyDom({ rotate: 30 })
    syncRotation(g)
    expect(rotorOf(g).getAttribute('transform')).toBe('rotate(30 50 50)')
    expect(g.hasAttribute('transform')).toBe(false)
  })

  test('the pivot is in viewBox units, whatever the viewBox origin and the drawn size', () => {
    const g = makeRotatableToyDom({ width: 200, height: 100, rotate: 90 })
    g.querySelector('svg').setAttribute('viewBox', '10 20 100 50')
    syncRotation(g)
    expect(rotorOf(g).getAttribute('transform')).toBe('rotate(90 60 45)')
  })

  test('without a viewBox the pivot is the centre of width x height', () => {
    const g = makeRotatableToyDom({ width: 80, height: 60, rotate: 90 })
    g.querySelector('svg').removeAttribute('viewBox')
    syncRotation(g)
    expect(rotorOf(g).getAttribute('transform')).toBe('rotate(90 40 30)')
  })

  test('a rotation of 0 carries no transform at all', () => {
    const g = makeRotatableToyDom({ rotate: 0 })
    syncRotation(g)
    expect(rotorOf(g).getAttribute('transform')).toBeNull()
  })

  test('a toy with no data-rotate at all -- true of almost every toy -- is left completely alone', () => {
    const g = makeRotatableToyDom()                         // no `rotate` option -> no data-rotate attr
    rotorOf(g).setAttribute('transform', 'translate(5 5)')  // stands in for anything already there
    syncRotation(g)
    expect(rotorOf(g).getAttribute('transform')).toBe('translate(5 5)')
  })

  test('a toy without a .tt_rotor keeps its markup as it is, even with a data-rotate', () => {
    const g = makeRotatableToyDom({ rotate: 90, rotor: false })
    syncRotation(g)
    expect(g.hasAttribute('transform')).toBe(false)
    expect(g.querySelector('[transform]')).toBeNull()
  })

  test('applyRotate writes a normalized degree count and derives the transform in one call', () => {
    const g = makeRotatableToyDom()
    applyRotate(g, -30)
    expect(g.getAttribute('data-rotate')).toBe('330')
    expect(rotorOf(g).getAttribute('transform')).toBe('rotate(330 50 50)')
  })

  test('applyMove keeps a rotated toy\'s transform as it was', () => {
    const g = makeRotatableToyDom({ rotate: 90 })
    syncRotation(g)
    applyMove(g, 300, 300)
    expect(rotorOf(g).getAttribute('transform')).toBe('rotate(90 50 50)')
    expect(g.getAttribute('data-rotate')).toBe('90')
  })

  test('applyResize re-pivots a rotated toy on its new size', () => {
    const g = makeRotatableToyDom({ x: 0, y: 0, width: 100, height: 100, rotate: 45 })
    // A tt_wh_follow_resize part makes the toy reflow, so its viewBox tracks the new size.
    const bg = document.createElementNS('http://www.w3.org/2000/svg', 'rect')
    bg.setAttribute('class', 't1__tt_wh_follow_resize')
    g.querySelector(':scope > svg').appendChild(bg)
    syncRotation(g)
    expect(rotorOf(g).getAttribute('transform')).toBe('rotate(45 50 50)')

    applyResize(g, 0, 0, 200, 200)
    expect(rotorOf(g).getAttribute('transform')).toBe('rotate(45 100 100)')
  })

  test('applyMove on a NEVER-rotated toy never touches transform at all -- near-zero overhead for the common case', () => {
    const g = makeRotatableToyDom()   // no data-rotate
    applyMove(g, 200, 200)
    expect(g.querySelector('[transform]')).toBeNull()
    expect(g.hasAttribute('transform')).toBe(false)
  })
})

describe('movement', () => {
  // TOY_SVG (top of file) is 80x100 — addToy places it at x = cx - 40, y = cy - 50.
  const TOY_WIDTH  = 80
  const TOY_HEIGHT = 100

  test('committing a move updates the embedded svg position', async () => {
    const ydoc = new Y.Doc()
    const layerEl = document.createElementNS('http://www.w3.org/2000/svg', 'g')
    const toyEl = await addToy(ydoc, layerEl, { id: 't', toyType: 'meeple', x: 100, y: 100 })
    expect(toyEl.querySelector('svg').getAttribute('x')).toBe(String(100 - TOY_WIDTH / 2))

    commitMove(toyEl, 200, 250)
    const svg = toyEl.querySelector('svg')
    expect(svg.getAttribute('x')).toBe('200')
    expect(svg.getAttribute('y')).toBe('250')
  })

  test('getGeom reflects the moved position', async () => {
    const ydoc = new Y.Doc()
    const layerEl = document.createElementNS('http://www.w3.org/2000/svg', 'g')
    const toyEl = await addToy(ydoc, layerEl, { id: 't', toyType: 'meeple', x: 100, y: 100 })
    commitMove(toyEl, 300, 0)
    const geo = getGeom(toyEl)
    expect(geo).toEqual({ x: 300, y: 0, width: TOY_WIDTH, height: TOY_HEIGHT })
  })
})


// ─────────────────────────────────────────────────────────────────────────────
// colorMatrixValues
// ─────────────────────────────────────────────────────────────────────────────

describe('colorMatrixValues', () => {
  function parseMatrix(str) { return str.trim().split(/\s+/).map(Number) }

  test('produces a 20-value string', () => {
    expect(parseMatrix(colorMatrixValues('hsl(0, 100%, 50%)')).length).toBe(20)
  })
  test('red hsl(0,100%,50%) → R≈1, G≈0, B≈0', () => {
    const m = parseMatrix(colorMatrixValues('hsl(0, 100%, 50%)'))
    expect(m[0]).toBeCloseTo(1, 2); expect(m[5]).toBeCloseTo(0, 2); expect(m[10]).toBeCloseTo(0, 2)
  })
  test('very dark color is boosted (sum of RGB ≥ 0.9)', () => {
    const m = parseMatrix(colorMatrixValues('hsl(0, 0%, 5%)'))
    expect(m[0] + m[5] + m[10]).toBeGreaterThanOrEqual(0.9)
  })
  test('hex #ff0000 → pure red', () => {
    const m = parseMatrix(colorMatrixValues('#ff0000'))
    expect(m[0]).toBeCloseTo(1, 2); expect(m[5]).toBeCloseTo(0, 2); expect(m[10]).toBeCloseTo(0, 2)
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// applyColor (via addToy)
// ─────────────────────────────────────────────────────────────────────────────

describe('applyColor (via addToy)', () => {
  test('feColorMatrix values are set after placement (red)', async () => {
    const ydoc = new Y.Doc()
    const layerEl = document.createElementNS('http://www.w3.org/2000/svg', 'g')
    const toyEl = await addToy(ydoc, layerEl, {
      id: 't1', toyType: 'meeple', x: 100, y: 100,
      color: 'hsl(0, 100%, 50%)',
    })
    const m = toyEl.querySelector('feColorMatrix').getAttribute('values').trim().split(/\s+/).map(Number)
    expect(m[0]).toBeCloseTo(1, 2)
    expect(m[5]).toBeCloseTo(0, 2)
    expect(m[10]).toBeCloseTo(0, 2)
  })

  test('two players get different feColorMatrix values', async () => {
    const ydoc = new Y.Doc()
    const layerEl = document.createElementNS('http://www.w3.org/2000/svg', 'g')
    const toy1 = await addToy(ydoc, layerEl, { id: 'p1', toyType: 'meeple', x: 0, y: 0, color: 'hsl(0, 100%, 50%)' })
    const toy2 = await addToy(ydoc, layerEl, { id: 'p2', toyType: 'meeple', x: 0, y: 0, color: 'hsl(240, 100%, 50%)' })

    const m1 = toy1.querySelector('feColorMatrix').getAttribute('values').trim().split(/\s+/).map(Number)
    const m2 = toy2.querySelector('feColorMatrix').getAttribute('values').trim().split(/\s+/).map(Number)
    expect(m1[0]).toBeGreaterThan(m1[10])   // red: R > B
    expect(m2[10]).toBeGreaterThan(m2[0])   // blue: B > R
  })

  test('placement without a color leaves default matrix values', async () => {
    const ydoc = new Y.Doc()
    const layerEl = document.createElementNS('http://www.w3.org/2000/svg', 'g')
    const toyEl = await addToy(ydoc, layerEl, { id: 't1', toyType: 'meeple', x: 0, y: 0, color: undefined })
    // default from the TOY_SVG fixture: '1 0 0 0 0  1 0 0 0 0  1 0 0 0 0  0 0 0 1 0'
    expect(toyEl.querySelector('feColorMatrix').getAttribute('values')).toContain('1 0 0 0 0')
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// tray_sum: color option + editable name — real tray_sum/dice_d6 assets
// ─────────────────────────────────────────────────────────────────────────────
//
// The generic TOY_SVG fixture above has a feColorMatrix but no
// .name_container/.tspan_name, so it can't exercise the name field — and
// since color eligibility is now data-driven (isColorable, keyed off actual
// feColorMatrix presence) rather than a toyType string check, these tests
// need the real assets to mean anything.
describe('tray_sum: color option + editable name (real assets)', () => {
  beforeEach(() => {
    _resetToyScriptState()
    vi.stubGlobal('fetch', vi.fn(async (url) => {
      if (url === 'toy/tray_sum.svg')     return { ok: true, text: async () => TRAY_SUM_SVG }
      if (url === 'toy/js/tray.js')       return { ok: true, text: async () => TRAY_JS }
      if (url === 'toy/dice_d6.svg')      return { ok: true, text: async () => D6_SVG }
      if (url === 'toy/js/dice_utils.js') return { ok: true, text: async () => DICE_UTILS_JS }
      throw new Error(`unexpected fetch: ${url}`)
    }))
  })

  test('getEditFields includes color for a placed tray_sum — data-driven on its own feColorMatrix, not its toyType', async () => {
    const ydoc = new Y.Doc()
    const layerEl = document.createElementNS('http://www.w3.org/2000/svg', 'g')
    const trayEl = await addToy(ydoc, layerEl, { id: 'tray1', toyType: 'tray_sum', x: 0, y: 0, color: '#5e7ea8' })

    const fields = getEditFields(trayEl)
    expect(fields.types.color).toMatchObject({ type: 'string', format: 'color' })
    expect(fields.values.color).toBe('#5e7ea8')
  })

  test('editEl() writes a new name into a tray_sum\'s own .tspan_name', async () => {
    const ydoc = new Y.Doc()
    const layerEl = document.createElementNS('http://www.w3.org/2000/svg', 'g')
    const trayEl = await addToy(ydoc, layerEl, { id: 'tray1', toyType: 'tray_sum', x: 0, y: 0, color: '#fff' })

    editEl(trayEl, { name: 'loot' })

    expect(getEditFields(trayEl).values.name).toBe('loot')
  })

  test('editEl() hands name, already written, to the toy\'s own applyEdit; a color-only edit does not call it', async () => {
    const ydoc = new Y.Doc()
    const layerEl = document.createElementNS('http://www.w3.org/2000/svg', 'g')
    const trayEl = await addToy(ydoc, layerEl, { id: 'tray1', toyType: 'tray_sum', x: 0, y: 0, color: '#fff' })
    activateLayerToyScripts(ydoc, layerEl)
    await new Promise(r => setTimeout(r, 0))
    const ns = globalThis[getNamespacesForType('tray_sum')[0]]
    const seen = []
    ns.applyEdit = (el, data) => seen.push([getEditFields(el).values.name, data])
    try {
      editEl(trayEl, { color: 'hsl(0, 100%, 50%)' })
      editEl(trayEl, { color: 'hsl(0, 100%, 50%)', name: 'loot' })
    } finally { delete ns.applyEdit }

    expect(seen).toEqual([['loot', { name: 'loot' }]])
  })

  test('editing an outer tray\'s color/name never reaches a tray nested inside it (id-prefix isolation, not just structural nesting)', async () => {
    // A tray-in-tray is the sharper case than die-in-tray above: the inner
    // toy ALSO carries its own .tt_color_filter and .tspan_name, so this
    // proves isColorable/findOwnNameEl are matching on the OUTER tray's own
    // id-prefixed class (${outerToyId}__tt_color_filter etc.) and not just
    // finding "a" tt_color_filter/tspan_name anywhere in the subtree.
    const ydoc = new Y.Doc()
    const layerEl = document.createElementNS('http://www.w3.org/2000/svg', 'g')
    await addToy(ydoc, layerEl, { id: 'outer', toyType: 'tray_sum', x: 0, y: 0, color: '#5e7ea8' })
    await addToy(ydoc, layerEl, { id: 'inner', toyType: 'tray_sum', x: 0, y: 0, color: '#a8905e' })
    editEl(layerEl.querySelector('[data-id="inner"]'), { name: 'inner-loot' })
    reparentEl(layerEl, 'inner', 'outer')

    const innerBefore = getEditFields(layerEl.querySelector('[data-id="inner"]'))
    expect(innerBefore.values.name).toBe('inner-loot')

    editEl(layerEl.querySelector('[data-id="outer"]'), { color: 'hsl(0, 100%, 50%)', name: 'outer-loot' })

    const outerAfter = getEditFields(layerEl.querySelector('[data-id="outer"]'))
    const innerAfter = getEditFields(layerEl.querySelector('[data-id="inner"]'))
    expect(outerAfter.values.name).toBe('outer-loot')       // outer got its own edit
    expect(innerAfter.values.name).toBe('inner-loot')       // inner's own name untouched
    expect(innerAfter.values.color).toBe(innerBefore.values.color) // inner's own color untouched
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// chip: Tools panel value range slider (1-25) → initialize(elem, options)
// ─────────────────────────────────────────────────────────────────────────────
//
// app.js's commitToy passes every tool option through as initializeToy's
// initArgs, as a plain { color, ...options } object (color always present,
// even though chip's own initialize doesn't read it — see app.js's
// commitToy) — untested directly here (see this project's convention of
// exercising layer_toys.js's own lifecycle contract instead of importing app.js).
// This covers chip.svg's side of that contract: options.value on placement
// overwrites the template's default tspan text; the clone path (which
// calls initialize with no initArgs at all — see supply.test.js) must keep
// working, i.e. no initArgs must leave the tspan exactly as placed.
describe('chip: value from the Tools panel range slider (real assets)', () => {
  const AUTHOR = 'tester'
  const TABLE  = 'test-table'

  beforeEach(() => {
    _resetToyScriptState()
    delete globalThis.chip
    vi.stubGlobal('fetch', vi.fn(async (url) => {
      if (url === 'toy/chip.svg') return { ok: true, text: async () => CHIP_SVG }
      throw new Error(`unexpected fetch: ${url}`)
    }))
  })

  test('options.value sets the tspan to that value, overwriting the template default ("5")', async () => {
    const ydoc = new Y.Doc()
    const layerEl = document.createElementNS('http://www.w3.org/2000/svg', 'g')
    const chipEl = await addToy(ydoc, layerEl, { id: 'chip1', toyType: 'chip', x: 0, y: 0, color: '#fff' })
    activateLayerToyScripts(ydoc, layerEl)
    await new Promise(r => setTimeout(r, 0)) // flush fire-and-forget script activation

    initializeToy(ydoc, layerEl, chipEl, 'chip', AUTHOR, TABLE, { color: '#fff', value: 17 })

    expect(chipEl.querySelector('tspan').textContent).toBe('17')
  })

  test('no initArgs (e.g. the clone path) leaves the tspan at its placed value', async () => {
    const ydoc = new Y.Doc()
    const layerEl = document.createElementNS('http://www.w3.org/2000/svg', 'g')
    const chipEl = await addToy(ydoc, layerEl, { id: 'chip1', toyType: 'chip', x: 0, y: 0, color: '#fff' })
    activateLayerToyScripts(ydoc, layerEl)
    await new Promise(r => setTimeout(r, 0))

    initializeToy(ydoc, layerEl, chipEl, 'chip', AUTHOR, TABLE)

    expect(chipEl.querySelector('tspan').textContent).toBe('5') // template default, untouched
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// token_glass: Tools panel value range slider (0-30) → initialize(elem, options)
// ─────────────────────────────────────────────────────────────────────────────
//
// Same contract as chip above: app.js's commitToy forwards the active
// tool's params as an { color, value } initArgs object. token_glass.svg's
// own side of it picks which of its 30 .game-icon faces
// (data-token-style-index 1-30) is visible — or, for 0, hides all of them.
// That 0 case matters: it's the same "nothing showing" state increment()
// already leaves you in after cycling Value+1 past the last face, so 0 has
// to mean the same thing on placement as it does mid-game.
describe('token_glass: value from the Tools panel range slider (real assets)', () => {
  const AUTHOR = 'tester'
  const TABLE  = 'test-table'

  beforeEach(() => {
    _resetToyScriptState()
    delete globalThis.token_glass
    vi.stubGlobal('fetch', vi.fn(async (url) => {
      if (url === 'toy/token_glass.svg') return { ok: true, text: async () => TOKEN_GLASS_SVG }
      throw new Error(`unexpected fetch: ${url}`)
    }))
  })

  async function placedToken(ydoc, layerEl) {
    const tokenEl = await addToy(ydoc, layerEl, { id: 'tok1', toyType: 'token_glass', x: 0, y: 0, color: '#fff' })
    activateLayerToyScripts(ydoc, layerEl)
    await new Promise(r => setTimeout(r, 0)) // flush fire-and-forget script activation
    return tokenEl
  }
  const visibleIndex = tokenEl => {
    const vis = tokenEl.querySelector('.game-icon:not([display="none"])')
    return vis ? Number(vis.getAttribute('data-token-style-index')) : null
  }

  test('options.value of 0 hides every .game-icon — the null case', async () => {
    const ydoc = new Y.Doc()
    const layerEl = document.createElementNS('http://www.w3.org/2000/svg', 'g')
    const tokenEl = await placedToken(ydoc, layerEl)

    initializeToy(ydoc, layerEl, tokenEl, 'token_glass', AUTHOR, TABLE, { color: '#fff', value: 0 })

    expect(visibleIndex(tokenEl)).toBeNull()
  })

  test('options.value of N shows only the .game-icon at data-token-style-index N', async () => {
    const ydoc = new Y.Doc()
    const layerEl = document.createElementNS('http://www.w3.org/2000/svg', 'g')
    const tokenEl = await placedToken(ydoc, layerEl)

    initializeToy(ydoc, layerEl, tokenEl, 'token_glass', AUTHOR, TABLE, { color: '#fff', value: 12 })

    expect(visibleIndex(tokenEl)).toBe(12)
    const hidden = [...tokenEl.querySelectorAll('.game-icon')].filter(el => el.getAttribute('data-token-style-index') !== '12')
    expect(hidden.every(el => el.getAttribute('display') === 'none')).toBe(true)
  })

  test('no initArgs (e.g. the clone path) leaves the template default untouched — no face visible', async () => {
    const ydoc = new Y.Doc()
    const layerEl = document.createElementNS('http://www.w3.org/2000/svg', 'g')
    const tokenEl = await placedToken(ydoc, layerEl)

    initializeToy(ydoc, layerEl, tokenEl, 'token_glass', AUTHOR, TABLE)

    // token_glass.svg's own template ships every .game-icon display:none —
    // increment()'s first click is what reveals face 1. That's the same
    // null case value 0 produces, so leaving it alone on a no-initArgs
    // call (e.g. clone) is already correct.
    expect(visibleIndex(tokenEl)).toBeNull()
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// single_poker_card: Tools panel suit/rank sliders → initialize(elem, options),
// and the Edit panel leaving them fixed (real assets)
// ─────────────────────────────────────────────────────────────────────────────
//
// Like chip/token_glass above, app.js's commitToy forwards every tool
// option as one { color, ...options } object — single_poker_card just
// reads two keys (suit, rank) off it instead of one. This block covers
// single_poker_card's own side of that contract, plus its
// editableFields/applyEdit hooks — layer_toys.js's generic
// getEditFields/editEl/previewEdit delegate any non-color/name field
// to whichever namespace declares them.
describe('single_poker_card: suit/rank from the Tools panel, fixed afterwards (real assets)', () => {
  beforeEach(() => {
    _resetToyScriptState()
    delete globalThis.single_poker_card
    vi.stubGlobal('fetch', vi.fn(async (url) => {
      if (url === 'toy/single_poker_card.svg') return { ok: true, text: async () => SINGLE_POKER_CARD_SVG }
      if (url === 'toy/js/card.js') return { ok: true, text: async () => CARD_JS }
      throw new Error(`unexpected fetch: ${url}`)
    }))
  })

  async function placedCard(ydoc, layerEl, id = 'card1') {
    const cardEl = await addToy(ydoc, layerEl, { id, toyType: 'single_poker_card', x: 0, y: 0, color: '#fff' })
    activateLayerToyScripts(ydoc, layerEl)
    await new Promise(r => setTimeout(r, 0)) // flush fire-and-forget script activation
    return cardEl
  }

  test('an { suit, rank } options bag paints the matching face and records both numbers on the toy', async () => {
    const ydoc = new Y.Doc()
    const layerEl = document.createElementNS('http://www.w3.org/2000/svg', 'g')
    const cardEl = await placedCard(ydoc, layerEl)

    initializeToy(ydoc, layerEl, cardEl, 'single_poker_card', 'tester', 'test-table', { color: '#fff', suit: 3, rank: 11 })

    expect(cardEl.querySelector('.tspan_suit').textContent).toBe('♦')
    expect(cardEl.querySelector('.tspan_rank').textContent).toBe('J')
    expect(cardEl.dataset.suit).toBe('3')
    expect(cardEl.dataset.rank).toBe('11')
  })

  test('a new card with no suit and rank is an error, not a random card', async () => {
    const ydoc = new Y.Doc()
    const layerEl = document.createElementNS('http://www.w3.org/2000/svg', 'g')
    const cardEl = await placedCard(ydoc, layerEl)

    expect(() => initializeToy(ydoc, layerEl, cardEl, 'single_poker_card', 'tester', 'test-table'))
      .toThrow(/needs a suit and a rank/)
    expect(() => initializeToy(ydoc, layerEl, cardEl, 'single_poker_card', 'tester', 'test-table', { suit: 2 }))
      .toThrow(/needs a suit and a rank/)
  })

  test('a fresh card is face up, because the template draws the front last, and initialize does not flip it', async () => {
    const ydoc = new Y.Doc()
    const layerEl = document.createElementNS('http://www.w3.org/2000/svg', 'g')
    const cardEl = await placedCard(ydoc, layerEl)
    const flip = vi.spyOn(globalThis.single_poker_card, 'flip_card_to_back')

    initializeToy(ydoc, layerEl, cardEl, 'single_poker_card', 'tester', 'test-table', { color: '#fff', suit: 1, rank: 1 })

    expect(flip).not.toHaveBeenCalled()
    expect(cardEl.querySelector('.card_front + .card_back')).toBeNull() // front is last, so it is on top
    flip.mockRestore()
  })

  describe('topSide', () => {
    const isFaceUp = (el) => !el.querySelector('.card_front + .card_back')
    const placed = async () => {
      const ydoc = new Y.Doc()
      const layerEl = document.createElementNS('http://www.w3.org/2000/svg', 'g')
      return { ydoc, layerEl, cardEl: await placedCard(ydoc, layerEl) }
    }
    const init = ({ ydoc, layerEl, cardEl }, topSide) =>
      initializeToy(ydoc, layerEl, cardEl, 'single_poker_card', 'tester', 'test-table', { color: '#fff', suit: 1, rank: 1, topSide })

    test('.card_back puts the back on top, so the card is face down', async () => {
      const c = await placed()
      init(c, '.card_back')
      expect(isFaceUp(c.cardEl)).toBe(false)
    })

    test('.card_front puts the front on top, so the card is face up', async () => {
      const c = await placed()
      init(c, '.card_front')
      expect(isFaceUp(c.cardEl)).toBe(true)
    })

    test('without it the template decides, and a face already on top is not moved', async () => {
      const c = await placed()
      init(c, undefined)
      expect(isFaceUp(c.cardEl)).toBe(true)
      const records = []
      const observer = new MutationObserver(m => records.push(...m))
      observer.observe(c.cardEl, { childList: true, subtree: true })
      globalThis.single_poker_card.set_top_side(c.cardEl, '.card_front')
      records.push(...observer.takeRecords())
      observer.disconnect()
      expect(records).toHaveLength(0)
    })

    test('only the faces move: the positions group stays last', async () => {
      const c = await placed()
      init(c, '.card_back')
      const kids = [...c.cardEl.querySelector(':scope > svg > .tt_rotor').children].map(k => k.getAttribute('class') ?? k.tagName)
      expect(kids.at(-1)).toMatch(/tt_positions/)
    })

    test('a selector that matches neither face is an error', async () => {
      const c = await placed()
      expect(() => init(c, '.nope')).toThrow(/matches neither face/)
    })
  })

  test('initialize with no args on a card that already has a face (a clone) keeps it as it is', async () => {
    const ydoc = new Y.Doc()
    const layerEl = document.createElementNS('http://www.w3.org/2000/svg', 'g')
    const cardEl = await placedCard(ydoc, layerEl)
    initializeToy(ydoc, layerEl, cardEl, 'single_poker_card', 'tester', 'test-table', { color: '#fff', suit: 4, rank: 12 })
    globalThis.single_poker_card.flip_card_to_front(cardEl) // face up
    cardEl.setAttribute('data-above', 'stale')

    initializeToy(ydoc, layerEl, cardEl, 'single_poker_card', 'tester', 'test-table')

    expect(cardEl.dataset.suit).toBe('4')
    expect(cardEl.dataset.rank).toBe('12')
    expect(cardEl.querySelector('.tspan_rank').textContent).toBe('Q')
    expect(cardEl.querySelector('.card_front + .card_back')).toBeNull() // still face up
    expect(cardEl.getAttribute('data-above')).toBe('')                    // links are not carried over
  })

  test('getEditFields offers no suit/rank fields: a card\'s identity is fixed after initialization', async () => {
    const ydoc = new Y.Doc()
    const layerEl = document.createElementNS('http://www.w3.org/2000/svg', 'g')
    const cardEl = await placedCard(ydoc, layerEl)
    initializeToy(ydoc, layerEl, cardEl, 'single_poker_card', 'tester', 'test-table', { color: '#fff', suit: 2, rank: 7 })

    const fields = getEditFields(cardEl)

    expect(fields.values).not.toHaveProperty('suit')
    expect(fields.values).not.toHaveProperty('rank')
    expect(fields.types).not.toHaveProperty('suit')
    expect(fields.types).not.toHaveProperty('rank')
  })

  test('editEl({ suit, rank }) does not repaint a placed card', async () => {
    const ydoc = new Y.Doc()
    const layerEl = document.createElementNS('http://www.w3.org/2000/svg', 'g')
    const cardEl = await placedCard(ydoc, layerEl)
    initializeToy(ydoc, layerEl, cardEl, 'single_poker_card', 'tester', 'test-table', { color: '#fff', suit: 1, rank: 1 })

    editEl(cardEl, { suit: 3, rank: 13 })

    expect(cardEl.querySelector('.tspan_rank').textContent).toBe('A')
    expect(cardEl.dataset.rank).toBe('1')
    expect(cardEl.dataset.suit).toBe('1')
  })

  test('previewEdit({ suit, rank }) leaves a ghost clone as it was', async () => {
    const ydoc = new Y.Doc()
    const layerEl = document.createElementNS('http://www.w3.org/2000/svg', 'g')
    const cardEl = await placedCard(ydoc, layerEl)
    initializeToy(ydoc, layerEl, cardEl, 'single_poker_card', 'tester', 'test-table', { color: '#fff', suit: 1, rank: 1 })
    const ghostEl = cardEl.cloneNode(true)

    previewEdit(ghostEl, { suit: 4, rank: 13 })

    expect(ghostEl.querySelector('.tspan_suit').textContent).toBe('♥')
    expect(ghostEl.querySelector('.tspan_rank').textContent).toBe('A')
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// tt_mode_rotate on the real template files. Everything above tests the
// GENERIC mechanism against a synthetic fixture; this closes the loop
// against the two actual files the class was added to.
// ─────────────────────────────────────────────────────────────────────────────

describe('chip and single_poker_card carry tt_mode_rotate on their real template files', () => {
  beforeEach(() => {
    _resetToyScriptState()
    vi.stubGlobal('fetch', vi.fn(async (url) => {
      if (url === 'toy/chip.svg')               return { ok: true, text: async () => CHIP_SVG }
      if (url === 'toy/single_poker_card.svg')   return { ok: true, text: async () => SINGLE_POKER_CARD_SVG }
      throw new Error(`unexpected fetch: ${url}`)
    }))
  })

  test('chip.svg’s own root <svg> declares tt_mode_rotate', () => {
    const svgEl = importRoot(CHIP_SVG, 'P__')
    expect(svgEl.classList.contains('tt_mode_rotate')).toBe(true)
    // Still a chip, still stackable — the addition, not a replacement.
    expect(svgEl.classList.contains('chip')).toBe(true)
    expect(svgEl.classList.contains('stackable')).toBe(true)
  })

  test('single_poker_card.svg’s own root <svg> declares tt_mode_rotate', () => {
    const svgEl = importRoot(SINGLE_POKER_CARD_SVG, 'P__')
    expect(svgEl.classList.contains('tt_mode_rotate')).toBe(true)
    expect(svgEl.classList.contains('card')).toBe(true)
  })

  test('a placed chip offers sel-rotate', async () => {
    const ydoc = new Y.Doc()
    const layerEl = document.createElementNS('http://www.w3.org/2000/svg', 'g')
    const chipEl = await addToy(ydoc, layerEl, { id: 'chip1', toyType: 'chip', x: 0, y: 0, color: '#fff' })
    expect(selectModes(chipEl)).toContain('sel-rotate')
  })

  test('a placed single_poker_card offers sel-rotate', async () => {
    const ydoc = new Y.Doc()
    const layerEl = document.createElementNS('http://www.w3.org/2000/svg', 'g')
    const cardEl = await addToy(ydoc, layerEl, { id: 'card1', toyType: 'single_poker_card', x: 0, y: 0, color: '#fff' })
    expect(selectModes(cardEl)).toContain('sel-rotate')
  })

  test('neither template declares tt_mode_resize — rotation does not imply resizability', async () => {
    const ydoc = new Y.Doc()
    const layerEl = document.createElementNS('http://www.w3.org/2000/svg', 'g')
    const chipEl = await addToy(ydoc, layerEl, { id: 'chip1', toyType: 'chip', x: 0, y: 0, color: '#fff' })
    const cardEl = await addToy(ydoc, layerEl, { id: 'card1', toyType: 'single_poker_card', x: 100, y: 0, color: '#fff' })
    expect(selectModes(chipEl)).not.toContain('sel-resize')
    expect(selectModes(cardEl)).not.toContain('sel-resize')
  })
})

