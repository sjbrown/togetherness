// @vitest-environment jsdom
/**
 * on_resized(elem, { width, height }) runs after a toy resize lands, inside
 * the resize's own op: one operation, one undo step.
 */
import * as Y from 'yjs'
import { describe, test, expect, beforeEach } from 'vitest'
import {
  TOYS_LAYER, makeLayerAPI, findEl, addToyEl, activateLayerToyScripts, undoToyGesture,
  _clearSvgTextCache, _resetToyScriptState,
} from '../../src/layer_toys.js'
import { getOps } from '../../src/op_dag.js'

const SVG_NS = 'http://www.w3.org/2000/svg'
const TABLE  = 'test-table'
const AUTHOR = 'tester'

const FIXTURE_SVG = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="100" height="60" viewBox="0 0 100 60"
     id="rs_fixture" class="rs_fixture tt-mode-resize" data-tt-resize-max="200 200">
  <script type="text/javascript" data-namespace="rs_fixture"><![CDATA[
var rs_fixture = {
  on_resized: function(elem, size) {
    elem.querySelector('.size_label').textContent = size.width + 'x' + size.height
  },
}
  ]]></script>
  <text class="size_label">100x60</text>
</svg>`

const PLAIN_SVG = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="100" height="60" id="rs_plain" class="rs_plain tt-mode-resize">
  <text class="size_label">100x60</text>
</svg>`

// Unregistered toy types: their scripts are read back from the doc.
async function setup(toyType = 'rs_fixture') {
  const ydoc = new Y.Doc()
  const layerEl = document.createElementNS(SVG_NS, 'g')
  layerEl.id = 'toys-layer'
  addToyEl(ydoc, layerEl, { id: 't1', toyType, x: 100, y: 100, color: '#fff' },
           toyType === 'rs_fixture' ? FIXTURE_SVG : PLAIN_SVG)
  activateLayerToyScripts(ydoc, layerEl)
  await new Promise(r => setTimeout(r, 0)) // flush script activation
  const api = makeLayerAPI(ydoc, () => layerEl, { id: AUTHOR }, TABLE)
  const label = () => findEl(layerEl, 't1').querySelector('.size_label').textContent
  return { ydoc, layerEl, api, label }
}

beforeEach(() => {
  _clearSvgTextCache()
  _resetToyScriptState()
  delete globalThis.rs_fixture
})

describe('on_resized', () => {
  test('runs with the size the resize landed at, after the toy’s limits', async () => {
    const { api, label } = await setup()
    api.applyResize(api.find('t1'), 0, 0, 900, 80)
    expect(label()).toBe('200x80')
  })

  test('the resize and the handler’s redraw are one operation', async () => {
    const { ydoc, api } = await setup()
    const before = getOps(ydoc, TOYS_LAYER).size
    api.applyResize(api.find('t1'), 0, 0, 150, 90)
    expect(getOps(ydoc, TOYS_LAYER).size - before).toBe(1)
  })

  test('one undo reverses both the size and the redraw', async () => {
    const { ydoc, layerEl, api, label } = await setup()
    api.applyResize(api.find('t1'), 0, 0, 150, 90)
    expect(label()).toBe('150x90')
    undoToyGesture(ydoc, layerEl, TABLE, AUTHOR)
    expect(findEl(layerEl, 't1').querySelector('svg').getAttribute('width')).toBe('100')
    expect(label()).toBe('100x60')
  })

  test('a toy without on_resized resizes as before', async () => {
    const { api, layerEl, label } = await setup('rs_plain')
    api.applyResize(api.find('t1'), 0, 0, 150, 90)
    expect(findEl(layerEl, 't1').querySelector('svg').getAttribute('width')).toBe('150')
    expect(label()).toBe('100x60')
  })
})
