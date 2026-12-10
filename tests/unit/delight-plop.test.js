/**
 * tests/unit/delight-plop.test.js
 *
 * The toy-landing squash and stretch: its timing math, and the DOM
 * lifecycle in #delight-layer — including that the real toy in #toys-layer
 * is never modified, only hidden by a page stylesheet rule that leaves it
 * hittable.
 */

// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  SQUASH, SQUASH_MS, HOLD_EXTRA, HOLD_MS, STRETCH, STRETCH_MS,
  pressDeform, releaseDeform, releaseMs, settleMsFor, scaleFor, relativeMatrix,
  init, press, release, attach, cancel,
} from '../../src/delight_plop.js'
import { PUFF } from '../../src/delight_puff.js'
import { stopAll } from '../../src/frames.js'

describe('pressDeform', () => {
  it('starts at rest', () => {
    expect(pressDeform(0)).toBeCloseTo(0)
  })

  it('reaches -SQUASH at SQUASH_MS', () => {
    expect(pressDeform(SQUASH_MS)).toBeCloseTo(-SQUASH)
  })

  it('deepens to -(SQUASH + HOLD_EXTRA) while held, and no further', () => {
    expect(pressDeform(SQUASH_MS + HOLD_MS)).toBeCloseTo(-(SQUASH + HOLD_EXTRA))
    expect(pressDeform(SQUASH_MS + HOLD_MS * 5)).toBeCloseTo(-(SQUASH + HOLD_EXTRA))
  })

  it('only ever squashes deeper as the hold goes on', () => {
    let prev = 0
    for (let t = 0; t <= SQUASH_MS + HOLD_MS; t += 10) {
      const d = pressDeform(t)
      expect(d).toBeLessThanOrEqual(prev + 1e-12)
      prev = d
    }
  })
})

describe('releaseDeform', () => {
  const d0 = -0.15

  it('starts from the press depth', () => {
    expect(releaseDeform(0, d0)).toBe(d0)
  })

  it('reaches STRETCH at STRETCH_MS', () => {
    expect(releaseDeform(STRETCH_MS, d0)).toBeCloseTo(STRETCH)
  })

  it('overshoots back past rest once, as a damped spring', () => {
    const ds = []
    for (let t = STRETCH_MS; t < releaseMs(); t += 5) ds.push(releaseDeform(t, d0))
    expect(Math.min(...ds)).toBeLessThan(0)
    expect(Math.min(...ds)).toBeGreaterThan(-STRETCH)
  })

  it('is exactly at rest once releaseMs has passed', () => {
    expect(releaseDeform(releaseMs(), d0)).toBe(0)
    expect(releaseDeform(releaseMs() + 1000, d0)).toBe(0)
  })

  it('settles in well under a second', () => {
    expect(releaseMs()).toBeGreaterThan(STRETCH_MS)
    expect(releaseMs()).toBeLessThan(1000)
  })

  it('has nothing to settle from a negligible amplitude', () => {
    expect(settleMsFor(0)).toBe(0)
  })
})

describe('scaleFor', () => {
  it('spreads when squashed and shrinks when stretched', () => {
    expect(scaleFor(0)).toBe(1)
    expect(scaleFor(-SQUASH)).toBeCloseTo(1 + SQUASH)
    expect(scaleFor(STRETCH)).toBeCloseTo(1 - STRETCH)
  })

  it('never reaches zero or flips', () => {
    expect(scaleFor(5)).toBeGreaterThan(0)
  })
})

describe('relativeMatrix', () => {
  const apply = (m, x, y) => [m.a * x + m.c * y + m.e, m.b * x + m.d * y + m.f]

  it('is the identity between two spaces with one CTM', () => {
    const ctm = { a: 2, b: 0, c: 0, d: 2, e: 30, f: 40 }
    const m = relativeMatrix(ctm, ctm)
    expect(apply(m, 7, 9)).toEqual([7, 9])
  })

  it('maps a point in `to` space onto the same screen point in `from` space', () => {
    const from = { a: 2, b: 0, c: 0, d: 2, e: 30, f: 40 }          // a panned, zoomed layer
    const to   = { a: 2, b: 0, c: 0, d: 2, e: 30 + 2 * 290, f: 40 + 2 * 310 } // a tray at (290, 310) in it
    const m = relativeMatrix(from, to)
    expect(apply(m, 60, 30)).toEqual([350, 340])
  })

  it('handles rotation', () => {
    const from = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }
    const to   = { a: 0, b: 1, c: -1, d: 0, e: 10, f: 0 }
    const [x, y] = apply(relativeMatrix(from, to), 1, 0)
    expect(x).toBeCloseTo(10); expect(y).toBeCloseTo(1)
  })

  it('is null for a singular `from`', () => {
    expect(relativeMatrix({ a: 0, b: 0, c: 0, d: 0, e: 0, f: 0 }, { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 })).toBeNull()
  })
})

