// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { stopAll } from '../../src/frames.js'
import {
  init,
  startBowstring,
  moveBowstring,
  endBowstring,
  getBowstringState,
  MAX_PULL,
  spinSpeedFor,
  stringWidthFor,
  wobbleAmpFor,
  snapDurationFor,
  stringPathD,
  bowstringOrigin,
  chargeOpacityFor,
  chargeRadiusFor,
  MAX_CHARGE_RADIUS,
} from '../../src/layer_delight.js'

describe('spinSpeedFor — fast at the origin, stopped at max pull', () => {
  it('is at full speed (4 rot/sec) sitting on the origin', () => {
    expect(spinSpeedFor(0)).toBe(4 * 360)
  })

  it('reaches exactly zero at MAX_PULL', () => {
    expect(spinSpeedFor(MAX_PULL)).toBe(0)
  })

  it('clamps to zero past MAX_PULL rather than going negative', () => {
    expect(spinSpeedFor(MAX_PULL * 3)).toBe(0)
  })

  it('falls off linearly — half speed at half pull', () => {
    expect(spinSpeedFor(MAX_PULL / 2)).toBeCloseTo(4 * 360 / 2)
  })

  it('treats a negative distance as the origin', () => {
    expect(spinSpeedFor(-10)).toBe(4 * 360)
  })
})

describe('stringWidthFor — tapers from handle width to a thread', () => {
  it('starts at the handle\u2019s own width so the string reads as continuous', () => {
    expect(stringWidthFor(0)).toBe(22)
  })

  it('bottoms out at the thread width at MAX_PULL', () => {
    expect(stringWidthFor(MAX_PULL)).toBeCloseTo(0.75)
  })

  it('never goes below the thread width past MAX_PULL', () => {
    expect(stringWidthFor(MAX_PULL * 2)).toBeCloseTo(0.75)
  })

  it('decreases monotonically', () => {
    const widths = [0, 50, 100, 150, 200].map(stringWidthFor)
    for (let i = 1; i < widths.length; i++) {
      expect(widths[i]).toBeLessThan(widths[i - 1])
    }
  })
})

describe('wobbleAmpFor — only a thin, fast-moving string shakes', () => {
  it('is zero below 60% of MAX_PULL no matter how fast the pointer moves', () => {
    expect(wobbleAmpFor(MAX_PULL * 0.59, 999)).toBe(0)
  })

  it('is zero at any pull distance if the pointer is stationary', () => {
    expect(wobbleAmpFor(MAX_PULL, 0)).toBe(0)
  })

  it('grows with velocity once past the threshold', () => {
    const slow = wobbleAmpFor(MAX_PULL, 0.5)
    const fast = wobbleAmpFor(MAX_PULL, 2)
    expect(fast).toBeGreaterThan(slow)
  })

  it('caps the velocity contribution at 14', () => {
    expect(wobbleAmpFor(MAX_PULL, 10_000)).toBe(14)
  })

  it('ramps in from the 60% threshold rather than jumping', () => {
    const justPast = wobbleAmpFor(MAX_PULL * 0.61, 3)
    expect(justPast).toBeGreaterThan(0)
    expect(justPast).toBeLessThan(wobbleAmpFor(MAX_PULL, 3))
  })
})

describe('snapDurationFor — longer pulls take longer to snap back', () => {
  it('has a floor duration for a zero-distance snap', () => {
    expect(snapDurationFor(0)).toBeCloseTo(260 / 1.6)
  })

  it('increases with pull distance', () => {
    expect(snapDurationFor(200)).toBeGreaterThan(snapDurationFor(50))
  })

  it('clamps the distance term, so an absurd pull does not take forever', () => {
    expect(snapDurationFor(MAX_PULL * 1.4)).toBe(snapDurationFor(MAX_PULL * 50))
  })
})

describe('stringPathD', () => {
  const origin = { x: 100, y: 100 }

  it('is a straight line when there is no wobble', () => {
    expect(stringPathD(origin, 150, 100, 0)).toBe('M100 100 L150 100')
  })

  it('collapses to a straight line at sub-pixel distance even if wobble is passed', () => {
    expect(stringPathD(origin, 100.1, 100, 5)).toBe('M100 100 L100.1 100')
  })

  it('becomes a quadratic with a perpendicular control point when wobbling', () => {
    // Pull straight right: the perpendicular is straight down (nx=0, ny=1),
    // so a wobble of 10 pushes the control point to y = mid + 10.
    expect(stringPathD(origin, 200, 100, 10)).toBe('M100 100 Q150 110 200 100')
  })

  it('flips the control point with the sign of the wobble', () => {
    expect(stringPathD(origin, 200, 100, -10)).toBe('M100 100 Q150 90 200 100')
  })

  it('takes the perpendicular of a vertical pull too', () => {
    // Pull straight down: perpendicular is straight left (nx=-1, ny=0).
    expect(stringPathD(origin, 100, 200, 10)).toBe('M100 100 Q90 150 100 200')
  })
})

