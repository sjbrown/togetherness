/**
 * tests/unit/overlay-layers.test.js
 *
 * Which <g> each overlay decoration lands in, and which ones an awareness
 * tick redraws. #selection_local is drawn from this client's own state only,
 * so syncFromAwareness must leave its nodes alone; #selection_shared only
 * changes with peers' claims and requests; #awareness changes every tick.
 * Every layer is reconciled, not rebuilt, so a node still drawn is kept.
 */

// @vitest-environment jsdom
import { describe, test, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  SelectionModeLocal,
  SelectionModeShared,
  localSelectionChanged,
  setSelectionMode,
  startDragPlaceholder,
  endDragPlaceholder,
  setDropTargetHover,
  syncFromAwareness,
  render,
  PING_MS,
  init as overlayInit,
} from '../../src/overlay.js'
import { chargeRadiusFor } from '../../src/layer_delight.js'

// My own bowstring gesture, as layer_delight.js reports it; null when idle.
let myCharge = null
vi.mock('../../src/layer_delight.js', async (orig) => ({ ...await orig(), getBowstringState: () => myCharge?.() ?? null }))
import { stopAll } from '../../src/frames.js'

const BBOX = { x: 10, y: 10, width: 50, height: 50 }
let geo = {} // per-test bbox overrides
const PEER = { id: 'bailey', name: 'Bailey', color: '#ee4a82', gradient: { c1: '#ee4a82', c2: '#9a45f2', angle: 45 } }

const selectionShared = () => document.getElementById('selection_shared')
const awareness       = () => document.getElementById('awareness')
const selectionLocal  = () => document.getElementById('selection_local')

beforeEach(() => {
  document.body.innerHTML = `
    <svg id="canvas">
      <defs></defs>
      <g id="selection_shared"></g>
      <g id="awareness"></g>
      <g id="selection_local"></g>
    </svg>
  `
  SelectionModeLocal.clear()
  SelectionModeShared.clear()
  geo = {}
  overlayInit({
    user:         { id: 'me', name: 'Me', color: '#5a7ea8', gradient: { c1: '#5a7ea8', c2: '#3a5e88', angle: 45 } },
    getViewScale: () => 1,
    getBBox:      (id) => (id.startsWith('die-') ? (geo[id] ?? BBOX) : null),
    hasToyActions: () => false,
  }, document.getElementById('canvas'), { id: 'me' })
  syncFromAwareness(new Map(), 1)
})

const held = (elId) => ({ [elId]: { ts: 0, holding: true } })

// One awareness tick: I hold die-1; the peer holds die-2, may bid on die-3,
// and is dragging die-4 to `dragX`.
function tick({ dragX = 0, peerBid = false, peerHolds = 'die-2' } = {}) {
  const desired = { ...held(peerHolds), ...(peerBid ? { 'die-3': { ts: 0, holding: false } } : {}) }
  syncFromAwareness(new Map([
    [1, { desired: held('die-1') }],
    [2, { user: PEER, desired, drag: { elId: 'die-4', bboxX: dragX, bboxY: 0 } }],
  ]), 1)
}

describe('overlay layers', () => {
  test('my rings go to #selection_local, a peer\'s to #selection_shared, a peer\'s drag to #awareness', () => {
    localSelectionChanged(new Set(['die-1']))
    tick({ peerBid: true })

    expect(selectionLocal().querySelectorAll('.selRing')).toHaveLength(1)
    expect(selectionLocal().querySelectorAll('.remote-sel, .requestedRing, use')).toHaveLength(0)

    expect(selectionShared().querySelectorAll('.remote-sel')).toHaveLength(1)
    expect(selectionShared().querySelectorAll('.requestedRing')).toHaveLength(1)
    expect(selectionShared().querySelectorAll('.selRing, use')).toHaveLength(0)

    expect(awareness().querySelectorAll('use[href="#die-4"]')).toHaveLength(2) // placeholder + ghost
    expect(awareness().querySelectorAll('.remote-sel')).toHaveLength(1)         // the drag ring
    expect(awareness().querySelectorAll('.selRing, .requestedRing')).toHaveLength(0)
  })

  test('a movement-only tick moves the peer\'s drag ghost and leaves every other node in place', () => {
    localSelectionChanged(new Set(['die-1']))
    tick({ dragX: 0, peerBid: true })
    const myRing = selectionLocal().querySelector('.selRing')
    const peerRing = selectionShared().querySelector('.remote-sel')
    const request = selectionShared().querySelector('.requestedRing')
    const ghost = awareness().querySelector('[data-key="drag-ghost:die-4"]')
    expect(ghost.getAttribute('transform')).toBe('translate(-10, -10)')

    tick({ dragX: 5, peerBid: true })

    expect(selectionLocal().querySelector('.selRing')).toBe(myRing)
    expect(selectionShared().querySelector('.remote-sel')).toBe(peerRing)
    expect(selectionShared().querySelector('.requestedRing')).toBe(request)
    expect(awareness().querySelector('[data-key="drag-ghost:die-4"]')).toBe(ghost)
    expect(ghost.getAttribute('transform')).toBe('translate(-5, -10)')
  })

  test('a change in a peer\'s claims redraws #selection_shared', () => {
    tick()
    const peerRing = selectionShared().querySelector('.remote-sel')
    tick({ peerHolds: 'die-5' })
    expect(selectionShared().querySelector('.remote-sel')).not.toBe(peerRing)
  })

  test('a new request redraws #selection_shared', () => {
    tick()
    expect(selectionShared().querySelectorAll('.requestedRing')).toHaveLength(0)
    tick({ peerBid: true })
    expect(selectionShared().querySelectorAll('.requestedRing')).toHaveLength(1)
  })

  test('a full render keeps every layer\'s nodes', () => {
    localSelectionChanged(new Set(['die-1']))
    tick()
    const myRing = selectionLocal().querySelector('.selRing')
    const peerRing = selectionShared().querySelector('.remote-sel')
    const ghost = awareness().querySelector('[data-key="drag-ghost:die-4"]')
    render()
    expect(selectionLocal().querySelector('.selRing')).toBe(myRing)
    expect(selectionShared().querySelector('.remote-sel')).toBe(peerRing)
    expect(awareness().querySelector('[data-key="drag-ghost:die-4"]')).toBe(ghost)
  })
})

