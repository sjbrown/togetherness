/**
 * tests/unit/frames.test.js
 *
 * The shared animation loop, peer-clock anchors, and first-seen times.
 */

// @vitest-environment jsdom
import { describe, test, expect, beforeEach, afterEach, vi } from 'vitest'
import { animate, paintNow, stopAll, makeAnchor, anchoredAge, createSeen } from '../../src/frames.js'

describe('the loop', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'setTimeout', 'clearTimeout', 'performance'] }))
  afterEach(() => { stopAll(); vi.useRealTimers() })

  // A painter that records each paint time and returns whatever `want` says.
  function painter(want) {
    const p = (now) => { p.calls.push(now); return want(now, p.calls.length) }
    p.calls = []
    return p
  }

  test('paints on the next frame, for as long as the painter asks', () => {
    const p = painter((now, n) => n < 3)
    animate(p)
    expect(p.calls).toHaveLength(0)
    vi.advanceTimersByTime(500)
    expect(p.calls).toHaveLength(3)
  })

  test('paints each painter at most once a frame', () => {
    const p = painter(() => false)
    animate(p); animate(p); animate(p)
    vi.advanceTimersByTime(100)
    expect(p.calls).toHaveLength(1)
  })

  test('a time is the next paint, with no frames between', () => {
    const p = painter((now, n) => (n === 1 ? now + 300 : false))
    animate(p)
    vi.advanceTimersByTime(20)
    const first = p.calls[0]
    vi.advanceTimersByTime(250)
    expect(p.calls).toHaveLength(1)
    vi.advanceTimersByTime(100)
    expect(p.calls).toHaveLength(2)
    expect(p.calls[1] - first).toBeGreaterThanOrEqual(300)
  })

  test('paintNow paints at once, and a static result drops a pending paint', () => {
    let want = (now) => now + 300
    const p = painter((now) => want(now))
    paintNow(p)
    expect(p.calls).toHaveLength(1)
    want = () => false
    paintNow(p)
    vi.advanceTimersByTime(1000)
    expect(p.calls).toHaveLength(2)
  })
})

describe('anchoredAge', () => {
  test('ignores clock skew between peers', () => {
    // Sender clock is an hour ahead; its newest timestamp arrived at local 500.
    const skew = 3_600_000
    const age = anchoredAge(makeAnchor(10_000 + skew, 500), 800)
    expect(age(10_000 + skew)).toBe(300)
    expect(age(9_000 + skew)).toBe(1300)
  })
})

describe('createSeen', () => {
  test('keeps a key\'s first-seen time across rebuilds, and forgets one a rebuild skipped', () => {
    let clock = 100
    const seen = createSeen(() => clock)
    expect(seen.at('a')).toBe(100)
    seen.prune()
    clock = 200
    expect(seen.at('a')).toBe(100)
    expect(seen.at('b')).toBe(200)
    seen.prune()
    clock = 300
    expect(seen.at('b')).toBe(200)
    seen.prune()
    expect(seen.at('a')).toBe(300)
  })
})
