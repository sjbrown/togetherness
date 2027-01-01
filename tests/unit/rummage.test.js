// @vitest-environment jsdom
/**
 * tests/unit/rummage.test.js
 *
 * rummage.js: cloning a container into the rummage layer, dragging its
 * contents' ghosts, and reading the result back onto the real container.
 * Screen geometry comes from tests/helpers/svg-ctm-polyfill.js.
 */
import { describe, test, expect, beforeEach, vi } from 'vitest'
import * as Rummage from '../../src/rummage.js'

const NS = 'http://www.w3.org/2000/svg'

function toy(id, x, y, { cls = 'toy', w = 20, h = 20 } = {}) {
  const g = document.createElementNS(NS, 'g')
  g.setAttribute('class', cls)
  g.setAttribute('data-id', id)
  g.setAttribute('data-module', 'toys')
  const svg = document.createElementNS(NS, 'svg')
  for (const [k, v] of Object.entries({ x, y, width: w, height: h })) svg.setAttribute(k, String(v))
  g.appendChild(svg)
  return g
}

let layer, host, tray
beforeEach(() => {
  document.body.innerHTML = `
    <svg id="canvas" width="800" height="600">
      <g id="toys-layer"></g>
      <g id="rummage-layer"></g>
    </svg>`
  layer = document.getElementById('toys-layer')
  host = document.getElementById('rummage-layer')
  tray = toy('tray-1', 100, 50, { cls: 'toy', w: 220, h: 130 })
  const svg = tray.querySelector('svg')
  svg.setAttribute('viewBox', '0 0 220 130')
  svg.innerHTML = `<script>var x = 1</script><rect class="tt_hit_plate" width="220" height="130"/>
    <g class="tt_contents" clip-path="url(#contents_clip)"></g>`
  const contents = svg.querySelector('.tt_contents')
  contents.append(toy('a', 10, 10), toy('b', 40, 10), toy('c', 70, 10))
  layer.appendChild(tray)
})

const realContents = () => tray.querySelector(':scope > svg > .tt_contents')
const realIds = () => [...realContents().children].map(el => el.getAttribute('data-id'))
const realXY = (id) => {
  const svg = layer.querySelector(`[data-id="${id}"] > svg`)
  return [svg.getAttribute('x'), svg.getAttribute('y')]
}

describe('begin', () => {
  test('clones the container into the host, stripped of ids and scripts and unclipped', () => {
    const state = Rummage.begin(tray, host)
    const clone = host.firstElementChild
    expect(state.clone).toBe(clone)
    expect(clone.getAttribute('data-rummage-container')).toBe('tray-1')
    expect(clone.querySelectorAll('[data-id], [data-module]')).toHaveLength(0)
    expect(clone.hasAttribute('data-id')).toBe(false)
    expect(clone.querySelectorAll('script')).toHaveLength(0)
    expect(clone.querySelector(':scope > svg').getAttribute('overflow')).toBe('visible')
    expect(state.contents.hasAttribute('clip-path')).toBe(false)
    expect([...state.contents.children].map(g => g.getAttribute('data-rummage-toy'))).toEqual(['a', 'b', 'c'])
  })

  test('leaves the real container untouched', () => {
    const before = tray.outerHTML
    Rummage.begin(tray, host)
    expect(tray.outerHTML).toBe(before)
  })

  test('is null for a toy with no contents', () => {
    expect(Rummage.begin(toy('chip', 0, 0), host)).toBeNull()
  })

  test('end removes the clone', () => {
    const state = Rummage.begin(tray, host)
    Rummage.end(state)
    expect(host.children).toHaveLength(0)
  })
})

describe('dragging a ghost', () => {
  test('moves it by the pointer movement in contents space, and raises it on the first move', () => {
    const state = Rummage.begin(tray, host)
    expect(Rummage.press(state, 'a', 300, 300)).toBe(true)
    Rummage.drag(state, 325, 290)
    const ghost = Rummage.ghostFor(state, 'a')
    const svg = ghost.querySelector('svg')
    expect([svg.getAttribute('x'), svg.getAttribute('y')]).toEqual(['35', '0'])
    expect(state.contents.lastElementChild).toBe(ghost)
  })

  test('a press alone neither moves nor raises it', () => {
    const state = Rummage.begin(tray, host)
    Rummage.press(state, 'a', 300, 300)
    Rummage.release(state)
    expect(Rummage.plan(state).inside.map(e => e.id)).toEqual(['a', 'b', 'c'])
  })

  test('a cancelled drag puts it back where the press found it', () => {
    const state = Rummage.begin(tray, host)
    Rummage.press(state, 'b', 0, 0)
    Rummage.drag(state, 50, 50)
    Rummage.release(state, { cancel: true })
    const svg = Rummage.ghostFor(state, 'b').querySelector('svg')
    expect([svg.getAttribute('x'), svg.getAttribute('y')]).toEqual(['40', '10'])
    expect(Rummage.plan(state).inside.map(e => e.id)).toEqual(['a', 'b', 'c'])
  })

  test('a release outside marks it ejected; dragging it back in un-marks it', () => {
    const state = Rummage.begin(tray, host)
    Rummage.press(state, 'a', 0, 0)
    Rummage.drag(state, 400, 0)
    Rummage.release(state, { outside: true })
    expect(Rummage.plan(state).ejected).toEqual([{ id: 'a', x: 410, y: 10 }])
    Rummage.press(state, 'a', 400, 0)
    Rummage.drag(state, 0, 0)
    Rummage.release(state, { outside: false })
    expect(Rummage.plan(state).ejected).toEqual([])
  })
})

describe('applyPlan', () => {
  test('an untouched rummage writes nothing', () => {
    const state = Rummage.begin(tray, host)
    const observer = new MutationObserver(() => {})
    observer.observe(layer, { subtree: true, attributes: true, childList: true })
    const reparent = vi.fn()
    Rummage.applyPlan(tray, Rummage.plan(state), reparent)
    expect(observer.takeRecords()).toHaveLength(0)
    expect(reparent).not.toHaveBeenCalled()
  })

  test('writes moved positions and the new stacking order', () => {
    const state = Rummage.begin(tray, host)
    Rummage.press(state, 'a', 0, 0)
    Rummage.drag(state, 5, 7)
    Rummage.release(state)
    Rummage.applyPlan(tray, Rummage.plan(state), vi.fn())
    expect(realIds()).toEqual(['b', 'c', 'a'])
    expect(realXY('a')).toEqual(['15', '17'])
    expect(realXY('b')).toEqual(['40', '10'])
  })

  test('ejected toys get their contents-space position, then are reparented in order', () => {
    const state = Rummage.begin(tray, host)
    for (const [id, dx] of [['c', 300], ['a', 500]]) {
      Rummage.press(state, id, 0, 0)
      Rummage.drag(state, dx, 0)
      Rummage.release(state, { outside: true })
    }
    const reparent = vi.fn()
    Rummage.applyPlan(tray, Rummage.plan(state), reparent)
    expect(reparent.mock.calls.map(c => c[0])).toEqual(['c', 'a'])
    expect(realXY('c')).toEqual(['370', '10'])
    expect(realXY('a')).toEqual(['510', '10'])
    expect(realIds()).toEqual(['a', 'b', 'c'])   // reparent itself is the caller's
  })
})
