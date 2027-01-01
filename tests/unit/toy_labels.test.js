// @vitest-environment jsdom
import * as Y from 'yjs'
import { describe, test, expect } from 'vitest'
import { affectsLabels, layoutLabels } from '../../src/toy_labels.js'
import { TOYS_LAYER, addToyEl, applyResize, applyRotate, runGesture, undoToyGesture } from '../../src/layer_toys.js'
import { ensureLayerId } from '../../src/op_layers.js'
import { getOps } from '../../src/op_dag.js'

const SVG_NS = 'http://www.w3.org/2000/svg'

const label = (classes, { plate = '<path class="tt_label_plate"/>', text = '<tspan class="tt_name" font-size="12">Loot</tspan>' } = {}) =>
  `<g class="tt_label ${classes}">${plate}<text text-anchor="middle">${text}</text></g>`

function toy(body, { viewBox = '0 0 200 100', deg } = {}) {
  const g = document.createElementNS(SVG_NS, 'g')
  g.setAttribute('class', 'toy')
  if (deg) g.setAttribute('data-rotate', String(deg))
  g.innerHTML = `<svg viewBox="${viewBox}" width="200" height="100">${body}</svg>`
  return g
}

// The corners of a label's plate.
function plateBox(toyEl, sel = '.tt_label_plate') {
  const nums = toyEl.querySelector(sel).getAttribute('d').match(/-?[\d.]+/g).map(Number)
  const xs = nums.filter((_, i) => i % 2 === 0), ys = nums.filter((_, i) => i % 2)
  return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) }
}

const laidOut = (body, opts) => { const el = toy(body, opts); layoutLabels(el); return el }

describe('where a label goes', () => {
  test('each pair of classes puts it 4 units inside that side of the box', () => {
    const at = (v, h) => plateBox(laidOut(label(`tt_label_v_${v} tt_label_h_${h}`)))
    expect(at('top', 'left')).toMatchObject({ left: 4, top: 4 })
    expect(at('bottom', 'right')).toMatchObject({ right: 196, bottom: 96 })
    const mid = at('mid', 'mid')
    expect((mid.left + mid.right) / 2).toBeCloseTo(100, 1)
    expect((mid.top + mid.bottom) / 2).toBeCloseTo(50, 1)
  })

  test('the box is the viewBox, wherever it starts', () => {
    expect(plateBox(laidOut(label('tt_label_v_top tt_label_h_left'), { viewBox: '-10 -25 110 175' })))
      .toMatchObject({ left: -6, top: -21 })
  })

  test('without both position classes, its coordinates are its own', () => {
    for (const classes of ['', 'tt_label_v_top', 'tt_label_h_left']) {
      const el = toy(label(classes))
      const before = el.innerHTML
      layoutLabels(el)
      expect(el.innerHTML).toBe(before)
    }
  })

  test('a nested toy\u2019s label is left to that toy', () => {
    const el = laidOut(`<g class="tt_contents"><g class="toy"><svg viewBox="0 0 50 50">${label('tt_label_v_top tt_label_h_mid')}</svg></g></g>`)
    expect(el.querySelector('.tt_label_plate').hasAttribute('d')).toBe(false)
  })
})

describe('fitting', () => {
  test('a <rect> plate gets x, y, width and height', () => {
    const el = laidOut(label('tt_label_v_top tt_label_h_left', { plate: '<rect class="tt_label_plate" rx="3"/>' }))
    const rect = el.querySelector('rect')
    expect([rect.getAttribute('x'), rect.getAttribute('y'), rect.getAttribute('rx')]).toEqual(['4', '4', '3'])
    expect(Number(rect.getAttribute('width'))).toBeGreaterThan(Number(rect.getAttribute('height')))
  })

  test('a long name is narrowed, by a quarter at most, and its text stays whole', () => {
    const name = 'The Forgotten Treasures of the Goblin King, Volume Two'
    const el = laidOut(label('tt_label_v_top tt_label_h_mid', { text: `<tspan class="tt_name" font-size="12">${name}</tspan>` }))
    const text = el.querySelector('text')
    expect(Number(text.getAttribute('textLength'))).toBeCloseTo(name.length * 0.55 * 12 * 0.75, 0)
    expect(text.textContent).toBe(name)
    el.querySelector('.tt_name').textContent = 'Loot'
    layoutLabels(el)
    expect(text.hasAttribute('textLength')).toBe(false)
  })

  test('the separator shows only between a name and a value, and an empty label has no plate', () => {
    const el = toy(label('tt_label_v_top tt_label_h_mid', {
      text: '<tspan class="tt_name">Loot</tspan><tspan class="tt_label_sep"> \u2022 </tspan><tspan class="tt_value">3</tspan>',
    }))
    const hidden = (sel) => el.querySelector(sel).getAttribute('display') === 'none'
    layoutLabels(el)
    expect([hidden('.tt_label_sep'), hidden('.tt_label_plate')]).toEqual([false, false])
    el.querySelector('.tt_name').textContent = ''
    layoutLabels(el)
    expect([hidden('.tt_label_sep'), hidden('.tt_label_plate')]).toEqual([true, false])
    el.querySelector('.tt_value').setAttribute('display', 'none')
    layoutLabels(el)
    expect([hidden('.tt_label_sep'), hidden('.tt_label_plate')]).toEqual([true, true])
  })

  test('laying out twice changes nothing the second time', () => {
    const el = laidOut(label('tt_label_v_bottom tt_label_h_mid'))
    const once = el.innerHTML
    layoutLabels(el)
    expect(el.innerHTML).toBe(once)
  })
})

