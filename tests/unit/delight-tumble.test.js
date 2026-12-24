/**
 * tests/unit/delight-tumble.test.js
 *
 * The d20 tumble: a 3D die, numbered like a physical one, that spins down
 * onto the number the roll already gave the toy. Local only.
 */

// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { init, FACES, MS, apply, restPose, tumblePose, heightAt, dieMarkup } from '../../src/delight_tumble.js'
import { stopAll } from '../../src/frames.js'

const numbersIn = (markup) => [...markup.matchAll(/opacity="([\d.]+)">(\d+)<\/text>/g)]
  .map(([, opacity, label]) => ({ opacity: +opacity, label: +label }))

describe('the die', () => {
  it('carries each number from 1 to 20 once', () => {
    expect(FACES.map(f => f.label).sort((a, b) => a - b)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1))
  })

  it('has opposite faces that add up to 21', () => {
    for (const f of FACES) {
      const opposite = FACES.find(g => g.n.every((v, k) => Math.abs(v + f.n[k]) < 1e-9))
      expect(f.label + opposite.label).toBe(21)
    }
  })

  it('rests with the value facing the viewer, unmirrored, point up', () => {
    for (let value = 1; value <= 20; value++) {
      const m = restPose(value), face = FACES.find(f => f.label === value)
      const n = apply(m, face.n)
      expect(n[2]).toBeCloseTo(1)
      expect(n[0]).toBeCloseTo(0)
      const [[a, b, c], [d, e, f], [g, h, i]] = m
      expect(a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g)).toBeCloseTo(1)
      expect(numbersIn(dieMarkup(m, 1))).toEqual([{ opacity: 1, label: value }])
      expect(numbersIn(dieMarkup(m)).length).toBeGreaterThan(1)
    }
  })

  it('tumbles into exactly the rest pose', () => {
    const axis = [1, 0, 0]
    expect(tumblePose(1, 7, axis).flat()).toEqual(restPose(7).flat().map(v => expect.closeTo(v, 9)))
    expect(tumblePose(0, 7, axis)).not.toEqual(restPose(7))
  })

  it('hops, and is on the table at the start and the end', () => {
    expect(heightAt(0)).toBe(0)
    expect(heightAt(0.25)).toBeGreaterThan(heightAt(0.64))
    expect(heightAt(0.64)).toBeGreaterThan(0)
    expect(heightAt(1)).toBe(0)
  })
})

describe('tumble', () => {
  const SVGNS = 'http://www.w3.org/2000/svg'
  let svg, layer, bus

  const emit = (type, detail) => bus.dispatchEvent(new CustomEvent(type, { detail }))
  const roll = (...ids) => emit('toy:action', { ids, namespace: 'polyhedron', key: 'Roll' })
  const dice = () => [...layer.querySelectorAll('.delight-tumble')]
  const hidden = () => document.getElementById('tumble-hide-rules').textContent
  const toy = (id, faces, value) => `
    <g id="${id}" data-id="${id}" data-num-faces="${faces}"><svg x="10" y="20" width="100" height="100">
      <filter class="tt_color_filter" id="${id}__filter"></filter>
      <g class="texts"><text><tspan class="value">${value}</tspan></text></g></svg></g>`

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['performance', 'requestAnimationFrame', 'cancelAnimationFrame', 'setTimeout', 'clearTimeout'] })
    document.body.innerHTML = `<svg id="canvas" xmlns="${SVGNS}"><g id="toys-layer">
      ${toy('a', 20, 17)}${toy('b', 20, 3)}${toy('c', 12, 9)}</g><g id="delight-layer"></g></svg>`
    svg = document.getElementById('canvas')
    layer = svg.querySelector('#delight-layer')
    bus = new EventTarget()
    init({
      getViewScale: () => 1,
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
  })

  it('draws a die for each d20 rolled, in the delight layer only', () => {
    const before = svg.querySelector('#toys-layer').innerHTML
    roll('a', 'b')
    expect(dice()).toHaveLength(2)
    vi.advanceTimersByTime(MS / 2)
    expect(svg.querySelector('#toys-layer').innerHTML).toBe(before)
  })

  it('hides the toy until the tumble ends, then leaves nothing behind', () => {
    roll('a')
    expect(hidden()).toContain('[data-id="a"]')
    vi.advanceTimersByTime(MS + 50)
    expect(dice()).toHaveLength(0)
    expect(hidden()).toBe('')
  })

  it('settles on the number the toy holds', () => {
    roll('a')
    vi.advanceTimersByTime(MS - 20)
    const [top] = numbersIn(dice()[0].innerHTML).sort((p, q) => q.opacity - p.opacity)
    expect(top.label).toBe(17)
  })

  it('is tinted by the toy’s own colour filter', () => {
    roll('a')
    expect(dice()[0].querySelector('[filter]').getAttribute('filter')).toBe('url(#a__filter)')
  })

  it('starts over when the die is rolled again mid-tumble', () => {
    roll('a')
    vi.advanceTimersByTime(MS / 2)
    roll('a')
    expect(dice()).toHaveLength(1)
    vi.advanceTimersByTime(MS * 0.75)
    expect(dice()).toHaveLength(1)
  })

  it('stops if the toy is removed', () => {
    roll('a')
    svg.querySelector('[data-id="a"]').remove()
    vi.advanceTimersByTime(50)
    expect(dice()).toHaveLength(0)
  })

  it('ignores other dice and other actions', () => {
    roll('c')
    emit('toy:action', { ids: ['a'], namespace: 'polyhedron', key: 'Turn Up' })
    expect(dice()).toHaveLength(0)
  })

  it('does nothing under reduced motion', () => {
    globalThis.matchMedia = () => ({ matches: true })
    try {
      roll('a')
      expect(dice()).toHaveLength(0)
      expect(hidden()).toBe('')
    } finally { delete globalThis.matchMedia }
  })
})