describe('bowstring charges', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'setTimeout', 'performance'] })
    const toy = document.createElementNS('http://www.w3.org/2000/svg', 'g')
    toy.setAttribute('data-id', 'die-1')
    toy.appendChild(document.createElementNS('http://www.w3.org/2000/svg', 'svg'))
    document.getElementById('canvas').appendChild(toy)
  })
  afterEach(() => { stopAll(); vi.useRealTimers() })

  const charge = (elId, pull) => syncFromAwareness(new Map([[2, { user: PEER, bowstring: { elId, pull } }]]), 1)
  const clone = () => awareness().querySelector('[data-key="charge-clone:peer-2"]')
  const ring = () => awareness().querySelector('[data-key="charge-ring:peer-2"]')

  test('fades its clone in from first sight with no further awareness traffic, then holds', () => {
    charge('die-1', 100)
    expect(+clone().getAttribute('opacity')).toBe(0)
    vi.advanceTimersByTime(250)
    expect(+clone().getAttribute('opacity')).toBeCloseTo(0.5, 1)
    vi.advanceTimersByTime(500)
    expect(+clone().getAttribute('opacity')).toBe(1)
  })

  test('stops repainting once the fade is done, though the charge goes on', () => {
    charge('die-1', 100)
    vi.advanceTimersByTime(600)
    expect(clone()).not.toBeNull()
    expect(vi.getTimerCount()).toBe(0)
  })

  test('a continuing charge keeps its fade and its nodes as the pull changes', () => {
    charge('die-1', 100)
    vi.advanceTimersByTime(250)
    const c = clone(), r = ring()
    charge('die-1', 300)
    expect(clone()).toBe(c)
    expect(ring()).toBe(r)
    expect(+c.getAttribute('opacity')).toBeCloseTo(0.5, 1)
    expect(+r.getAttribute('r')).toBe(chargeRadiusFor(300))
  })

  test('a charge on another element starts its own fade', () => {
    geo['die-9'] = BBOX
    const toy = document.querySelector('[data-id="die-1"]').cloneNode(true)
    toy.setAttribute('data-id', 'die-9')
    document.getElementById('canvas').appendChild(toy)
    charge('die-1', 100)
    vi.advanceTimersByTime(600)
    charge('die-9', 100)
    expect(+clone().getAttribute('opacity')).toBe(0)
  })

  test('mine repaints #selection_local every frame while held, then stops', () => {
    const t0 = performance.now()
    myCharge = () => ({ elId: 'die-1', pull: 100, heldMs: performance.now() - t0 })
    render()
    const mine = () => selectionLocal().querySelector('[data-key="charge-clone:die-1"]')
    vi.advanceTimersByTime(250)
    expect(+mine().getAttribute('opacity')).toBeCloseTo(0.5, 1)
    myCharge = null
    vi.advanceTimersByTime(20)
    expect(mine()).toBeNull()
    expect(vi.getTimerCount()).toBe(0)
  })

  test('goes when the peer lets go', () => {
    charge('die-1', 100)
    syncFromAwareness(new Map([[2, { user: PEER, bowstring: null }]]), 1)
    expect(clone()).toBeNull()
    expect(ring()).toBeNull()
  })
})

