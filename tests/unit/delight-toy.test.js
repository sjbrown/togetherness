// @vitest-environment jsdom
/**
 * tests/unit/delight-toy.test.js
 *
 * delight_toy.js: stages for a toy's own animations, driven by the
 * toy:action:* signals, and what it promises: the toy itself is never
 * touched, and every way a stage ends leaves nothing behind.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

const anims = vi.hoisted(() => ({ current: {} }))
vi.mock('../../src/layer_toys.js', () => ({
  getAnimations: () => anims.current,
  resolveRotation: () => null,
}))

import { init, pullOf, stages, NO_PULL_DIRECTION, MAX_DOWN_MS, RELEASE_SLACK_MS, PRESS_CLASS } from '../../src/delight_toy.js'
import { stopAll } from '../../src/frames.js'

const SVGNS = 'http://www.w3.org/2000/svg'
let svg, layer, toys, bus, App, pull

const emit = (type, detail) => bus.dispatchEvent(new CustomEvent(type, { detail }))
const toyEl = () => toys.querySelector('[data-id="t1"]')
const hideRules = () => document.getElementById('toy-animation-hide-rules').textContent
const stageEls = () => layer.querySelectorAll('.toy-stage')
const press = (key = 'Roll') => emit('toy:action:press', { pressId: 1, id: 't1', namespace: 'd6', key, pull: () => pull })
const action = (info = {}, mutate = () => { toyEl().querySelector('tspan').textContent = '4' }) => {
  emit('toy:action:before', { ids: ['t1'], namespace: 'd6', key: 'Roll' })
  mutate()
  emit('toy:action:done', { ids: ['t1'], namespace: 'd6', key: 'Roll', how: 'menu', direction: NO_PULL_DIRECTION, intensity: 0, ...info })
}
const frames = (n = 1) => { for (let i = 0; i < n; i++) vi.advanceTimersByTime(16) }
const anim = (phases) => ({ fn: phases, ctx: '*', ns: 'd6' })

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'setTimeout', 'clearTimeout', 'performance'] })
  document.head.innerHTML = ''
  document.body.innerHTML = `<svg id="canvas" xmlns="${SVGNS}"><g id="toys-layer">
    <g class="toy" data-id="t1" data-toy-type="dice_d6" data-num-faces="6"><svg x="0" y="0" width="80" height="100" viewBox="0 0 80 100"><rect width="80" height="100"/><text><tspan>6</tspan></text></svg></g>
  </g><g id="delight-layer"><g class="bowstring-chrome"/></g></svg>`
  svg = document.getElementById('canvas')
  layer = document.getElementById('delight-layer')
  toys = document.getElementById('toys-layer')
  bus = new EventTarget()
  pull = { direction: NO_PULL_DIRECTION, intensity: 0, t: 0, pick: null }
  App = {
    on: (type, fn) => { const h = (e) => fn(e.detail); bus.addEventListener(type, h); return () => bus.removeEventListener(type, h) },
    getViewScale: () => 1,
    reprojectToys: vi.fn(),
  }
  anims.current = {}
  init(App, svg)
})
afterEach(() => { stopAll(); vi.useRealTimers(); vi.restoreAllMocks() })

describe('pullOf', () => {
  it('reads a pull under half a screen px as no pull: 45° and 0', () => {
    expect(pullOf(0, 0)).toEqual({ direction: 45, intensity: 0 })
    expect(pullOf(0.3, 0.3)).toEqual({ direction: 45, intensity: 0 })
  })
  it('measures degrees from +x, clockwise on screen, in -180..180', () => {
    expect(pullOf(10, 0).direction).toBeCloseTo(0)
    expect(pullOf(0, 10).direction).toBeCloseTo(90)
    expect(pullOf(-10, 0).direction).toBeCloseTo(180)
    expect(pullOf(0, -10).direction).toBeCloseTo(-90)
    expect(pullOf(30, 40).intensity).toBeCloseTo(50)
  })
})

describe('a press', () => {
  it('calls init once with 45°, 0, then hold every frame with the live pull', () => {
    const init = vi.fn(), hold = vi.fn()
    anims.current = { init: anim(init), hold: anim(hold) }
    press()
    expect(init).toHaveBeenCalledTimes(1)
    expect(init.mock.calls[0].slice(1)).toEqual([45, 0, { key: 'Roll' }])
    pull = { direction: 120, intensity: 80, t: 0.4, pick: null }
    frames(3)
    expect(hold).toHaveBeenCalledTimes(3)
    expect(hold.mock.calls[2].slice(1, 3)).toEqual([120, 80])
    expect(hold.mock.calls[2][3]).toMatchObject({ key: 'Roll', t: 0.4, pick: null })
  })

  it("feeds init's painter the live pull, so an early pull shapes the opening", () => {
    const painter = vi.fn(() => true)
    anims.current = { init: anim(() => painter) }
    press()
    pull = { direction: -30, intensity: 150, t: 0.75 }
    frames(1)
    expect(painter.mock.calls[0].slice(1)).toEqual([-30, 150])
  })

  it('stages under the bowstring, hides the toy by a page rule, and marks the canvas', () => {
    anims.current = { init: anim((stage) => stage.hideToy()) }
    press()
    expect(layer.firstElementChild.classList.contains('toy-stage')).toBe(true)
    expect(hideRules()).toContain('#toys-layer [data-id="t1"]')
    expect(svg.classList.contains(PRESS_CLASS)).toBe(true)
    expect(toyEl().getAttribute('style')).toBeNull()
  })

  it('gives the stage a copy with no ids, and the toy\'s data-* as stage.data', () => {
    let stage
    anims.current = { init: anim((s) => { stage = s }) }
    press()
    expect(stage.copy.querySelector('tspan').textContent).toBe('6')
    expect(stage.copy.querySelector('[id]')).toBeNull()
    expect(stage.data.numFaces).toBe('6')
    expect(Object.isFrozen(stage.data)).toBe(true)
    expect(stage.px(20)).toBeCloseTo(20)
  })

  it('makes no stage for a toy with neither init nor hold', () => {
    anims.current = { down: anim(() => {}) }
    press()
    expect(stageEls()).toHaveLength(0)
  })

  it('stops hold at release, and ends if no down follows in RELEASE_SLACK_MS', () => {
    const hold = vi.fn()
    anims.current = { init: anim((s) => s.hideToy()), hold: anim(hold) }
    press()
    frames(2)
    emit('toy:action:release', { pressId: 1, direction: 90, intensity: 50 })
    const calls = hold.mock.calls.length
    frames(3)
    expect(hold.mock.calls.length).toBe(calls)
    vi.advanceTimersByTime(RELEASE_SLACK_MS + 50)
    expect(stageEls()).toHaveLength(0)
    expect(hideRules()).toBe('')
    expect(svg.classList.contains(PRESS_CLASS)).toBe(false)
  })
})

describe('an action', () => {
  it("runs down on the 'before' copy with the pull, and show('after') swaps in the result", () => {
    let stage
    const down = vi.fn((s) => { stage = s; s.hideToy(); return (ms) => ms < 100 })
    anims.current = { down: anim(down) }
    action({ how: 'charged', charged: true, direction: 200, intensity: 90, t: 0.45 })
    expect(down.mock.calls[0].slice(1, 3)).toEqual([200, 90])
    expect(down.mock.calls[0][3]).toMatchObject({ key: 'Roll', how: 'charged', charged: true, t: 0.45, params: {} })
    expect(stage.copy.querySelector('tspan').textContent).toBe('6')
    stage.show('after')
    expect(stage.copy.querySelector('tspan').textContent).toBe('4')
  })

  it('picks up the press stage, keeping its state', () => {
    let pressed, landed
    anims.current = { init: anim((s) => { pressed = s; s.state.lean = 3 }), down: anim((s) => { landed = s }) }
    press()
    emit('toy:action:release', { pressId: 1, direction: 45, intensity: 0 })
    action()
    expect(landed).toBe(pressed)
    expect(landed.state.lean).toBe(3)
  })

  it('ends when its painter says so, leaving nothing behind', () => {
    anims.current = { down: anim((s) => { s.hideToy(); return (ms) => ms < 100 }) }
    action()
    frames(3)
    expect(stageEls()).toHaveLength(1)
    frames(10)
    expect(stageEls()).toHaveLength(0)
    expect(hideRules()).toBe('')
  })

  it('ends on the next frame when down returns no painter', () => {
    anims.current = { down: anim((s) => s.hideToy()) }
    action()
    frames(1)
    expect(stages()).toEqual([])
  })

  it('is cut off at MAX_DOWN_MS', () => {
    anims.current = { down: anim((s) => { s.hideToy(); return () => true }) }
    action()
    vi.advanceTimersByTime(MAX_DOWN_MS - 100)
    expect(stageEls()).toHaveLength(1)
    vi.advanceTimersByTime(200)
    expect(stageEls()).toHaveLength(0)
  })

  it('makes no stage when the action fails', () => {
    anims.current = { down: anim(() => () => true) }
    emit('toy:action:before', { ids: ['t1'], namespace: 'd6', key: 'Roll' })
    emit('toy:action:fail', { ids: ['t1'] })
    emit('toy:action:done', { ids: ['t1'], namespace: 'd6', key: 'Roll', how: 'menu' })
    expect(stageEls()).toHaveLength(0)
  })
})

describe('guarantees', () => {
  it('ends a stage whose code throws, logging once per toy type and phase', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    anims.current = { init: anim((s) => s.hideToy()), hold: anim(() => { throw new Error('boom') }) }
    press(); frames(1)
    press(); frames(1)
    expect(stageEls()).toHaveLength(0)
    expect(hideRules()).toBe('')
    expect(error).toHaveBeenCalledTimes(1)
  })

  it('trips on a write to #toys-layer: ends the stage, asks for a re-projection, switches the toy type off', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    anims.current = { down: anim(() => { toyEl().setAttribute('data-sneaky', '1') }) }
    action()
    expect(App.reprojectToys).toHaveBeenCalledTimes(1)
    expect(stageEls()).toHaveLength(0)
    anims.current = { init: anim((s) => s.hideToy()) }
    press()
    expect(stageEls()).toHaveLength(0)
  })

  it("doesn't count the action's own writes against the animation", () => {
    anims.current = { down: anim((s) => { s.hideToy(); return () => true }) }
    action()
    expect(App.reprojectToys).not.toHaveBeenCalled()
    expect(stageEls()).toHaveLength(1)
  })

  const live = () => { anims.current = { init: anim((s) => s.hideToy()), hold: anim(() => {}) }; press(); expect(stageEls()).toHaveLength(1) }
  const clean = () => { expect(stageEls()).toHaveLength(0); expect(hideRules()).toBe(''); expect(svg.classList.contains(PRESS_CLASS)).toBe(false) }

  it('ends every stage when the tab is hidden', () => {
    live()
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true })
    document.dispatchEvent(new Event('visibilitychange'))
    delete document.hidden
    clean()
  })

  it('ends every stage on pagehide', () => {
    live()
    window.dispatchEvent(new Event('pagehide'))
    clean()
  })

  it('ends a toy\'s stage when it is deleted or moved', () => {
    live()
    emit('toy:gone', { toys: [{ id: 't1' }] })
    clean()
    live()
    emit('toy:move:press', { pressId: 9, moves: [{ id: 't1', from: { x: 0, y: 0 } }] })
    clean()
  })

  it('keeps one stage per toy: a new one replaces the last', () => {
    live()
    press()
    expect(stageEls()).toHaveLength(1)
  })

  it('does nothing under prefers-reduced-motion', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    anims.current = { init: anim((s) => s.hideToy()), down: anim(() => () => true) }
    press()
    action()
    expect(stageEls()).toHaveLength(0)
    vi.unstubAllGlobals()
  })
})