describe('landing lifecycle', () => {
  const SVGNS = 'http://www.w3.org/2000/svg'
  let svg, toysLayer, delightLayer, bus

  function toy(id, x, y, w, h) {
    const g = document.createElementNS(SVGNS, 'g')
    g.setAttribute('class', 'toy')
    g.setAttribute('id', id)
    g.setAttribute('data-id', id)
    const s = document.createElementNS(SVGNS, 'svg')
    s.setAttribute('x', x - w / 2); s.setAttribute('y', y - h / 2)
    s.setAttribute('width', w); s.setAttribute('height', h)
    g.appendChild(s)
    return g
  }
  const hideRules = () => document.getElementById('landing-hide-rules').textContent
  const advance = (ms) => vi.advanceTimersByTime(ms)

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'setTimeout', 'performance'] })
    document.head.innerHTML = ''
    document.body.innerHTML = `
      <svg id="canvas" xmlns="${SVGNS}">
        <defs></defs>
        <g id="toys-layer"></g>
        <g id="delight-layer"></g>
      </svg>`
    svg = document.getElementById('canvas')
    toysLayer = svg.querySelector('#toys-layer')
    delightLayer = svg.querySelector('#delight-layer')
    bus = new EventTarget()
    init({
      getViewScale: () => 2,
      on: (type, handler) => {
        const l = (e) => handler(e.detail)
        bus.addEventListener(type, l)
        return () => bus.removeEventListener(type, l)
      },
    }, svg)
  })

  afterEach(() => {
    stopAll()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('squashes a ghost at the press point while held', () => {
    const ghost = toy('ghost', 50, 60, 80, 100)
    const L = press(50, 60, ghost)
    expect(delightLayer.querySelector('.landing')).not.toBeNull()
    expect(ghost.parentNode).not.toBeNull()

    advance(SQUASH_MS + HOLD_MS)
    const m = ghost.parentNode.getAttribute('transform').match(/^translate\(50 60\) scale\(([\d.]+)\) translate\(-50 -60\)$/)
    expect(+m[1]).toBeCloseTo(1 + SQUASH + HOLD_EXTRA, 3)
    cancel(L)
  })

  it('swaps in a <use> of the real toy, hides it by rule, then cleans up', () => {
    const L = press(50, 60, toy('ghost', 50, 60, 80, 100))
    advance(200)
    release(L)
    expect(delightLayer.querySelectorAll('.delight-puff')).toHaveLength(PUFF.count)

    const real = toy('tt-t-v1-abc', 50, 60, 80, 100)
    toysLayer.appendChild(real)
    const before = real.outerHTML
    attach(L, real)

    const use = delightLayer.querySelector('.landing use')
    expect(use.getAttribute('href')).toBe('#tt-t-v1-abc')
    expect(delightLayer.querySelector('.landing [data-id]')).toBeNull()
    expect(hideRules()).toContain('#toys-layer [data-id="tt-t-v1-abc"]')
    expect(hideRules()).toContain('opacity: 0')

    advance(releaseMs() + 50)
    expect(delightLayer.querySelector('.landing')).toBeNull()
    expect(hideRules()).toBe('')
    expect(real.outerHTML).toBe(before)
  })

  it('a toy inside a container is drawn where it sits on the canvas, not at its local x/y', () => {
    const L = press(350, 340, toy('ghost', 350, 340, 80, 100))
    release(L)
    const real = toy('tt-t-v1-nested', 60, 30, 80, 100)
    toysLayer.appendChild(real)
    delightLayer.getCTM = () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 })
    real.getCTM = () => ({ a: 1, b: 0, c: 0, d: 1, e: 290, f: 310 })
    attach(L, real)

    expect(delightLayer.querySelector('.landing use').getAttribute('transform'))
      .toBe('matrix(1 0 0 1 290 310)')
  })

  it('without a ghost, waits for the real toy before starting the release', () => {
    const L = press(50, 60, null)
    release(L)
    advance(releaseMs() + 50)
    expect(delightLayer.querySelector('.landing')).not.toBeNull()
    expect(delightLayer.querySelectorAll('.delight-puff')).toHaveLength(0)

    const real = toy('tt-t-v1-late', 50, 60, 80, 100)
    toysLayer.appendChild(real)
    attach(L, real)
    expect(delightLayer.querySelectorAll('.delight-puff')).toHaveLength(PUFF.count)
    advance(releaseMs() + 50)
    expect(delightLayer.querySelector('.landing')).toBeNull()
  })

  it('holds the ghost past the end of the release until the real toy arrives', () => {
    const L = press(50, 60, toy('ghost', 50, 60, 80, 100))
    release(L)
    advance(releaseMs() + 50)
    expect(delightLayer.querySelector('.landing')).not.toBeNull()

    const real = toy('tt-t-v1-slow', 50, 60, 80, 100)
    toysLayer.appendChild(real)
    attach(L, real)
    advance(20)
    expect(delightLayer.querySelector('.landing')).toBeNull()
    expect(hideRules()).toBe('')
  })

  it('a cancelled press fades out and places nothing', () => {
    const L = press(50, 60, toy('ghost', 50, 60, 80, 100))
    advance(100)
    cancel(L)
    advance(500)
    expect(delightLayer.querySelector('.landing')).toBeNull()
    expect(delightLayer.querySelectorAll('.delight-puff')).toHaveLength(0)
    expect(hideRules()).toBe('')
  })

  it('puffs at the view scale, and brings its own shadow filter', () => {
    const L = press(50, 60, toy('ghost', 50, 60, 80, 100))
    expect(svg.querySelector('defs #delight-plop-shadow')).not.toBeNull()
    release(L)
    expect(svg.querySelector('#delight-puff feGaussianBlur').getAttribute('stdDeviation')).toBe(String(PUFF.blur / 2))
    cancel(L)
  })

  it('does nothing when motion is reduced', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    expect(press(50, 60, toy('ghost', 50, 60, 80, 100))).toBeNull()
    expect(delightLayer.querySelector('.landing')).toBeNull()
    vi.unstubAllGlobals()
  })

  describe('driven by toy:add:* signals', () => {
    const emit = (type, detail) => bus.dispatchEvent(new CustomEvent(type, { detail }))

    it('runs press → release → place by pressId, building the preview only on press', () => {
      const preview = vi.fn(() => toy('ghost', 50, 60, 80, 100))
      emit('toy:add:press', { pressId: 3, tool: 'd6', x: 50, y: 60, preview })
      expect(preview).toHaveBeenCalledTimes(1)
      expect(delightLayer.querySelector('.landing')).not.toBeNull()

      emit('toy:add:release', { pressId: 3 })
      expect(delightLayer.querySelectorAll('.delight-puff')).toHaveLength(PUFF.count)

      toysLayer.appendChild(toy('tt-t-v1-ev', 50, 60, 80, 100))
      emit('toy:add:place', { pressId: 3, id: 'tt-t-v1-ev' })
      expect(delightLayer.querySelector('.landing use').getAttribute('href')).toBe('#tt-t-v1-ev')

      advance(releaseMs() + 50)
      expect(delightLayer.querySelector('.landing')).toBeNull()
      expect(hideRules()).toBe('')
    })

    it('toy:add:cancel removes the landing', () => {
      emit('toy:add:press', { pressId: 4, x: 50, y: 60, preview: () => toy('ghost', 50, 60, 80, 100) })
      emit('toy:add:cancel', { pressId: 4 })
      advance(500)
      expect(delightLayer.querySelector('.landing')).toBeNull()
    })

    it('ignores signals for presses it never saw', () => {
      expect(() => {
        emit('toy:add:release', { pressId: 99 })
        emit('toy:add:place', { pressId: 99, id: 'nope' })
        emit('toy:add:cancel', { pressId: 99 })
      }).not.toThrow()
      expect(delightLayer.querySelector('.landing')).toBeNull()
    })

    it('does not build a preview when motion is reduced', () => {
      vi.stubGlobal('matchMedia', () => ({ matches: true }))
      const preview = vi.fn()
      emit('toy:add:press', { pressId: 5, x: 50, y: 60, preview })
      expect(preview).not.toHaveBeenCalled()
      vi.unstubAllGlobals()
    })

    it('a second init drops the first subscription', () => {
      const first = bus
      init({ getViewScale: () => 1, on: () => () => {} }, svg)
      first.dispatchEvent(new CustomEvent('toy:add:press', { detail: { pressId: 6, x: 0, y: 0, preview: () => null } }))
      expect(delightLayer.querySelector('.landing')).toBeNull()
    })
  })

  it('release, attach and cancel accept a null landing', () => {
    expect(() => { release(null); attach(null, null); cancel(null) }).not.toThrow()
  })
})
