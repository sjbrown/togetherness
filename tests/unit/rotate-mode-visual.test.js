/**
 * tests/unit/rotate-mode-visual.test.js
 *
 * The 'sel-rotate' decoration overlay.js draws, and the rule that a rotated
 * element's selection furniture rides the same rotation the element itself
 * carries (getBBox stays unrotated — see overlay.js's decorRotation).
 *
 * Same harness pattern as drop-target-hover.test.js: real overlay.js + jsdom,
 * no App boot.
 */

// @vitest-environment jsdom
import { describe, test, expect, beforeEach } from 'vitest'
import {
  localSelectionChanged,
  setSelectionMode,
  handleCursor,
  resizeCorners,
  setPivotPreview,
  setRummageHot,
  startDragPlaceholder,
  updateLocalDragGhost,
  endDragPlaceholder,
  startResizeGhost,
  updateRotateGhost,
  updateResizeGhost,
  endResizeGhost,
  init as overlayInit,
} from '../../src/overlay.js'

const BBOX = { x: 100, y: 100, width: 200, height: 100 }

function makeOverlayDOM() {
  document.body.innerHTML = `
    <svg id="canvas">
      <defs></defs>
      <g id="selection_shared"></g>
      <g id="awareness"></g>
      <g id="selection_local"></g>
    </svg>
  `
}

// App.getRotation answers with a RESOLVED rotation — { deg, cx, cy } — so
// overlay.js never derives a pivot itself. `centre` defaults to the middle
// of BBOX; pass another to stand in for a pivot the user has moved.
function boot({ rotation = 0, centre = { cx: 200, cy: 150 }, pivot = { fx: 0.5, fy: 0.5 }, scale = 1 } = {}) {
  makeOverlayDOM()
  setPivotPreview(null, null)   // module state — clear anything a prior test left
  overlayInit({
    user:         { id: 'me', name: 'Me', color: '#5a7ea8', gradient: { c1: '#5a7ea8', c2: '#3a5e88', angle: 45 } },
    getViewScale: () => scale,
    getBBox:      (id) => (id === 'rect1' ? BBOX : null),
    getRotation:  (id) => (id === 'rect1' && rotation ? { deg: rotation, ...centre } : null),
    getPivot:     (id) => (id === 'rect1'
      ? { ...pivot, cx: BBOX.x + pivot.fx * BBOX.width, cy: BBOX.y + pivot.fy * BBOX.height }
      : null),
  }, document.getElementById('canvas'))
}

function enter(mode) {
  localSelectionChanged(['rect1'])
  setSelectionMode('rect1', mode)
}

const handles = () => document.querySelectorAll('#selection_local .handle')

beforeEach(() => boot())

describe('rotate handles are visually distinct from sel-resize handles', () => {
  test('four corner handles, one per corner, same positions as resize mode', () => {
    enter('sel-rotate-pivot')
    const hs = [...handles()]
    expect(hs).toHaveLength(4)
    expect(hs.map(h => h.getAttribute('data-corner'))).toEqual(['nw', 'ne', 'se', 'sw'])

    const corners = resizeCorners(BBOX)
    hs.forEach((h, i) => {
      const disc = h.querySelector('circle')
      expect(Number(disc.getAttribute('cx'))).toBe(corners[i].x)
      expect(Number(disc.getAttribute('cy'))).toBe(corners[i].y)
    })
  })

  test('rotate handles are round discs, resize handles are squares', () => {
    enter('sel-rotate-pivot')
    expect(document.querySelectorAll('#selection_local .handle circle')).toHaveLength(4)
    expect(document.querySelectorAll('#selection_local rect.handle')).toHaveLength(0)

    enter('sel-resize')
    expect(document.querySelectorAll('#selection_local rect.handle')).toHaveLength(4)
    expect(document.querySelectorAll('#selection_local .handle circle')).toHaveLength(0)
  })

  test('each rotate handle carries the circular-arrow glyph — the cue that says "spin"', () => {
    enter('sel-rotate-pivot')
    for (const h of handles()) {
      expect(h.querySelectorAll('.rotateGlyph').length).toBeGreaterThan(0)
    }
    enter('sel-resize')
    expect(document.querySelectorAll('#selection_local .rotateGlyph')).toHaveLength(0)
  })

  test('the handle class is what canvas.js and the CSS cursor hang off', () => {
    enter('sel-rotate-pivot')
    for (const h of handles()) expect(h.classList.contains('rotateHandle')).toBe(true)
  })

  // 'sel-rotate' is the fixed-pivot variant (toys); 'sel-rotate-pivot' the
  // one whose pivot the user can place (rects). They share every bit of
  // rotate furniture; the placeable variant just adds the pivot handle.
  test('the two rotate modes draw identical corner handles and ring', () => {
    const furniture = () => [...document.querySelectorAll('#selection_local .handle, #selection_local .selRing')]
      .map(n => n.outerHTML).join('')
    enter('sel-rotate')
    const fixed = furniture()
    enter('sel-rotate-pivot')
    expect(furniture()).toBe(fixed)
  })

  test('only the placeable variant adds a pivot handle on top', () => {
    enter('sel-rotate')
    expect(document.querySelectorAll('#selection_local .pivotHandle')).toHaveLength(0)
    enter('sel-rotate-pivot')
    expect(document.querySelectorAll('#selection_local .pivotHandle')).toHaveLength(1)
  })
})