describe('rotation', () => {
  const classes = 'tt_label_v_bottom tt_label_h_mid'

  test('outside the rotor, it moves to the edge now at the bottom', () => {
    const el = laidOut(`<g class="tt_rotor"></g>${label(classes)}`, { deg: 90 })
    // On its side, the 200 x 100 box reaches 100 below its centre.
    expect(plateBox(el).bottom).toBeCloseTo(50 + 100 - 4, 1)
    expect(el.querySelector('text').hasAttribute('transform')).toBe(false)
  })

  test('inside the rotor, it keeps its place and only its text flips', () => {
    const inside = (deg) => laidOut(`<g class="tt_rotor">${label(classes)}</g>`, { deg })
    const upright = inside(0), over = inside(180)
    expect(plateBox(over)).toEqual(plateBox(upright))
    expect(upright.querySelector('text').hasAttribute('transform')).toBe(false)
    expect(over.querySelector('text').getAttribute('transform')).toMatch(/^rotate\(180 /)
    expect(over.querySelector('.tt_label').hasAttribute('transform')).toBe(false)
  })
})

describe('in a gesture', () => {
  const SVG = `<svg xmlns="${SVG_NS}" viewBox="0 0 200 100" width="200" height="100">
    <rect class="tt_wh_follow_resize" width="200" height="100"/><g class="tt_rotor"></g>
    ${label('tt_label_v_bottom tt_label_h_mid')}</svg>`

  function table() {
    const ydoc = new Y.Doc()
    const layerEl = document.createElementNS(SVG_NS, 'g')
    layerEl.id = 'toys-layer'
    ensureLayerId(layerEl, TOYS_LAYER)
    const el = addToyEl(ydoc, layerEl, { id: 't1', toyType: 'x', x: 100, y: 50 }, SVG)
    const run = (fn) => runGesture(ydoc, layerEl, fn, { gesture: 'test', authorId: 'a', tableId: 'T' })
    return { ydoc, layerEl, el, run }
  }

  test('a toy is placed with its labels laid out', () => {
    expect(plateBox(table().el).bottom).toBe(96)
  })

  test.each([
    ['a resize',   (el) => applyResize(el, 0, 0, 300, 160), (box) => expect(box.bottom).toBe(156)],
    ['a rotation', (el) => applyRotate(el, 90),             (box) => expect(box.bottom).toBeCloseTo(146, 1)],
    ['a new name', (el) => { el.querySelector('.tt_name').textContent = 'Treasure' }, (box) => expect(box.right - box.left).toBeGreaterThan(60)],
  ])('%s refits them in the same operation, and undo puts them back', (_name, act, check) => {
    const { ydoc, layerEl, el, run } = table()
    const before = plateBox(el)
    run(() => act(el))
    check(plateBox(el))
    expect(getOps(ydoc, TOYS_LAYER).size).toBe(1)
    undoToyGesture(ydoc, layerEl, 'T', 'a')
    expect(plateBox(layerEl.querySelector('[data-id="t1"]'))).toEqual(before)
  })

  test('a move does not touch them', () => {
    const { el } = table()
    const svg = el.querySelector('svg')
    expect(affectsLabels({ type: 'attributes', target: svg, attributeName: 'x' })).toBe(false)
    expect(affectsLabels({ type: 'attributes', target: svg, attributeName: 'viewBox' })).toBe(true)
  })
})