// #selection_shared is reconciled too, and an open request keeps the
// animation-delay it was first drawn with, so its CSS animation runs on.
describe('a peer\'s double-click ping', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'setTimeout', 'clearTimeout', 'performance'] }))
  afterEach(() => { stopAll(); vi.useRealTimers() })
  const ping = () => awareness().querySelector('.remote-ping')
  const pingAt = (x, y) => syncFromAwareness(new Map([[2, { user: PEER, ping: { x, y } }]]), 1)

  test('draws a dot and an r=15 ring in the peer\'s gradient on #awareness while its field is set', () => {
    syncFromAwareness(new Map([[2, { user: PEER, ping: { x: 30, y: 40 } }]]), 1)
    const circles = ping().querySelectorAll('circle')
    expect(circles).toHaveLength(2)
    const [dot, ring] = circles
    expect(dot.getAttribute('fill')).toBe('url(#grad-bailey)')
    expect(ring.getAttribute('fill')).toBe('none')
    expect(ring.getAttribute('stroke')).toBe('url(#grad-bailey)')
    expect(ring.getAttribute('r')).toBe('15')
    for (const c of circles) {
      expect(c.getAttribute('cx')).toBe('30')
      expect(c.getAttribute('cy')).toBe('40')
    }
    expect(selectionLocal().querySelector('.remote-ping')).toBeNull()
  })

  test('goes when the peer clears the field', () => {
    syncFromAwareness(new Map([[2, { user: PEER, ping: { x: 30, y: 40 } }]]), 1)
    syncFromAwareness(new Map([[2, { user: PEER, ping: null }]]), 1)
    expect(ping()).toBeNull()
  })

  test('goes PING_MS after this client first saw it, though the peer never clears it', () => {
    pingAt(30, 40)
    vi.advanceTimersByTime(PING_MS - 100)
    pingAt(30, 40)                       // re-sent unchanged: still the same ping
    expect(ping()).not.toBeNull()
    vi.advanceTimersByTime(150)
    expect(ping()).toBeNull()
    expect(vi.getTimerCount()).toBe(0)
  })

  test('a ping somewhere new starts its own time', () => {
    pingAt(30, 40)
    vi.advanceTimersByTime(PING_MS - 100)
    pingAt(90, 40)
    vi.advanceTimersByTime(150)
    expect(ping().querySelector('circle').getAttribute('cx')).toBe('90')
  })

  test('my own ping is not drawn there', () => {
    syncFromAwareness(new Map([[1, { user: PEER, ping: { x: 30, y: 40 } }]]), 1)
    expect(ping()).toBeNull()
  })
})

describe('#selection_shared keeps its nodes across renders', () => {
  const NOW = 1_700_000_000_000
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(NOW) })
  afterEach(() => vi.useRealTimers())

  const CASS = { id: 'cass', gradient: { c1: '#00aa00' } }
  const bidTick = (bidTs = NOW - 1000) => syncFromAwareness(new Map([
    [2, { user: PEER, desired: held('die-2') }],
    [3, { user: CASS, desired: { 'die-2': { ts: bidTs, holding: false } } }],
  ]), 1)
  const request = () => selectionShared().querySelector('[data-key="request:die-2"]')

  test('an unchanged request keeps its ring and animation-delay as time passes', () => {
    bidTick()
    const ring = request()
    expect(ring.style.animationDelay).toBe('-1000ms')
    vi.setSystemTime(NOW + 500)
    render()
    expect(request()).toBe(ring)
    expect(ring.style.animationDelay).toBe('-1000ms')
  })

  test('a peer\'s new claim adds its ring and leaves the others\' nodes alone', () => {
    bidTick()
    const ring = selectionShared().querySelector('[data-key="remote:die-2"]')
    const req = request()
    syncFromAwareness(new Map([
      [2, { user: PEER, desired: { ...held('die-2'), ...held('die-5') } }],
      [3, { user: CASS, desired: { 'die-2': { ts: NOW - 1000, holding: false } } }],
    ]), 1)
    expect(selectionShared().querySelector('[data-key="remote:die-2"]')).toBe(ring)
    expect(request()).toBe(req)
    expect(selectionShared().querySelector('[data-key="remote:die-5"]')).not.toBeNull()
  })

  test('a resolved request\'s ring goes, and a later request on the same element starts from its own age', () => {
    bidTick()
    syncFromAwareness(new Map([[2, { user: PEER, desired: held('die-2') }]]), 1)
    expect(request()).toBeNull()

    vi.setSystemTime(NOW + 2000)
    bidTick(NOW + 1500)
    expect(request().style.animationDelay).toBe('-500ms')
  })
})