describe('corner handle grab areas', () => {
  // canvas.js dispatches a press by the [data-handle] element under it, so a
  // handle's grab area is just the invisible .handleHit square drawn with it.
  const hitAt = (corner) => document.querySelector(`#selection_local .handleHit[data-handle="resize"][data-corner="${corner}"]`)

  test('reach HANDLE_SIZE / 2 + HANDLE_HIT_PAD (12) screen px either side of the corner, at any zoom', () => {
    const [, , se] = resizeCorners(BBOX)
    for (const scale of [1, 4]) {
      boot({ scale }); enter('sel-resize')
      const hit = hitAt('se')
      expect(Number(hit.getAttribute('width'))).toBe(24 / scale)
      expect(Number(hit.getAttribute('x')) + 12 / scale).toBe(se.x)
      expect(Number(hit.getAttribute('y')) + 12 / scale).toBe(se.y)
    }
  })

  test('turn with a rotated shape, inside its rotated furniture group', () => {
    boot({ rotation: 90 }); enter('sel-resize')
    expect(hitAt('nw').closest('[transform]').getAttribute('transform')).toBe('rotate(90 200 150)')
  })
})

describe('a rotated element’s furniture rides its rotation', () => {
  test('no transform at all when the element is unrotated — no extra node for the common case', () => {
    enter('sel-rotate-pivot')
    expect(document.querySelectorAll('#selection_local g[transform]')).toHaveLength(0)
  })

  test('ring and handles sit in one group turned about the element centre', () => {
    boot({ rotation: 30 })
    enter('sel-rotate-pivot')
    const groups = [...document.querySelectorAll('#selection_local g[transform]')]
    expect(groups).toHaveLength(1)
    // centre of BBOX: (200, 150)
    expect(groups[0].getAttribute('transform')).toBe('rotate(30 200 150)')
    expect(groups[0].querySelectorAll('.handle')).toHaveLength(4)
    expect(groups[0].querySelectorAll('.selRing')).toHaveLength(1)
  })

  test('the plain selection ring rotates too, so it hugs the shape rather than its bounds', () => {
    boot({ rotation: 45 })
    localSelectionChanged(['rect1'])
    const group = document.querySelector('#selection_local g[transform]')
    expect(group.getAttribute('transform')).toBe('rotate(45 200 150)')
    expect(group.querySelectorAll('.selRing')).toHaveLength(1)
  })

  test('the furniture turns about the pivot App reports, not the bbox middle', () => {
    // Stands in for a user-placed pivot on the NW corner of BBOX.
    boot({ rotation: 30, centre: { cx: 100, cy: 100 } })
    enter('sel-rotate-pivot')
    expect(document.querySelector('#selection_local g[transform]').getAttribute('transform'))
      .toBe('rotate(30 100 100)')
  })

  test('resize mode on an already-rotated element rotates its handles as well', () => {
    boot({ rotation: 90 })
    enter('sel-resize')
    const group = document.querySelector('#selection_local g[transform]')
    expect(group.getAttribute('transform')).toBe('rotate(90 200 150)')
    expect(group.querySelectorAll('rect.handle')).toHaveLength(4)
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// Handle cursors. A handle is drawn turned with its shape, so the direction it
// drags along turns with it — the cursor is computed per render rather than
// pinned per corner in CSS.
// ─────────────────────────────────────────────────────────────────────────────

describe('handleCursor', () => {
  const CORNERS = ['nw', 'ne', 'se', 'sw']

  test('a resize corner shows the radius it stretches along', () => {
    for (const c of CORNERS) expect(handleCursor(c, 0, 'resize')).toBe(`${c}-resize`)
  })

  test('a rotate corner shows the tangent it travels along — the other diagonal', () => {
    expect(handleCursor('nw', 0, 'rotate')).toBe('ne-resize')
    expect(handleCursor('ne', 0, 'rotate')).toBe('nw-resize')
    expect(handleCursor('se', 0, 'rotate')).toBe('sw-resize')
    expect(handleCursor('sw', 0, 'rotate')).toBe('se-resize')
  })

  test('the tangent is always square to the radius, at any angle', () => {
    const idx = ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw']
    for (const deg of [0, 45, 90, 135, 180, 225, 270, 315]) {
      for (const c of CORNERS) {
        const r = idx.indexOf(handleCursor(c, deg, 'resize').replace('-resize', ''))
        const t = idx.indexOf(handleCursor(c, deg, 'rotate').replace('-resize', ''))
        expect(Math.abs(r - t) % 4).toBe(2)   // 90° apart, either way round
      }
    }
  })

  test('a quarter turn steps every cursor a quarter of the way round', () => {
    expect(handleCursor('nw', 90, 'resize')).toBe('ne-resize')
    expect(handleCursor('ne', 90, 'resize')).toBe('se-resize')
    expect(handleCursor('se', 90, 'resize')).toBe('sw-resize')
    expect(handleCursor('sw', 90, 'resize')).toBe('nw-resize')
  })

  test('a half turn puts each corner on the same axis it started on', () => {
    // nw-resize and se-resize name the same diagonal, so 180° reads identically.
    expect(handleCursor('nw', 180, 'resize')).toBe('se-resize')
    expect(handleCursor('se', 180, 'resize')).toBe('nw-resize')
  })

  test('a full turn comes back to where it started', () => {
    for (const c of CORNERS) {
      expect(handleCursor(c, 360, 'resize')).toBe(handleCursor(c, 0, 'resize'))
      expect(handleCursor(c, 360, 'rotate')).toBe(handleCursor(c, 0, 'rotate'))
    }
  })

  test('angles between steps round to the nearest 45°, which is as fine as cursors go', () => {
    expect(handleCursor('nw', 20, 'resize')).toBe('nw-resize')   // rounds to 0
    expect(handleCursor('nw', 25, 'resize')).toBe('n-resize')    // rounds to 45
  })

  test('a negative or over-turned angle still lands in range', () => {
    expect(handleCursor('nw', -90, 'resize')).toBe('sw-resize')
    expect(handleCursor('nw', 450, 'resize')).toBe('ne-resize')
  })

  test('an unknown corner or mode has no cursor to offer', () => {
    expect(handleCursor('r', 0, 'resize')).toBeNull()
    expect(handleCursor('nw', 0, 'spin')).toBeNull()
  })
})

describe('handles carry their cursor inline, so it can follow the rotation', () => {
  const cursors = () => Object.fromEntries(
    [...document.querySelectorAll('#selection_local .handle')]
      .map(h => [h.getAttribute('data-corner'), h.style.cursor]))

  test('resize handles on an unrotated shape read like any resize handle', () => {
    boot()
    enter('sel-resize')
    expect(cursors()).toEqual({ nw: 'nw-resize', ne: 'ne-resize', se: 'se-resize', sw: 'sw-resize' })
  })

  test('rotate handles on an unrotated shape sit square to those', () => {
    boot()
    enter('sel-rotate-pivot')
    expect(cursors()).toEqual({ nw: 'ne-resize', ne: 'nw-resize', se: 'sw-resize', sw: 'se-resize' })
  })

  test('a turned shape turns its resize cursors with it', () => {
    boot({ rotation: 90 })
    enter('sel-resize')
    // At 90° the handle still labelled nw is drawn at the north-east position.
    expect(cursors()).toEqual({ nw: 'ne-resize', ne: 'se-resize', se: 'sw-resize', sw: 'nw-resize' })
  })

  test('a turned shape turns its rotate cursors with it', () => {
    boot({ rotation: 90 })
    enter('sel-rotate-pivot')
    expect(cursors()).toEqual({ nw: 'se-resize', ne: 'ne-resize', se: 'nw-resize', sw: 'sw-resize' })
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// The pivot handle. A centre dot plus eight radiating lines in four
// symmetric pairs, one pair per quadrant. A whole quadrant's pair fades
// together as the pivot nears the edge that quadrant leans toward — which is
// what lets it share the corners with the rotate handles instead of pushing
// them out of the way.
// ─────────────────────────────────────────────────────────────────────────────

const pivotRays = () => document.querySelectorAll('#selection_local .pivotHandle line')
// .pivotGlyph, not just any circle: the handle also carries an invisible
// hit-target circle (for the hover cursor) at the same coordinates.
const pivotDot  = () => document.querySelector('#selection_local .pivotHandle circle.pivotGlyph')

describe('the pivot handle', () => {
  test('is drawn in sel-rotate-pivot and nowhere else', () => {
    boot(); enter('sel-rotate-pivot')
    expect(document.querySelectorAll('#selection_local .pivotHandle')).toHaveLength(1)

    enter('sel-rotate')
    expect(document.querySelectorAll('#selection_local .pivotHandle')).toHaveLength(0)
    enter('sel-resize')
    expect(document.querySelectorAll('#selection_local .pivotHandle')).toHaveLength(0)
  })

  test('sits at the pivot point App reports', () => {
    boot({ pivot: { fx: 0, fy: 1 } }); enter('sel-rotate-pivot')
    expect(Number(pivotDot().getAttribute('cx'))).toBe(BBOX.x)
    expect(Number(pivotDot().getAttribute('cy'))).toBe(BBOX.y + BBOX.height)
  })

  test('shows all eight rays at the centre', () => {
    boot(); enter('sel-rotate-pivot')
    expect(pivotRays()).toHaveLength(8)
  })

  test('drops the two left-quadrant pairs at the left edge, keeping both right pairs', () => {
    boot({ pivot: { fx: 0, fy: 0.5 } }); enter('sel-rotate-pivot')
    expect(pivotRays()).toHaveLength(4)
  })

  test('keeps only the one pair pointing into the shape at a corner', () => {
    boot({ pivot: { fx: 0, fy: 0 } }); enter('sel-rotate-pivot')
    expect(pivotRays()).toHaveLength(2)
  })

  test('a faded ray is drawn at reduced opacity, not simply dropped', () => {
    boot({ pivot: { fx: 0.25, fy: 0.5 } }); enter('sel-rotate-pivot')
    const opacities = [...pivotRays()].map(r => Number(r.getAttribute('opacity')))
    expect(opacities).toContain(0.5)
    expect(opacities.filter(o => o === 1).length).toBeGreaterThan(0)
  })

  test('no ray reaches a corner’s rotate handle once the pivot is parked on it', () => {
    // The collision this design exists to avoid: measure every ray endpoint
    // against the rotate handle nearest the pivot.
    boot({ pivot: { fx: 0, fy: 0 } }); enter('sel-rotate-pivot')
    const [nw] = resizeCorners(BBOX)
    for (const line of pivotRays()) {
      const d = Math.hypot(Number(line.getAttribute('x2')) - nw.x, Number(line.getAttribute('y2')) - nw.y)
      expect(d).toBeGreaterThan(12)   // the rotate handle's own grab radius
    }
  })

  test('rides the rotation with the rest of the furniture', () => {
    boot({ rotation: 30, pivot: { fx: 0, fy: 0 } }); enter('sel-rotate-pivot')
    const group = document.querySelector('#selection_local g[transform]')
    expect(group.querySelectorAll('.pivotHandle')).toHaveLength(1)
  })

  test('a drag preview moves the handle without touching the committed pivot', () => {
    boot(); enter('sel-rotate-pivot')
    expect(Number(pivotDot().getAttribute('cx'))).toBe(BBOX.x + BBOX.width / 2)

    setPivotPreview('rect1', { fx: 0, fy: 0 })
    expect(Number(pivotDot().getAttribute('cx'))).toBe(BBOX.x)
    expect(pivotRays()).toHaveLength(2)

    setPivotPreview(null, null)
    expect(Number(pivotDot().getAttribute('cx'))).toBe(BBOX.x + BBOX.width / 2)
  })

  test('carries an invisible circle giving it its grab radius, so hovering or pressing it works', () => {
    // The rays/dot opt out of pointer-events (see icons.js), and a <g> has no
    // paintable geometry of its own — without a painted, non-glyph shape here,
    // .pivotHandle's `cursor: crosshair` rule never has anything to hover,
    // and a press would never land on [data-handle="pivot"].
    boot({ pivot: { fx: 0, fy: 0 } }); enter('sel-rotate-pivot')
    const hit = document.querySelector('#selection_local .pivotHandle circle:not(.pivotGlyph)')
    expect(hit).not.toBeNull()
    expect(hit.getAttribute('fill')).toBe('transparent')
    expect(Number(hit.getAttribute('cx'))).toBe(BBOX.x)
    expect(Number(hit.getAttribute('cy'))).toBe(BBOX.y)
    expect(Number(hit.getAttribute('r'))).toBe(9 / 2 + 6)  // PIVOT_SIZE / 2 + HANDLE_HIT_PAD, at scale 1
  })

  test('is drawn after the rotate handles, so a pivot parked on a corner is the one pressed', () => {
    boot({ pivot: { fx: 0, fy: 0 } }); enter('sel-rotate-pivot')
    const pivot = document.querySelector('#selection_local .pivotHandle')
    for (const handle of document.querySelectorAll('#selection_local .rotateHandle')) {
      expect(handle.compareDocumentPosition(pivot) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    }
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// The sel-move drag ghost's dashed selection ring, on a rotated shape.
//
// The ghost itself is a <use href="#elId" transform="translate(dx,dy)">: the
// referenced element's own transform="rotate(deg cx cy)" (unmoved — it's
// still the committed DOM element) rotates it about its ORIGINAL center, and
// the outer translate then slides that already-rotated shape as a rigid
// body. The ring is a plain <rect> with no such element to inherit a
// transform from, so it has to be given the equivalent transform by hand.
// ─────────────────────────────────────────────────────────────────────────────

describe('drag ghost ring on a rotated shape', () => {
  const ring = () => document.querySelector('#selection_local .drag-ring')

  test('an unrotated shape’s ring carries no transform, as before', () => {
    boot({ rotation: 0 })
    startDragPlaceholder('rect1')
    updateLocalDragGhost('rect1', 10, -5)
    expect(ring().getAttribute('transform')).toBeNull()
    endDragPlaceholder('rect1')
  })

  test('a rotated shape’s ring picks up the same rotation, about the unshifted center, before any drag movement', () => {
    boot({ rotation: 90, centre: { cx: 200, cy: 150 } })
    startDragPlaceholder('rect1')
    updateLocalDragGhost('rect1', 0, 0)
    expect(ring().getAttribute('transform')).toBe('rotate(90 200 150)')
    endDragPlaceholder('rect1')
  })

  test('as the ghost is dragged, the ring’s rotation center shifts by the same (dx, dy) as the ghost’s own translate', () => {
    boot({ rotation: 90, centre: { cx: 200, cy: 150 } })
    startDragPlaceholder('rect1')
    updateLocalDragGhost('rect1', 15, -8)
    expect(ring().getAttribute('transform')).toBe('rotate(90 215 142)')
    endDragPlaceholder('rect1')
  })

  test('the ring’s own x/y/width/height are unaffected — only a transform is added on top', () => {
    boot({ rotation: 45, centre: { cx: 200, cy: 150 } })
    startDragPlaceholder('rect1')
    updateLocalDragGhost('rect1', 10, 10)
    const r = ring()
    // BBOX = {x:100,y:100,width:200,height:100}; PAD is overlay.js's own
    // constant (6) — same geometry math as the unrotated case, dx/dy baked
    // straight into position exactly as it always has been.
    expect(r.getAttribute('x')).toBe(String(100 + 10 - 6))
    expect(r.getAttribute('y')).toBe(String(100 + 10 - 6))
    expect(r.getAttribute('width')).toBe(String(200 + 12))
    expect(r.getAttribute('height')).toBe(String(100 + 12))
    endDragPlaceholder('rect1')
  })

  test('ending the drag leaves no stale ring behind', () => {
    boot({ rotation: 30 })
    startDragPlaceholder('rect1')
    updateLocalDragGhost('rect1', 5, 5)
    endDragPlaceholder('rect1')
    expect(ring()).toBeNull()
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// updateRotateGhost — the live-drag ghost's own rotation, shared by every
// rotatable layer's resize/rotate ghost pair (_resizeGhosts). Reads/writes
// data-rotate directly and resolves the transform via layer_drawing.js's
// resolveRotation called WITH an explicit geom, which is pure
// attribute-plus-arithmetic with zero dependency on the ghost's tagName —
// true of a cloned <rect> (drawing) exactly as much as a cloned <g> wrapping
// an <svg> (toys). This pins that generality directly, for both shapes,
// rather than relying only on drawing-rotate-mode/toy-rotate-mode's
// integration coverage of the gesture that drives it.
// ─────────────────────────────────────────────────────────────────────────────

describe('updateRotateGhost', () => {
  const SVGNS = 'http://www.w3.org/2000/svg'
  const GEO = { x: 100, y: 100, width: 200, height: 100 }   // centre (200, 150)

  function bootWithLiveEl(liveEl) {
    document.body.innerHTML = `
      <svg id="canvas">
        <defs></defs>
        <g id="selection_shared"></g>
        <g id="awareness"></g>
        <g id="selection_local"></g>
      </svg>
    `
    document.getElementById('canvas').appendChild(liveEl)
    setPivotPreview(null, null)
    const id = liveEl.getAttribute('data-id')
    // id-aware, not a blanket () => GEO: SelectionModeLocal is overlay.js module
    // state that outlives any one test (earlier describe blocks in this file
    // leave a 'rect1' entry behind), so a fake that answered for EVERY id
    // would render an extra, geometry-less ghost/ring for that leftover
    // entry too — and .selRing would then match two elements, not one.
    overlayInit({
      user:         { id: 'me', name: 'Me', color: '#5a7ea8', gradient: { c1: '#5a7ea8', c2: '#3a5e88', angle: 45 } },
      getViewScale: () => 1,
      getBBox:      (i) => (i === id ? GEO : null),
      getRotation:  () => null,
    }, document.getElementById('canvas'))
  }

  const liveGhost = () => document.querySelector('#selection_local [opacity="0.85"]')

  test('a drawing-layer rect ghost rotates about the explicit geom’s centre', () => {
    const rect = document.createElementNS(SVGNS, 'rect')
    rect.setAttribute('data-id', 'shape1')
    Object.entries(GEO).forEach(([k, v]) => rect.setAttribute(k, v))
    bootWithLiveEl(rect)

    startResizeGhost('shape1')
    updateRotateGhost('shape1', 90, GEO)

    const ghost = liveGhost()
    expect(ghost.tagName).toBe('rect')
    expect(ghost.getAttribute('data-rotate')).toBe('90')
    expect(ghost.getAttribute('transform')).toBe('rotate(90 200 150)')
    endResizeGhost('shape1')
  })

  test('a toy ghost turns its .tt_rotor about the centre of its own viewBox', () => {
    const g = document.createElementNS(SVGNS, 'g')
    g.setAttribute('data-id', 'toy1')
    g.setAttribute('data-module', 'toys')
    const svg = document.createElementNS(SVGNS, 'svg')
    Object.entries(GEO).forEach(([k, v]) => svg.setAttribute(k, v))
    svg.setAttribute('viewBox', `0 0 ${GEO.width} ${GEO.height}`)
    const rotor = document.createElementNS(SVGNS, 'g')
    rotor.setAttribute('class', 'tt_rotor')
    svg.appendChild(rotor)
    g.appendChild(svg)
    bootWithLiveEl(g)

    startResizeGhost('toy1')
    updateRotateGhost('toy1', 90, GEO)

    const ghost = liveGhost()
    expect(ghost.tagName).toBe('g')
    expect(ghost.getAttribute('data-rotate')).toBe('90')
    expect(ghost.hasAttribute('transform')).toBe(false)
    expect(ghost.querySelector(':scope > svg > .tt_rotor').getAttribute('transform')).toBe('rotate(90 100 50)')
    expect(rotor.hasAttribute('transform')).toBe(false)   // the live toy waits for the commit
    endResizeGhost('toy1')
  })

  test('a rotated toy\'s resize ghost re-pivots its .tt_rotor on the size being previewed', () => {
    const g = document.createElementNS(SVGNS, 'g')
    g.setAttribute('data-id', 'toy1')
    g.setAttribute('data-module', 'toys')
    g.setAttribute('data-rotate', '90')
    const svg = document.createElementNS(SVGNS, 'svg')
    Object.entries(GEO).forEach(([k, v]) => svg.setAttribute(k, v))
    svg.setAttribute('viewBox', `0 0 ${GEO.width} ${GEO.height}`)
    const rotor = document.createElementNS(SVGNS, 'g')
    rotor.setAttribute('class', 'tt_rotor')
    rotor.setAttribute('transform', 'rotate(90 100 50)')
    svg.appendChild(rotor)
    // A tt_wh_follow_resize part makes the toy reflow, so its viewBox tracks the new size.
    const bg = document.createElementNS(SVGNS, 'rect')
    bg.setAttribute('class', 'toy1__tt_wh_follow_resize')
    svg.appendChild(bg)
    g.appendChild(svg)
    bootWithLiveEl(g)

    startResizeGhost('toy1')
    updateResizeGhost('toy1', 100, 100, 300, 200)

    expect(liveGhost().querySelector(':scope > svg > .tt_rotor').getAttribute('transform')).toBe('rotate(90 150 100)')
    endResizeGhost('toy1')
  })

  test('a resize ghost moves tt_xy_follow_resize parts the way applyResize does', () => {
    const g = document.createElementNS(SVGNS, 'g')
    g.setAttribute('data-id', 'toy1')
    g.setAttribute('data-module', 'toys')
    const svg = document.createElementNS(SVGNS, 'svg')
    Object.entries(GEO).forEach(([k, v]) => svg.setAttribute(k, v))
    svg.setAttribute('viewBox', `0 0 ${GEO.width} ${GEO.height}`)
    const dot = document.createElementNS(SVGNS, 'circle')
    dot.setAttribute('class', 'toy1__tt_xy_follow_resize')
    dot.setAttribute('cx', '100')
    dot.setAttribute('cy', '40')
    dot.setAttribute('r', '10')
    svg.appendChild(dot)
    g.appendChild(svg)
    bootWithLiveEl(g)

    startResizeGhost('toy1')
    updateResizeGhost('toy1', 100, 100, 300, 200)
    updateResizeGhost('toy1', 100, 100, 400, 300)

    const ghostDot = liveGhost().querySelector('circle')
    expect(ghostDot.getAttribute('cx')).toBe('200')
    expect(ghostDot.getAttribute('cy')).toBe('120')
    expect(ghostDot.getAttribute('r')).toBe('10')
    expect(liveGhost().querySelector('svg').getAttribute('viewBox')).toBe('0 0 400 300')
    expect(dot.getAttribute('cx')).toBe('100')   // the live toy waits for the commit
    endResizeGhost('toy1')
  })

  test('a negative/over-turned angle is normalized before it is stored', () => {
    const rect = document.createElementNS(SVGNS, 'rect')
    rect.setAttribute('data-id', 'shape1')
    Object.entries(GEO).forEach(([k, v]) => rect.setAttribute(k, v))
    bootWithLiveEl(rect)

    startResizeGhost('shape1')
    updateRotateGhost('shape1', -30, GEO)
    expect(liveGhost().getAttribute('data-rotate')).toBe('330')
    endResizeGhost('shape1')
  })

  test('a rotation of 0 leaves the ghost with no transform', () => {
    const rect = document.createElementNS(SVGNS, 'rect')
    rect.setAttribute('data-id', 'shape1')
    Object.entries(GEO).forEach(([k, v]) => rect.setAttribute(k, v))
    bootWithLiveEl(rect)

    startResizeGhost('shape1')
    updateRotateGhost('shape1', 0, GEO)
    expect(liveGhost().getAttribute('transform')).toBeNull()
    endResizeGhost('shape1')
  })

  test('the ghost’s ring tracks the same rotation, on the geom the gesture is previewing', () => {
    const rect = document.createElementNS(SVGNS, 'rect')
    rect.setAttribute('data-id', 'shape1')
    Object.entries(GEO).forEach(([k, v]) => rect.setAttribute(k, v))
    bootWithLiveEl(rect)

    startResizeGhost('shape1')
    updateRotateGhost('shape1', 45, GEO)

    const ring = document.querySelector('#selection_local .selRing')
    expect(ring.getAttribute('transform')).toBe('rotate(45 200 150)')
    endResizeGhost('shape1')
  })
})

describe("'sel-rummage' stitched border", () => {
  const ring = () => document.querySelector('#selection_local .rummageRing')

  test('two dashed strokes over one outline, no plain ring or handles, flat color without a player gradient', () => {
    enter('sel-rummage')
    const [uprights, bar] = ring().querySelectorAll('rect')
    expect(uprights.getAttribute('stroke-dasharray')).toBe('2.5 12 2.5 18')
    expect(uprights.getAttribute('stroke-width')).toBe('6.5')
    expect(bar.getAttribute('stroke-dasharray')).toBe('12 23')
    expect(bar.getAttribute('stroke-dashoffset')).toBe('-2.5')
    expect(bar.getAttribute('stroke-width')).toBe('3')
    for (const r of [uprights, bar]) {
      expect(r.getAttribute('x')).toBe(String(BBOX.x - 5))
      expect(r.getAttribute('width')).toBe(String(BBOX.width + 10))
      expect(r.getAttribute('stroke')).toBe('#5a7ea8')
    }
    expect(document.querySelectorAll('#selection_local .selRing, #selection_local .handle')).toHaveLength(0)
  })

  test('everything outside the border is dimmed at 0.2, and the dim is the exit target', () => {
    enter('sel-rummage')
    const dim = ring().querySelector('.rummageDim')
    expect(dim.getAttribute('fill-opacity')).toBe('0.2')
    expect(dim.getAttribute('fill-rule')).toBe('evenodd')
    expect(dim.getAttribute('data-handle')).toBe('rummage-exit')
    // The hole is the border's own outline.
    expect(dim.getAttribute('d')).toContain(`M ${BBOX.x - 5 + 10} ${BBOX.y - 5}`)
    expect(dim.compareDocumentPosition(ring().querySelector('.rummageUprights')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  test('the dim carries a fine diagonal-line pattern that takes no pointer events', () => {
    enter('sel-rummage')
    const hatch = ring().querySelector('.rummageHatch')
    expect(hatch.getAttribute('fill')).toBe('url(#rummage-hatch)')
    expect(hatch.getAttribute('d')).toBe(ring().querySelector('.rummageDim').getAttribute('d'))
    const pattern = ring().querySelector('pattern#rummage-hatch')
    expect(pattern.getAttribute('patternTransform')).toBe('rotate(45)')
    expect(pattern.getAttribute('width')).toBe('6')
    expect(pattern.querySelector('line').getAttribute('stroke-width')).toBe('1')
  })

  test('the hatch lights up while a dragged toy is outside, and dims again after', () => {
    enter('sel-rummage')
    const hatch = () => ring().querySelector('.rummageHatch')
    expect(hatch().getAttribute('opacity')).toBe('0.15')
    setRummageHot(true)
    expect(hatch().classList.contains('hot')).toBe(true)
    expect(hatch().getAttribute('opacity')).toBe('0.45')
    setRummageHot(false)
    expect(hatch().getAttribute('opacity')).toBe('0.15')
  })

  test('lengths scale with the view so the stitching stays the same size on screen', () => {
    boot({ scale: 2 })
    enter('sel-rummage')
    const [uprights, bar] = ring().querySelectorAll('rect')
    expect(uprights.getAttribute('stroke-dasharray')).toBe('1.25 6 1.25 9')
    expect(bar.getAttribute('stroke-dasharray')).toBe('6 11.5')
    expect(bar.getAttribute('stroke-dashoffset')).toBe('-1.25')
  })

  test('turns with a rotated element, and leaving the mode clears it', () => {
    boot({ rotation: 30 })
    enter('sel-rummage')
    expect(ring().closest('g[transform]').getAttribute('transform')).toBe('rotate(30 200 150)')
    setSelectionMode('rect1', 'sel-rotate')
    expect(ring()).toBeNull()
  })
})
