// @vitest-environment jsdom
import * as Y from 'yjs'
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest'
import { _clearSvgTextCache, _resetToyScriptState, activateToyScripts,
         getMenuActions, getRadialItems } from '../../src/layer_toys.js'
import { RADIAL_MENU_CLASS } from '../../src/ui_radial.js'
import { addToy } from '../helpers/toys.js'

const SVG_NS = 'http://www.w3.org/2000/svg'

const TOY_SVG = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="80" height="100" id="widget_root">
  <script type="text/javascript" data-namespace="widgetNs" id="script_widget"><![CDATA[
    var widgetNs = {
      menu: {
        'Everywhere': { applicable: () => true, handler: function () {}, radial: true },
        'NotPill':    { applicable: () => true, handler: function () {}, radial: true,
                        uiSelector: ':not(.pill-menu)' },
        'RadialOnly': { applicable: () => true, handler: function () {}, radial: true,
                        uiSelector: '.radial-menu' },
        'Broken':     { applicable: () => true, handler: function () {}, uiSelector: '::nope(' },
      },
    }
  ]]></script>
</svg>`

const menuEl = (tag, cls) => {
  const el = document.createElementNS(SVG_NS, tag)
  el.setAttribute('class', cls)
  return el
}

beforeEach(() => {
  _clearSvgTextCache()
  _resetToyScriptState()
  delete globalThis.widgetNs
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, text: async () => TOY_SVG })))
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

async function setup() {
  const ydoc = new Y.Doc()
  const layerEl = document.createElementNS(SVG_NS, 'g')
  layerEl.id = 'toys-layer'
  await addToy(ydoc, layerEl, { id: 't1', toyType: 'dice_d6', x: 0, y: 0 })
  await activateToyScripts(ydoc, 'dice_d6')
  return layerEl.querySelector('[data-id="t1"]')
}

describe('uiSelector', () => {
  test('pill: entries not matching the pill are omitted', async () => {
    const toyEl = await setup()
    const pill = menuEl('div', 'pill-menu')
    expect(getMenuActions(toyEl, { uiMenu: pill }).map(a => a.key))
      .toEqual(['Everywhere', 'Broken'])
  })

  test('radial menu: matching entries are kept', async () => {
    const toyEl = await setup()
    const radial = menuEl('g', RADIAL_MENU_CLASS)
    expect(getRadialItems(toyEl, { uiMenu: radial }).map(i => i.key))
      .toEqual(['Everywhere', 'NotPill', 'RadialOnly', 'Broken'])
  })

  test('no uiMenu: nothing is restricted', async () => {
    const toyEl = await setup()
    expect(getMenuActions(toyEl).map(a => a.key))
      .toEqual(['Everywhere', 'NotPill', 'RadialOnly', 'Broken'])
  })

  test('a bad selector is reported and hides nothing', async () => {
    const toyEl = await setup()
    const keys = getMenuActions(toyEl, { uiMenu: menuEl('div', 'pill-menu') }).map(a => a.key)
    expect(keys).toContain('Broken')
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('bad uiSelector'))
  })
})