describe('bowstringOrigin — the south-east-most corner of the selection ring', () => {
  const geo = { x: 0, y: 0, width: 100, height: 100 }

  it('sits at the padded bottom-right of the geo box', () => {
    expect(bowstringOrigin({ x: 10, y: 20, width: 100, height: 50 }))
      .toEqual({ x: 116, y: 76 })
  })

  it('stays on the plain SE corner at 90°, where a ring corner lands there', () => {
    const origin = bowstringOrigin(geo, { deg: 90, cx: 50, cy: 50 })
    expect(origin.x).toBeCloseTo(106)
    expect(origin.y).toBeCloseTo(106)
  })

  it('moves to the toy’s own NW corner at 180°, which is now bottom-right on screen', () => {
    const origin = bowstringOrigin(geo, { deg: 180, cx: 50, cy: 50 })
    expect(origin.x).toBeCloseTo(106)
    expect(origin.y).toBeCloseTo(106)
  })

  it('picks the corner with the largest x + y on a non-square box', () => {
    // 200x20 box about (100,10); 90° turns it into a tall strip, and the
    // furthest-SE corner is the one that started at NE.
    const origin = bowstringOrigin({ x: 0, y: 0, width: 200, height: 20 }, { deg: 90, cx: 100, cy: 10 })
    expect(origin.x).toBeCloseTo(100 + 16)
    expect(origin.y).toBeCloseTo(10 + 106)
  })

  it('breaks a 45° tie toward the corner lower on screen', () => {
    // At 45° on a square ring the S and E corners tie on x + y.
    const origin = bowstringOrigin(geo, { deg: 45, cx: 50, cy: 50 })
    const r = 56 * Math.SQRT2
    expect(origin.x).toBeCloseTo(50)
    expect(origin.y).toBeCloseTo(50 + r)
  })

  it('treats deg 0 as unrotated', () => {
    expect(bowstringOrigin(geo, { deg: 0, cx: 50, cy: 50 }))
      .toEqual(bowstringOrigin(geo))
  })

  it('is unchanged from the no-rotation case when rot is explicitly null', () => {
    const g = { x: 10, y: 20, width: 100, height: 50 }
    expect(bowstringOrigin(g, null)).toEqual(bowstringOrigin(g))
  })
})

describe('chargeOpacityFor — the clone fades in, then holds', () => {
  it('is fully transparent the instant the press lands', () => {
    expect(chargeOpacityFor(0)).toBe(0)
  })

  it('is half faded in at 250ms', () => {
    expect(chargeOpacityFor(250)).toBeCloseTo(0.5)
  })

  it('reaches full opacity at exactly 500ms', () => {
    expect(chargeOpacityFor(500)).toBe(1)
  })

  it('holds at full opacity indefinitely rather than looping or fading back', () => {
    expect(chargeOpacityFor(5_000)).toBe(1)
    expect(chargeOpacityFor(60_000)).toBe(1)
  })

  it('clamps a negative elapsed time to transparent', () => {
    expect(chargeOpacityFor(-100)).toBe(0)
  })

  it('increases monotonically across the fade', () => {
    const steps = [0, 100, 200, 300, 400, 500].map(chargeOpacityFor)
    for (let i = 1; i < steps.length; i++) {
      expect(steps[i]).toBeGreaterThan(steps[i - 1])
    }
  })
})


describe('the live gesture', () => {
  let App, handle
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'setTimeout', 'clearTimeout', 'performance'] })
    document.body.innerHTML = '<svg><defs></defs><g id="delight-layer"></g></svg>'
    App = {
      on: () => () => {},
      getBBox: () => ({ x: 0, y: 0, width: 40, height: 40 }),
      getViewScale: () => 1,
      broadcastBowstring: () => {},
      fireBowstring: () => {},
      requestOverlayRender: vi.fn(),
    }
    init(App, document.querySelector('svg'))
    handle = () => document.querySelector('.handleGroup')
  })
  afterEach(() => { stopAll(); vi.useRealTimers() })

  it('spins the handle every frame while held, and stops on release', () => {
    startBowstring('die-1', { pointerId: 1, clientX: 0, clientY: 0 })
    moveBowstring({ pointerId: 1, clientX: 20, clientY: 20 }, { x: 66, y: 66 })
    vi.advanceTimersByTime(100)
    const turned = handle().getAttribute('transform')
    expect(turned).toMatch(/rotate\((?!0\))/)
    vi.advanceTimersByTime(100)
    expect(handle().getAttribute('transform')).not.toBe(turned)

    endBowstring({ pointerId: 1 })
    vi.advanceTimersByTime(2000)
    expect(handle()).toBeNull()
    // The overlay repaints the charge itself after one render as the gesture starts.
    expect(App.requestOverlayRender).toHaveBeenCalledTimes(1)
  })

  it('fires a pull as it is released, with its direction, and snaps the handle back afterwards', () => {
    App.fireBowstring = vi.fn()
    startBowstring('die-1', { pointerId: 1, clientX: 0, clientY: 0 })
    // The origin is the ring's SE corner, (46, 46); pull 100 straight down.
    moveBowstring({ pointerId: 1, clientX: 0, clientY: 100 }, { x: 46, y: 146 })
    expect(getBowstringState()).toMatchObject({ pull: 100, direction: 90, pick: null })
    expect(endBowstring({ pointerId: 1 })).toBe(true)
    expect(App.fireBowstring).toHaveBeenCalledTimes(1)
    expect(App.fireBowstring.mock.calls[0]).toEqual(['die-1', { charged: true, pull: 100, direction: 90 }])
    expect(handle()).not.toBeNull()
    vi.advanceTimersByTime(2000)
    expect(handle()).toBeNull()
    expect(App.fireBowstring).toHaveBeenCalledTimes(1)
  })

  it('reads no pull as 45°, and ignores a release from another pointer', () => {
    startBowstring('die-1', { pointerId: 1, clientX: 0, clientY: 0 })
    expect(getBowstringState().direction).toBe(45)
    expect(endBowstring({ pointerId: 2 })).toBe(false)
    expect(endBowstring({ pointerId: 1 })).toBe(true)
  })
})
