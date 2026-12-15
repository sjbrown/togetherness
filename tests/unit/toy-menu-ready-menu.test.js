// @vitest-environment jsdom
import * as Y from 'yjs'
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest'
import { _clearSvgTextCache, _resetToyScriptState, activateToyScripts,
         getMenuActions, getRadialItems, getDoubleClickAction } from '../../src/layer_toys.js'
import { addToy } from '../helpers/toys.js'

const SVG_NS = 'http://www.w3.org/2000/svg'

const TOY_SVG = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="80" height="100" id="widget_root">
  <script type="text/javascript" data-namespace="widgetNs" id="script_widget"><![CDATA[
    var widgetNs = {
      menu: {
        'Everywhere': { applicable: () => true, handler: function () {}, radial: true },
        'RadialOnly': { applicable: () => true, handler: function () {}, radial: true, readyMenu: false },
        'Quiet':      { applicable: () => true, handler: function () {}, readyMenu: false,
                        otherEvents: ['dblclick'] },
      },
    }
  ]]></script>
</svg>`

beforeEach(() => {
  _clearSvgTextCache()
  _resetToyScriptState()
  delete globalThis.widgetNs
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, text: async () => TOY_SVG })))
})
afterEach(() => { vi.unstubAllGlobals() })

async function setup() {
  const ydoc = new Y.Doc()
  const layerEl = document.createElementNS(SVG_NS, 'g')
  layerEl.id = 'toys-layer'
  await addToy(ydoc, layerEl, { id: 't1', toyType: 'dice_d6', x: 0, y: 0 })
  await activateToyScripts(ydoc, 'dice_d6')
  return layerEl.querySelector('[data-id="t1"]')
}

describe('readyMenu: false', () => {
  test('forReadyMenu omits entries that declare it', async () => {
    const toyEl = await setup()
    expect(getMenuActions(toyEl, { forReadyMenu: true }).map(a => a.key)).toEqual(['Everywhere'])
  })

  test('without forReadyMenu every applicable entry is listed', async () => {
    const toyEl = await setup()
    expect(getMenuActions(toyEl).map(a => a.key)).toEqual(['Everywhere', 'RadialOnly', 'Quiet'])
  })

  test('the radial menu still lists them', async () => {
    const toyEl = await setup()
    expect(getRadialItems(toyEl).map(i => i.key)).toEqual(['Everywhere', 'RadialOnly', 'Quiet'])
  })

  test('double-click still finds an entry kept off the readyMenu', async () => {
    const toyEl = await setup()
    expect(getDoubleClickAction(toyEl).key).toBe('Quiet')
  })
})
