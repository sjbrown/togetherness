/**
 * tests/unit/canvas-select.test.js
 *
 * Unit tests for the Select tool's two interaction modes:
 *   - Pan mode (default): empty-canvas drag pans the view
 *   - Multi-select mode: empty-canvas drag draws a rubber-band selection box
 *
 * Also covers:
 *   - Cursor updates via data-select-mode attribute and shift-key tracking
 *   - Shift-click routing (toggle selection via pointer events, not click events)
 *   - Multi-element drag gesture routing
 *   - Regression: App.select() must not clobber ToolMode.params
 */

// @vitest-environment jsdom
import { describe, test, expect, beforeEach, vi } from 'vitest'
import { init, setTool, setParams, resetView, ToolMode, cancelGesture } from '../../src/canvas.js'

// ── DOM setup ────────────────────────────────────────────────────────────────

function makeDOM() {
  document.body.innerHTML = `
    <div id="stage">
      <svg id="canvas">
        <g id="background-layer"></g>
        <g id="boun_pos-layer"></g>
        <g id="toys-layer"></g>
        <g id="drawing-layer"></g>
        <g id="selection_shared"></g>
        <g id="awareness"></g>
        <g id="selection_local"></g>
      </svg>
      <div id="draw-preview"></div>
      <div id="select-preview"></div>
    </div>
  `
  // jsdom doesn't implement pointer capture — stub it so canvas.js doesn't throw
  const stage = document.getElementById('stage')
  stage.setPointerCapture   = () => {}
  stage.releasePointerCapture = () => {}
}

// ── App bus stub ──────────────────────────────────────────────────────────────

function makeApp(overrides = {}) {
  return {
    getActiveLayer:    () => 'drawing',
    getAnchor:         () => ({ x: 0, y: 0 }),
    getBBox:           () => null,
    getMyColor:        () => '#aaa',
    getMyGradient:     () => ({ c1: '#aaa', c2: '#bbb', angle: 0 }),
    getViewScale:      () => 1,
    getSelectedIds:    () => [],
    select:            () => {},
    startDrag:         () => {},
    cancelMove:        () => {},
    commitMove:        () => {},
    move:              () => {},
    onViewReset:       () => {},
    broadcastPing:     () => {},
    attentionActive:   () => false,
    attentionDismissAt: () => false,
    requestContextMenu: () => {},
    getBoxCandidates:   () => [],
    broadcastCandidates: () => {},
    clearBoxCandidates: () => {},
    showDragBox:        () => {},
    hideDragBox:        () => {},
    commitMultiSelect:  () => {},
    toggleSelection:    () => {},
    startMultiDrag:     () => {},
    reassertClaim:      () => {},
    moveMulti:          () => {},
    commitMultiMove:    () => {},
    cancelMultiMove:    () => {},
    getResizeModeId:    () => null,
    getRummageModeId:   () => null,
    // Bowstring handle (layer_delight.js) — canvas.js offers every select-tool
    // pointerdown to it before ordinary hit-testing. Declining by default
    // keeps these tests exercising the normal select/move/resize paths.
    fireGroupAction:    () => false,
    startBowstring:     () => false,
    moveBowstring:      () => {},
    endBowstring:       () => {},
    nextSelectionMode:  () => {},
    startResize:        () => {},
    resize:             () => {},
    commitResize:       () => {},
    cancelResize:       () => {},
    getRotateModeId:    () => null,
    startRotate:        () => {},
    rotate:             () => {},
    commitRotate:       () => {},
    cancelRotate:       () => {},
    startPivotDrag:     () => {},
    movePivot:          () => {},
    commitPivot:        () => {},
    cancelPivot:        () => {},
    toyAddPress:        () => null,
    toyAddCancel:       () => {},
    ...overrides,
  }
}

// ── Pointer event factory ─────────────────────────────────────────────────────

let _pointerId = 0
function makePointerEvent(type, { clientX = 100, clientY = 100, target, shiftKey = false } = {}) {
  const stage = document.getElementById('stage')
  const ev = new PointerEvent(type, {
    bubbles: true, cancelable: true,
    clientX, clientY,
    shiftKey,
    pointerId: type === 'pointerdown' ? ++_pointerId : _pointerId,
  })
  // canvas.js calls e.target.closest — patch target
  Object.defineProperty(ev, 'target', { value: target ?? stage, writable: false })
  return ev
}

// ── beforeEach ────────────────────────────────────────────────────────────────

beforeEach(() => {
  makeDOM()
  resetView()
  _pointerId = 0
  // Reset ToolMode internal state between tests
  ToolMode._pointers.clear()
  ToolMode._gesture  = null
  ToolMode._moveRef  = null
  ToolMode._draft    = null
  ToolMode._startView = null
  ToolMode.tool      = 'select'
  ToolMode.params    = {}
  ToolMode._lastTap  = 0
  ToolMode._wasPinch = false
  ToolMode._tapCount = 0
  clearTimeout(ToolMode._tapTimer)
  ToolMode._tapTimer = null
})

// ── updateCursor via setTool / setParams ──────────────────────────────────────

describe('updateCursor — data-select-mode attribute', () => {
  test('select tool with multi=false sets data-select-mode="pan"', () => {
    init(makeApp(), document.getElementById('canvas'))
    setTool('select', { multi: false })
    const stage = document.getElementById('stage')
    expect(stage.dataset.tool).toBe('select')
    expect(stage.dataset.selectMode).toBe('pan')
  })

  test('select tool with multi=true sets data-select-mode="multi"', () => {
    init(makeApp(), document.getElementById('canvas'))
    setTool('select', { multi: true })
    const stage = document.getElementById('stage')
    expect(stage.dataset.selectMode).toBe('multi')
  })

  test('non-select tool removes data-select-mode', () => {
    init(makeApp(), document.getElementById('canvas'))
    setTool('select', { multi: true })
    setTool('rect', {})
    const stage = document.getElementById('stage')
    expect(stage.dataset.selectMode).toBeUndefined()
  })

  test('setParams with multi=true updates cursor immediately', () => {
    init(makeApp(), document.getElementById('canvas'))
    setTool('select', { multi: false })
    setParams({ multi: true })
    expect(document.getElementById('stage').dataset.selectMode).toBe('multi')
  })

  test('setParams with multi=false switches back to pan', () => {
    init(makeApp(), document.getElementById('canvas'))
    setTool('select', { multi: true })
    setParams({ multi: false })
    expect(document.getElementById('stage').dataset.selectMode).toBe('pan')
  })

  test('shift keydown overrides pan mode to multi cursor', () => {
    init(makeApp(), document.getElementById('canvas'))
    setTool('select', { multi: false })
    expect(document.getElementById('stage').dataset.selectMode).toBe('pan')

    window.dispatchEvent(new KeyboardEvent('keydown', { shiftKey: true }))
    expect(document.getElementById('stage').dataset.selectMode).toBe('multi')

    window.dispatchEvent(new KeyboardEvent('keyup', { shiftKey: false }))
    expect(document.getElementById('stage').dataset.selectMode).toBe('pan')
  })

  test('shift keydown has no effect when multi is already on', () => {
    init(makeApp(), document.getElementById('canvas'))
    setTool('select', { multi: true })
    window.dispatchEvent(new KeyboardEvent('keydown', { shiftKey: true }))
    expect(document.getElementById('stage').dataset.selectMode).toBe('multi')
    window.dispatchEvent(new KeyboardEvent('keyup', { shiftKey: false }))
    // multi param still true, so stays multi
    expect(document.getElementById('stage').dataset.selectMode).toBe('multi')
  })
})

// ── Gesture routing in onPointerDown ─────────────────────────────────────────

describe('onPointerDown gesture routing', () => {
  test('empty-canvas tap with multi=false → pan-or-deselect', () => {
    init(makeApp(), document.getElementById('canvas'))
    setTool('select', { multi: false })
    const stage = document.getElementById('stage')
    stage.dispatchEvent(makePointerEvent('pointerdown'))
    expect(ToolMode._gesture).toBe('pan-or-deselect')
  })

  test('empty-canvas tap with multi=true → box-select', () => {
    init(makeApp(), document.getElementById('canvas'))
    setTool('select', { multi: true })
    const stage = document.getElementById('stage')
    stage.dispatchEvent(makePointerEvent('pointerdown'))
    expect(ToolMode._gesture).toBe('box-select')
  })

  test('hitting an object always routes to move regardless of multi', () => {
    const app = makeApp({ getAnchor: () => ({ x: 50, y: 50 }) })
    init(app, document.getElementById('canvas'))
    setTool('select', { multi: true })

    // Fabricate an element that looks like a selectable object
    const layer = document.getElementById('drawing-layer')
    const el = document.createElement('rect')
    el.setAttribute('data-id', 'shape-abc')
    el.setAttribute('data-module', 'drawing')
    layer.appendChild(el)

    const stage = document.getElementById('stage')
    const ev = makePointerEvent('pointerdown', { target: el })
    stage.dispatchEvent(ev)
    expect(ToolMode._gesture).toBe('move')
  })
})

// ── box-select: no movement → deselect ────────────────────────────────────────

describe('box-select tap (no drag) deselects', () => {
  test('pointerup with no movement calls App.select(null)', () => {
    const calls = []
    const app   = makeApp({ select: (id) => calls.push(id) })
    init(app, document.getElementById('canvas'))
    setTool('select', { multi: true })

    const stage = document.getElementById('stage')
    stage.dispatchEvent(makePointerEvent('pointerdown', { clientX: 200, clientY: 200 }))
    expect(ToolMode._gesture).toBe('box-select')

    // pointerup at same position (no move)
    stage.dispatchEvent(makePointerEvent('pointerup', { clientX: 200, clientY: 200 }))
    expect(calls).toContain(null)
  })
})

// ── box-select: drag → commitMultiSelect ──────────────────────────────────────

describe('box-select drag calls commitMultiSelect', () => {
  test('pointerup after drag calls App.commitMultiSelect with canvas-space rect', () => {
    const committed = []
    const app = makeApp({ commitMultiSelect: (rect) => committed.push(rect) })
    init(app, document.getElementById('canvas'))
    setTool('select', { multi: true })

    const stage = document.getElementById('stage')
    stage.dispatchEvent(makePointerEvent('pointerdown', { clientX: 100, clientY: 100 }))
    stage.dispatchEvent(makePointerEvent('pointermove', { clientX: 200, clientY: 200 }))
    stage.dispatchEvent(makePointerEvent('pointerup',   { clientX: 200, clientY: 200 }))

    expect(committed).toHaveLength(1)
    const rect = committed[0]
    expect(rect).toHaveProperty('x')
    expect(rect).toHaveProperty('y')
    expect(rect).toHaveProperty('width')
    expect(rect).toHaveProperty('height')
    expect(rect).toHaveProperty('additive')
    // At scale=1 and view=(0,0): width = |200-100| / 1 = 100
    expect(rect.width).toBeCloseTo(100)
    expect(rect.height).toBeCloseTo(100)
    // Non-shift drag is not additive
    expect(rect.additive).toBe(false)
  })

  test('shift-drag passes additive:true to commitMultiSelect', () => {
    const committed = []
    const app = makeApp({ commitMultiSelect: (rect) => committed.push(rect) })
    init(app, document.getElementById('canvas'))
    setTool('select', { multi: false }) // shift alone should trigger box-select

    const stage = document.getElementById('stage')
    // shift held during pointerdown on empty canvas
    stage.dispatchEvent(makePointerEvent('pointerdown', { clientX: 100, clientY: 100, shiftKey: true }))
    expect(ToolMode._gesture).toBe('box-select')

    stage.dispatchEvent(makePointerEvent('pointermove', { clientX: 200, clientY: 200 }))
    stage.dispatchEvent(makePointerEvent('pointerup',   { clientX: 200, clientY: 200 }))

    expect(committed).toHaveLength(1)
    expect(committed[0].additive).toBe(true)
  })

  test('shift on empty canvas triggers box-select even when multi toggle is off', () => {
    init(makeApp(), document.getElementById('canvas'))
    setTool('select', { multi: false })

    const stage = document.getElementById('stage')
    stage.dispatchEvent(makePointerEvent('pointerdown', { clientX: 50, clientY: 50, shiftKey: true }))
    expect(ToolMode._gesture).toBe('box-select')
  })

  test('the select drag box is shown during the drag and hidden on pointerup', () => {
    const shown = [], hidden = []
    init(makeApp({
      showDragBox: (kind, ...rect) => shown.push([kind, ...rect]),
      hideDragBox: (kind) => hidden.push(kind),
    }), document.getElementById('canvas'))
    setTool('select', { multi: true })

    const stage = document.getElementById('stage')
    stage.dispatchEvent(makePointerEvent('pointerdown', { clientX: 50, clientY: 50 }))
    stage.dispatchEvent(makePointerEvent('pointermove', { clientX: 150, clientY: 150 }))
    expect(shown.at(-1)).toEqual(['select', 50, 50, 100, 100])

    stage.dispatchEvent(makePointerEvent('pointerup', { clientX: 150, clientY: 150 }))
    expect(hidden).toContain('select')
  })
})

// ── Regression: pan-or-deselect still works ───────────────────────────────────

describe('pan-or-deselect regression', () => {
  test('empty-canvas tap with multi=false still calls App.select(null)', () => {
    const calls = []
    const app   = makeApp({ select: (id) => calls.push(id) })
    init(app, document.getElementById('canvas'))
    setTool('select', { multi: false })

    const stage = document.getElementById('stage')
    stage.dispatchEvent(makePointerEvent('pointerdown', { clientX: 50, clientY: 50 }))
    stage.dispatchEvent(makePointerEvent('pointerup',   { clientX: 50, clientY: 50 }))
    expect(calls).toContain(null)
  })

  test('.dragging class is added during pan and removed on pointerup', () => {
    init(makeApp(), document.getElementById('canvas'))
    setTool('select', { multi: false })

    const stage = document.getElementById('stage')
    stage.dispatchEvent(makePointerEvent('pointerdown', { clientX: 50,  clientY: 50  }))
    stage.dispatchEvent(makePointerEvent('pointermove', { clientX: 100, clientY: 100 }))
    expect(stage.classList.contains('dragging')).toBe(true)

    stage.dispatchEvent(makePointerEvent('pointerup', { clientX: 100, clientY: 100 }))
    expect(stage.classList.contains('dragging')).toBe(false)
  })
})

// ── Regression: App.select must not reset ToolMode.params ─────────────────────
// Bug: App.select previously called Canvas.setTool('select') which overwrote
// ToolMode.params with _toolParams['select'] (which has multi:false by default),
// dropping the multi:true state set by the UI checkbox.
describe('App.select does not clobber ToolMode.params', () => {
  test('params.multi remains true after an object is tapped in multi mode', () => {
    init(makeApp(), document.getElementById('canvas'))
    setTool('select', { multi: true })

    // Confirm we start in multi mode
    expect(ToolMode.params.multi).toBe(true)
    expect(document.getElementById('stage').dataset.selectMode).toBe('multi')

    // Simulate what App.select does to ToolMode via setParams — it must NOT call setTool
    // The test verifies the invariant: setParams does not change params.multi
    setParams({ multi: true })  // re-applying same params (as a noop)
    expect(ToolMode.params.multi).toBe(true)

    // After setParams with a fresh object that still has multi:true, mode is preserved
    expect(document.getElementById('stage').dataset.selectMode).toBe('multi')
  })

  test('box-select gesture fires on empty-canvas drag even after tapping an object', () => {
    // This catches the exact regression: click toy → App.select resets multi →
    // next empty-canvas drag goes to pan-or-deselect instead of box-select.
    //
    // We simulate it by: set multi:true, do a 'move' gesture (toy tap), verify
    // that the next pointerdown on empty canvas still gives 'box-select'.
    init(makeApp(), document.getElementById('canvas'))
    setTool('select', { multi: true })

    const stage = document.getElementById('stage')

    // First: tap an object (gesture = move, then resolved to no-op)
    const layer = document.getElementById('drawing-layer')
    const el = document.createElement('rect')
    el.setAttribute('data-id', 'obj-1')
    el.setAttribute('data-module', 'drawing')
    layer.appendChild(el)

    const downOnObj = makePointerEvent('pointerdown', { clientX: 100, clientY: 100, target: el })
    stage.dispatchEvent(downOnObj)
    const upOnObj = makePointerEvent('pointerup', { clientX: 100, clientY: 100 })
    stage.dispatchEvent(upOnObj)

    // At this point App.select(hitId) would have been called. In the buggy version
    // that called Canvas.setTool('select', {}) which set multi:false.
    // Verify multi is still true:
    expect(ToolMode.params.multi).toBe(true)

    // Now try an empty-canvas drag — must give box-select, not pan-or-deselect
    const downEmpty = makePointerEvent('pointerdown', { clientX: 200, clientY: 200 })
    stage.dispatchEvent(downEmpty)
    expect(ToolMode._gesture).toBe('box-select')
  })
})


// ── Shift-click: no drag gesture started, toggleSelection called on pointerup ──

describe('shift-click does not start a move gesture', () => {
  test('shift-pointerdown on an object sets shift-tap gesture, not move', () => {
    init(makeApp(), document.getElementById('canvas'))
    setTool('select', { multi: false })

    const layer = document.getElementById('drawing-layer')
    const el = document.createElement('rect')
    el.setAttribute('data-id', 'shape-shift')
    el.setAttribute('data-module', 'drawing')
    layer.appendChild(el)

    const stage = document.getElementById('stage')
    stage.dispatchEvent(makePointerEvent('pointerdown', { target: el, shiftKey: true }))

    expect(ToolMode._gesture).toBe('shift-tap')
    expect(ToolMode._moveRef.id).toBe('shape-shift')
  })

  test('shift-tap pointerup calls App.toggleSelection with the hit id', () => {
    const toggled = []
    const app = makeApp({ toggleSelection: (id) => toggled.push(id) })
    init(app, document.getElementById('canvas'))
    setTool('select', { multi: false })

    const layer = document.getElementById('drawing-layer')
    const el = document.createElement('rect')
    el.setAttribute('data-id', 'shape-shift')
    el.setAttribute('data-module', 'drawing')
    layer.appendChild(el)

    const stage = document.getElementById('stage')
    stage.dispatchEvent(makePointerEvent('pointerdown', { target: el, shiftKey: true }))
    stage.dispatchEvent(makePointerEvent('pointerup'))

    expect(toggled).toEqual(['shape-shift'])
  })

  test('normal pointerdown on an object still starts move gesture', () => {
    init(makeApp(), document.getElementById('canvas'))
    setTool('select', { multi: false })

    const layer = document.getElementById('drawing-layer')
    const el = document.createElement('rect')
    el.setAttribute('data-id', 'shape-normal')
    el.setAttribute('data-module', 'drawing')
    layer.appendChild(el)

    const stage = document.getElementById('stage')
    stage.dispatchEvent(makePointerEvent('pointerdown', { target: el }))

    expect(ToolMode._gesture).toBe('move')
  })
})

// ── Multi-move gesture ─────────────────────────────────────────────────────────

describe('multi-move gesture', () => {
  test('pointerdown on a selected element in a multi-selection starts multi-move', () => {
    const multiDragStarted = []
    const app = makeApp({
      getSelectedIds: () => ['shape-a', 'shape-b'],
      startMultiDrag: (origin) => multiDragStarted.push(origin),
    })
    init(app, document.getElementById('canvas'))
    setTool('select', { multi: false })

    const layer = document.getElementById('drawing-layer')
    const el = document.createElement('rect')
    el.setAttribute('data-id', 'shape-a')
    el.setAttribute('data-module', 'drawing')
    layer.appendChild(el)

    const stage = document.getElementById('stage')
    stage.dispatchEvent(makePointerEvent('pointerdown', { target: el }))

    expect(ToolMode._gesture).toBe('multi-move')
    expect(multiDragStarted).toHaveLength(1)
    // leaderId must identify which element was under the pointer
    expect(multiDragStarted[0].leaderId).toBe('shape-a')
  })

  // Note: multi-drag claim defense (defending every element in the group,
  // not just the clicked one) now lives entirely inside App.startMultiDrag
  // itself, precisely so canvas.js doesn't need a separate call here that
  // could be forgotten by a future caller — see app.js and
  // soft-lock-e2e.test.js for that coverage.

  test('pointerdown on an element NOT in the multi-selection starts single move', () => {
    const app = makeApp({
      getSelectedIds: () => ['shape-a', 'shape-b'],
    })
    init(app, document.getElementById('canvas'))
    setTool('select', {})

    const layer = document.getElementById('drawing-layer')
    const el = document.createElement('rect')
    el.setAttribute('data-id', 'shape-c')  // not in selection
    el.setAttribute('data-module', 'drawing')
    layer.appendChild(el)

    const stage = document.getElementById('stage')
    stage.dispatchEvent(makePointerEvent('pointerdown', { target: el }))

    expect(ToolMode._gesture).toBe('move')
  })

  test('pointermove in multi-move calls App.moveMulti with canvas-space offsets', () => {
    const moves = []
    const app = makeApp({
      getSelectedIds: () => ['shape-a', 'shape-b'],
      startMultiDrag: () => {},
      moveMulti: (ddx, ddy) => moves.push({ ddx, ddy }),
    })
    init(app, document.getElementById('canvas'))
    setTool('select', {})

    const layer = document.getElementById('drawing-layer')
    const el = document.createElement('rect')
    el.setAttribute('data-id', 'shape-a')
    el.setAttribute('data-module', 'drawing')
    layer.appendChild(el)

    const stage = document.getElementById('stage')
    stage.dispatchEvent(makePointerEvent('pointerdown', { clientX: 100, clientY: 100, target: el }))
    stage.dispatchEvent(makePointerEvent('pointermove', { clientX: 150, clientY: 130 }))

    expect(moves).toHaveLength(1)
    // At scale=1: ddx = (150-100)/1 = 50, ddy = (130-100)/1 = 30
    expect(moves[0].ddx).toBeCloseTo(50)
    expect(moves[0].ddy).toBeCloseTo(30)
  })

  test('pointerup in multi-move calls App.commitMultiMove', () => {
    const committed = []
    const app = makeApp({
      getSelectedIds: () => ['shape-a', 'shape-b'],
      startMultiDrag: () => {},
      moveMulti: () => {},
      commitMultiMove: (ddx, ddy) => committed.push({ ddx, ddy }),
    })
    init(app, document.getElementById('canvas'))
    setTool('select', {})

    const layer = document.getElementById('drawing-layer')
    const el = document.createElement('rect')
    el.setAttribute('data-id', 'shape-a')
    el.setAttribute('data-module', 'drawing')
    layer.appendChild(el)

    const stage = document.getElementById('stage')
    stage.dispatchEvent(makePointerEvent('pointerdown', { clientX: 100, clientY: 100, target: el }))
    stage.dispatchEvent(makePointerEvent('pointermove', { clientX: 200, clientY: 200 }))
    stage.dispatchEvent(makePointerEvent('pointerup',   { clientX: 200, clientY: 200 }))

    expect(committed).toHaveLength(1)
    expect(committed[0].ddx).toBeCloseTo(100)
    expect(committed[0].ddy).toBeCloseTo(100)
  })

  test('pointerup with no movement calls cancelMultiMove not commitMultiMove', () => {
    const cancelled = []
    const committed = []
    const app = makeApp({
      getSelectedIds: () => ['shape-a', 'shape-b'],
      startMultiDrag: () => {},
      cancelMultiMove: () => cancelled.push(true),
      commitMultiMove: () => committed.push(true),
    })
    init(app, document.getElementById('canvas'))
    setTool('select', {})

    const layer = document.getElementById('drawing-layer')
    const el = document.createElement('rect')
    el.setAttribute('data-id', 'shape-a')
    el.setAttribute('data-module', 'drawing')
    layer.appendChild(el)

    const stage = document.getElementById('stage')
    stage.dispatchEvent(makePointerEvent('pointerdown', { clientX: 100, clientY: 100, target: el }))
    stage.dispatchEvent(makePointerEvent('pointerup',   { clientX: 100, clientY: 100 }))

    expect(cancelled).toHaveLength(1)
    expect(committed).toHaveLength(0)
  })
})

// ── Resize mode: reclick toggle + corner-drag gesture ──────────────────────────

function makeHitEl(id, module = 'drawing') {
  const layer = document.getElementById(`${module}-layer`)
  const el = document.createElement('rect')
  el.setAttribute('data-id', id)
  el.setAttribute('data-module', module)
  layer.appendChild(el)
  return el
}

describe('resize mode — reclick-to-toggle', () => {
  test('a plain tap (no movement) on the already-sole-selected element calls App.nextSelectionMode', () => {
    const entered = []
    const app = makeApp({
      getSelectedIds: () => ['shape-a'],
      nextSelectionMode: (id) => entered.push(id),
    })
    init(app, document.getElementById('canvas'))
    setTool('select', {})
    const el = makeHitEl('shape-a')

    vi.useFakeTimers()
    const stage = document.getElementById('stage')
    stage.dispatchEvent(makePointerEvent('pointerdown', { clientX: 100, clientY: 100, target: el }))
    stage.dispatchEvent(makePointerEvent('pointerup',   { clientX: 100, clientY: 100 }))

    // The step waits out the double-click window.
    expect(entered).toEqual([])
    vi.advanceTimersByTime(400)
    vi.useRealTimers()
    expect(entered).toEqual(['shape-a'])
  })

  test('a drag (movement) on the already-sole-selected element does NOT enter resize mode', () => {
    const entered = []
    const committed = []
    const app = makeApp({
      getSelectedIds: () => ['shape-a'],
      nextSelectionMode: (id) => entered.push(id),
      commitMove: (...args) => committed.push(args),
    })
    init(app, document.getElementById('canvas'))
    setTool('select', {})
    const el = makeHitEl('shape-a')

    const stage = document.getElementById('stage')
    stage.dispatchEvent(makePointerEvent('pointerdown', { clientX: 100, clientY: 100, target: el }))
    stage.dispatchEvent(makePointerEvent('pointermove', { clientX: 140, clientY: 140 }))
    stage.dispatchEvent(makePointerEvent('pointerup',   { clientX: 140, clientY: 140 }))

    expect(entered).toEqual([])
    expect(committed).toHaveLength(1)
  })

  test('a tap on an element that was NOT already the sole selection does not enter resize mode', () => {
    const entered = []
    const app = makeApp({
      getSelectedIds: () => [], // nothing selected yet — this click is the first select
      nextSelectionMode: (id) => entered.push(id),
    })
    init(app, document.getElementById('canvas'))
    setTool('select', {})
    const el = makeHitEl('shape-a')

    const stage = document.getElementById('stage')
    stage.dispatchEvent(makePointerEvent('pointerdown', { clientX: 100, clientY: 100, target: el }))
    stage.dispatchEvent(makePointerEvent('pointerup',   { clientX: 100, clientY: 100 }))

    expect(entered).toEqual([])
  })
})

describe('pivot drag gesture', () => {
  // A press on the [data-handle="pivot"] element starts its own gesture,
  // even where a rotate corner would also answer.
  const pivotApp = (overrides = {}) => makeApp({
    getRotateModeId: () => 'rect-1',
    ...overrides,
  })
  const onPivot = () => addHandle({ 'data-handle': 'pivot' })

  test('a press on the pivot handle starts a pivot drag, not a rotate', () => {
    const started = [], rotated = []
    const app = pivotApp({ startPivotDrag: (id) => started.push(id), startRotate: () => rotated.push(true) })
    init(app, document.getElementById('canvas'))
    setTool('select', {})

    document.getElementById('stage')
      .dispatchEvent(makePointerEvent('pointerdown', { clientX: 200, clientY: 200, target: onPivot() }))

    expect(ToolMode._gesture).toBe('pivot')
    expect(started).toEqual(['rect-1'])
    expect(rotated).toHaveLength(0)
  })

  test('pointermove reports the canvas-space point', () => {
    const moved = []
    const app = pivotApp({ movePivot: (id, x, y) => moved.push([id, x, y]) })
    init(app, document.getElementById('canvas'))
    setTool('select', {})

    const stage = document.getElementById('stage')
    stage.dispatchEvent(makePointerEvent('pointerdown', { clientX: 200, clientY: 200, target: onPivot() }))
    stage.dispatchEvent(makePointerEvent('pointermove', { clientX: 240, clientY: 260 }))

    expect(moved).toEqual([['rect-1', 240, 260]])
  })

  test('pointerup commits', () => {
    const committed = []
    const app = pivotApp({ commitPivot: (id, x, y) => committed.push([id, x, y]) })
    init(app, document.getElementById('canvas'))
    setTool('select', {})

    const stage = document.getElementById('stage')
    stage.dispatchEvent(makePointerEvent('pointerdown', { clientX: 200, clientY: 200, target: onPivot() }))
    stage.dispatchEvent(makePointerEvent('pointermove', { clientX: 240, clientY: 260 }))
    stage.dispatchEvent(makePointerEvent('pointerup',   { clientX: 240, clientY: 260 }))

    expect(committed).toEqual([['rect-1', 240, 260]])
  })

  test('a tap with no movement cancels rather than committing a no-op placement', () => {
    const committed = [], cancelled = []
    const app = pivotApp({ commitPivot: () => committed.push(true), cancelPivot: () => cancelled.push(true) })
    init(app, document.getElementById('canvas'))
    setTool('select', {})

    const stage = document.getElementById('stage')
    stage.dispatchEvent(makePointerEvent('pointerdown', { clientX: 200, clientY: 200, target: onPivot() }))
    stage.dispatchEvent(makePointerEvent('pointerup',   { clientX: 200, clientY: 200 }))

    expect(cancelled).toHaveLength(1)
    expect(committed).toHaveLength(0)
  })

  test('pointercancel mid-drag cancels', () => {
    const committed = [], cancelled = []
    const app = pivotApp({ commitPivot: () => committed.push(true), cancelPivot: () => cancelled.push(true) })
    init(app, document.getElementById('canvas'))
    setTool('select', {})

    const stage = document.getElementById('stage')
    stage.dispatchEvent(makePointerEvent('pointerdown',   { clientX: 200, clientY: 200, target: onPivot() }))
    stage.dispatchEvent(makePointerEvent('pointermove',   { clientX: 240, clientY: 260 }))
    stage.dispatchEvent(makePointerEvent('pointercancel', { clientX: 240, clientY: 260 }))

    expect(cancelled).toHaveLength(1)
    expect(committed).toHaveLength(0)
  })
})

describe('rotate mode — corner-drag gesture', () => {
  // Rotate reuses the resize gesture's shape end to end: the same corner
  // check ahead of ordinary hit-testing, the same start/move/commit/cancel
  // ordering. What differs is which App calls it routes to.
  const rotateApp = (overrides = {}) => makeApp({
    getRotateModeId: () => 'rect-1',
    ...overrides,
  })
  const onNE = () => addHandle({ 'data-handle': 'rotate', 'data-corner': 'ne' })

  test('pointerdown on a rotate handle starts a rotate gesture, not a resize', () => {
    const started = []
    const app = rotateApp({ startRotate: (id, corner) => started.push([id, corner]) })
    init(app, document.getElementById('canvas'))
    setTool('select', {})

    const stage = document.getElementById('stage')
    stage.dispatchEvent(makePointerEvent('pointerdown', { clientX: 300, clientY: 250, target: onNE() }))

    expect(ToolMode._gesture).toBe('rotate')
    expect(started).toEqual([['rect-1', 1]])
  })

  test('resize mode wins when both are somehow live — the modes are mutually exclusive upstream', () => {
    const resized = []
    const rotated = []
    const app = makeApp({
      getResizeModeId: () => 'rect-1',
      getRotateModeId: () => 'rect-1',
      startResize: () => resized.push(true),
      startRotate: () => rotated.push(true),
    })
    init(app, document.getElementById('canvas'))
    setTool('select', {})

    document.getElementById('stage')
      .dispatchEvent(makePointerEvent('pointerdown', { clientX: 300, clientY: 250, target: addHandle({ 'data-handle': 'resize', 'data-corner': 'se' }) }))

    expect(resized).toHaveLength(1)
    expect(rotated).toHaveLength(0)
  })

  test('pointermove during a rotate calls App.rotate with the raw canvas-space point', () => {
    const rotated = []
    const app = rotateApp({ rotate: (id, corner, x, y) => rotated.push([id, corner, x, y]) })
    init(app, document.getElementById('canvas'))
    setTool('select', {})

    const stage = document.getElementById('stage')
    stage.dispatchEvent(makePointerEvent('pointerdown', { clientX: 300, clientY: 250, target: onNE() }))
    stage.dispatchEvent(makePointerEvent('pointermove', { clientX: 340, clientY: 260 }))

    expect(rotated).toEqual([['rect-1', 1, 340, 260]])
  })

  test('pointerup after a rotate drag calls App.commitRotate', () => {
    const committed = []
    const app = rotateApp({ commitRotate: (id, corner, x, y) => committed.push([id, corner, x, y]) })
    init(app, document.getElementById('canvas'))
    setTool('select', {})

    const stage = document.getElementById('stage')
    stage.dispatchEvent(makePointerEvent('pointerdown', { clientX: 300, clientY: 250, target: onNE() }))
    stage.dispatchEvent(makePointerEvent('pointermove', { clientX: 340, clientY: 260 }))
    stage.dispatchEvent(makePointerEvent('pointerup',   { clientX: 340, clientY: 260 }))

    expect(committed).toEqual([['rect-1', 1, 340, 260]])
  })

  test('pointerup with no movement cancels the rotate instead of committing', () => {
    const committed = []
    const cancelled = []
    const app = rotateApp({
      commitRotate: () => committed.push(true),
      cancelRotate: () => cancelled.push(true),
    })
    init(app, document.getElementById('canvas'))
    setTool('select', {})

    const stage = document.getElementById('stage')
    stage.dispatchEvent(makePointerEvent('pointerdown', { clientX: 300, clientY: 250, target: onNE() }))
    stage.dispatchEvent(makePointerEvent('pointerup',   { clientX: 300, clientY: 250 }))

    expect(cancelled).toHaveLength(1)
    expect(committed).toHaveLength(0)
  })

  test('pointercancel mid-drag cancels rather than committing a half-finished turn', () => {
    const committed = []
    const cancelled = []
    const app = rotateApp({
      commitRotate: () => committed.push(true),
      cancelRotate: () => cancelled.push(true),
    })
    init(app, document.getElementById('canvas'))
    setTool('select', {})

    const stage = document.getElementById('stage')
    stage.dispatchEvent(makePointerEvent('pointerdown',   { clientX: 300, clientY: 250, target: onNE() }))
    stage.dispatchEvent(makePointerEvent('pointermove',   { clientX: 340, clientY: 260 }))
    stage.dispatchEvent(makePointerEvent('pointercancel', { clientX: 340, clientY: 260 }))

    expect(cancelled).toHaveLength(1)
    expect(committed).toHaveLength(0)
  })

  test('a pointerdown off every handle falls through to ordinary hit-testing', () => {
    const started = []
    const app = rotateApp({
      getSelectedIds:  () => ['rect-1'],
      startRotate:     () => started.push(true),
    })
    init(app, document.getElementById('canvas'))
    setTool('select', {})
    const el = makeHitEl('rect-1')

    document.getElementById('stage')
      .dispatchEvent(makePointerEvent('pointerdown', { clientX: 150, clientY: 150, target: el }))

    expect(started).toEqual([])
    expect(ToolMode._gesture).toBe('move')
  })
})

describe('resize mode — corner-drag gesture', () => {
  const onSW = () => addHandle({ 'data-handle': 'resize', 'data-corner': 'sw' })

  test('pointerdown on a corner handle of the resize-mode element starts a resize gesture', () => {
    const started = []
    const app = makeApp({
      getResizeModeId: () => 'tray-1',
      startResize: (id, corner) => started.push([id, corner]),
    })
    init(app, document.getElementById('canvas'))
    setTool('select', {})

    const stage = document.getElementById('stage')
    // A corner handle mostly sits outside the element, so no hit element
    // is needed: the handle check runs before ordinary hit-testing.
    stage.dispatchEvent(makePointerEvent('pointerdown', { clientX: 300, clientY: 250, target: onSW() }))

    expect(ToolMode._gesture).toBe('resize')
    expect(started).toEqual([['tray-1', 3]])
  })

  test('pointermove during a resize gesture calls App.resize with the corner and canvas-space point', () => {
    const resized = []
    const app = makeApp({
      getResizeModeId: () => 'tray-1',
      resize: (id, corner, x, y) => resized.push([id, corner, x, y]),
    })
    init(app, document.getElementById('canvas'))
    setTool('select', {})

    const stage = document.getElementById('stage')
    stage.dispatchEvent(makePointerEvent('pointerdown', { clientX: 300, clientY: 250, target: onSW() }))
    stage.dispatchEvent(makePointerEvent('pointermove', { clientX: 340, clientY: 260 }))

    expect(resized).toEqual([['tray-1', 3, 340, 260]])
  })

  test('pointerup after a resize drag calls App.commitResize', () => {
    const committed = []
    const app = makeApp({
      getResizeModeId: () => 'tray-1',
      commitResize: (id, corner, x, y) => committed.push([id, corner, x, y]),
    })
    init(app, document.getElementById('canvas'))
    setTool('select', {})

    const stage = document.getElementById('stage')
    stage.dispatchEvent(makePointerEvent('pointerdown', { clientX: 300, clientY: 250, target: onSW() }))
    stage.dispatchEvent(makePointerEvent('pointermove', { clientX: 340, clientY: 260 }))
    stage.dispatchEvent(makePointerEvent('pointerup',   { clientX: 340, clientY: 260 }))

    expect(committed).toEqual([['tray-1', 3, 340, 260]])
  })

  test('pointerup with no movement cancels the resize instead of committing', () => {
    const committed = []
    const cancelled = []
    const app = makeApp({
      getResizeModeId: () => 'tray-1',
      commitResize: () => committed.push(true),
      cancelResize:  () => cancelled.push(true),
    })
    init(app, document.getElementById('canvas'))
    setTool('select', {})

    const stage = document.getElementById('stage')
    stage.dispatchEvent(makePointerEvent('pointerdown', { clientX: 300, clientY: 250, target: onSW() }))
    stage.dispatchEvent(makePointerEvent('pointerup',   { clientX: 300, clientY: 250 }))

    expect(cancelled).toHaveLength(1)
    expect(committed).toHaveLength(0)
  })

  test('a pointerdown on the resize-mode element\u2019s body (off any corner) falls through to a normal move without touching the mode', () => {
    const exited  = []
    const entered = []
    const app = makeApp({
      getSelectedIds: () => ['tray-1'],
      getResizeModeId: () => 'tray-1',
      nextSelectionMode: (id) => entered.push(id),
    })
    init(app, document.getElementById('canvas'))
    setTool('select', {})
    const el = makeHitEl('tray-1')

    const stage = document.getElementById('stage')
    stage.dispatchEvent(makePointerEvent('pointerdown', { clientX: 100, clientY: 100, target: el }))

    // Dragging a resize-mode element by its body must leave its mode
    // untouched; neither call fires until pointerup decides whether
    // this was a drag or a plain tap.
    expect(exited).toEqual([])
    expect(entered).toEqual([])
    expect(ToolMode._gesture).toBe('move')
  })

  test('a plain tap (no movement) on the resize-mode element\u2019s body cycles its mode forward on pointerup, same as any other reclick', () => {
    const entered = []
    const app = makeApp({
      getSelectedIds: () => ['tray-1'],
      getResizeModeId: () => 'tray-1',
      nextSelectionMode: (id) => entered.push(id),
    })
    init(app, document.getElementById('canvas'))
    setTool('select', {})
    const el = makeHitEl('tray-1')

    vi.useFakeTimers()
    const stage = document.getElementById('stage')
    stage.dispatchEvent(makePointerEvent('pointerdown', { clientX: 100, clientY: 100, target: el }))
    stage.dispatchEvent(makePointerEvent('pointerup',   { clientX: 100, clientY: 100 }))

    // The step waits out the double-click window.
    expect(entered).toEqual([])
    vi.advanceTimersByTime(400)
    vi.useRealTimers()
    expect(entered).toEqual(['tray-1'])
  })

  test('a real drag (movement) starting on the resize-mode element\u2019s body commits a move and never cycles the mode', () => {
    const entered = []
    const committed = []
    const app = makeApp({
      getSelectedIds: () => ['tray-1'],
      getResizeModeId: () => 'tray-1',
      nextSelectionMode: (id) => entered.push(id),
      commitMove: (...args) => committed.push(args),
    })
    init(app, document.getElementById('canvas'))
    setTool('select', {})
    const el = makeHitEl('tray-1')

    const stage = document.getElementById('stage')
    stage.dispatchEvent(makePointerEvent('pointerdown', { clientX: 100, clientY: 100, target: el }))
    stage.dispatchEvent(makePointerEvent('pointermove', { clientX: 140, clientY: 140 }))
    stage.dispatchEvent(makePointerEvent('pointerup',   { clientX: 140, clientY: 140 }))

    expect(entered).toEqual([])
    expect(committed).toHaveLength(1)
  })
})

// ── Pinch gesture (mobile): should not trigger double-tap view reset ──

describe('Pinch gesture', () => {
  beforeEach(() => {
    makeDOM()
    _pointerId = 0
  })

  test('pinch (two-finger zoom) should not trigger view reset', () => {
    vi.useFakeTimers()
    const onViewResetCalls = []
    const app = makeApp({
      onViewReset: () => onViewResetCalls.push(true),
    })
    init(app, document.getElementById('canvas'))
    setTool('select', {})

    const stage = document.getElementById('stage')

    // Simulate pinch: two fingers down (distinct pointerIds, as real touch
    // hardware assigns — the shared-counter makePointerEvent() helper gives
    // pointerdown a fresh id each call).
    stage.dispatchEvent(makePointerEvent('pointerdown', { clientX: 100, clientY: 100 }))
    stage.dispatchEvent(makePointerEvent('pointerdown', { clientX: 200, clientY: 200 }))

    // Simulate pinch: fingers lift one at a time, a few ms apart — each
    // pointerup call below reuses the pointerId of the *last* pointerdown
    // unless we advance the counter, so dispatch against the actual ids.
    const [id1, id2] = [...ToolMode._pointers.keys()]
    stage.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, clientX: 100, clientY: 100, pointerId: id1 }))
    stage.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, clientX: 200, clientY: 200, pointerId: id2 }))

    vi.advanceTimersByTime(400)
    vi.useRealTimers()

    // View reset should NOT have been called
    expect(onViewResetCalls).toEqual([])
  })

  test('legitimate double-tap still triggers view reset', () => {
    vi.useFakeTimers()
    const onViewResetCalls = []
    const app = makeApp({
      onViewReset: () => onViewResetCalls.push(true),
    })
    init(app, document.getElementById('canvas'))
    setTool('select', {})

    const stage = document.getElementById('stage')

    // First tap
    stage.dispatchEvent(makePointerEvent('pointerdown', { clientX: 100, clientY: 100 }))
    stage.dispatchEvent(makePointerEvent('pointerup', { clientX: 100, clientY: 100 }))

    // Second tap (within 300ms)
    stage.dispatchEvent(makePointerEvent('pointerdown', { clientX: 100, clientY: 100 }))
    stage.dispatchEvent(makePointerEvent('pointerup', { clientX: 100, clientY: 100 }))

    // Reset only fires once the tap-counting window elapses without a third tap.
    vi.advanceTimersByTime(400)
    vi.useRealTimers()

    // View reset SHOULD have been called
    expect(onViewResetCalls).toEqual([true])
  })
})

describe('the pivot drag keeps its cursor while the pointer is captured', () => {
  test('#stage carries pivot-dragging for the duration of the drag, and not after', () => {
    const app = makeApp({ getRotateModeId: () => 'rect-1' })
    init(app, document.getElementById('canvas'))
    setTool('select', {})
    const stage = document.getElementById('stage')

    expect(stage.classList.contains('pivot-dragging')).toBe(false)
    stage.dispatchEvent(makePointerEvent('pointerdown', { clientX: 200, clientY: 200, target: addHandle({ 'data-handle': 'pivot' }) }))
    expect(stage.classList.contains('pivot-dragging')).toBe(true)
    stage.dispatchEvent(makePointerEvent('pointerup', { clientX: 240, clientY: 240 }))
    expect(stage.classList.contains('pivot-dragging')).toBe(false)
  })

  test('a rotate drag does not claim it', () => {
    const app = makeApp({ getRotateModeId: () => 'rect-1' })
    init(app, document.getElementById('canvas'))
    setTool('select', {})
    const stage = document.getElementById('stage')
    stage.dispatchEvent(makePointerEvent('pointerdown', { clientX: 200, clientY: 200, target: addHandle({ 'data-handle': 'rotate', 'data-corner': 'ne' }) }))
    expect(stage.classList.contains('pivot-dragging')).toBe(false)
  })
})

// ── #selection_local handles ──────────────────────────────────────────────────
// A press is routed by the [data-handle] element under it, never by where it
// lands geometrically.

// A handle in #selection_local, with an inner child as the press target, so
// the routing has to look up through closest().
function addHandle(attrs) {
  const handle = document.createElementNS('http://www.w3.org/2000/svg', 'g')
  for (const [k, v] of Object.entries(attrs)) handle.setAttribute(k, v)
  const inner = document.createElementNS('http://www.w3.org/2000/svg', 'rect')
  handle.appendChild(inner)
  document.getElementById('selection_local').appendChild(handle)
  return inner
}

describe('handle dispatch', () => {
  // [data-handle, data-corner, the App answers that put the selection in the
  //  handle's mode, the App call and arguments a press makes, the gesture]
  const CASES = [
    ['group-action', null, {},                                'fireGroupAction', [],                null],
    ['bowstring',    null, {},                                'startBowstring',  ['pointerdown'],   'bowstring'],
    ['pivot',        null, { getRotateModeId: () => 'el-1' }, 'startPivotDrag',  ['el-1'],          'pivot'],
    ['rotate',       'ne', { getRotateModeId: () => 'el-1' }, 'startRotate',     ['el-1', 1],       'rotate'],
    ['resize',       'sw', { getResizeModeId: () => 'el-1' }, 'startResize',     ['el-1', 3],       'resize'],
    ['resize',       'r',  { getResizeModeId: () => 'el-1' }, 'startResize',     ['el-1', 'r'],     'resize'],
  ]
  const press = (handle, corner, app) => {
    init(app, document.getElementById('canvas'))
    setTool('select', {})
    const target = addHandle({ 'data-handle': handle, ...(corner && { 'data-corner': corner }) })
    document.getElementById('stage').dispatchEvent(makePointerEvent('pointerdown', { target }))
  }
  const recording = (call, calls) => ({ [call]: (...args) => { calls.push(args.map(a => a?.type ?? a)); return true } })

  test.each(CASES)('a press on %s (corner %s) → App.%s', (handle, corner, mode, call, args, gesture) => {
    const calls = []
    press(handle, corner, makeApp({ ...mode, ...recording(call, calls) }))
    expect(calls).toEqual([args])
    expect(ToolMode._gesture).toBe(gesture)
  })

  test.each(CASES.filter(([, , mode]) => Object.keys(mode).length))(
    'a press on %s (corner %s) outside its mode does nothing', (handle, corner, mode, call) => {
      const calls = []
      press(handle, corner, makeApp(recording(call, calls)))
      expect(calls).toEqual([])
    })
})

describe('cancelGesture (Escape mid-gesture)', () => {
  const stage = () => document.getElementById('stage')

  test('does nothing, and says so, with no gesture in flight', () => {
    init(makeApp(), document.getElementById('canvas'))
    setTool('select', {})
    expect(cancelGesture()).toBe(false)
  })

  test('a drag in progress snaps back and its release commits nothing', () => {
    const app = makeApp({
      getSelectedIds: () => ['shape-a'],
      move: vi.fn(), cancelMove: vi.fn(), commitMove: vi.fn(),
      nextSelectionMode: vi.fn(), select: vi.fn(),
    })
    init(app, document.getElementById('canvas'))
    setTool('select', {})
    const el = makeHitEl('shape-a')

    stage().dispatchEvent(makePointerEvent('pointerdown', { clientX: 100, clientY: 100, target: el }))
    stage().dispatchEvent(makePointerEvent('pointermove', { clientX: 200, clientY: 100 }))
    expect(app.move).toHaveBeenCalled()
    app.move.mockClear()
    app.select.mockClear()

    expect(cancelGesture()).toBe(true)
    expect(app.cancelMove).toHaveBeenCalledTimes(1)
    expect(app.cancelMove).toHaveBeenCalledWith({ from: { x: 100, y: 100 }, x: 200, y: 100 })

    stage().dispatchEvent(makePointerEvent('pointermove', { clientX: 260, clientY: 100 }))
    stage().dispatchEvent(makePointerEvent('pointerup',   { clientX: 260, clientY: 100 }))
    expect(app.move).not.toHaveBeenCalled()
    expect(app.commitMove).not.toHaveBeenCalled()
    expect(app.cancelMove).toHaveBeenCalledTimes(1)
    expect(app.nextSelectionMode).not.toHaveBeenCalled()
    expect(app.select).not.toHaveBeenCalled()
    expect(ToolMode._gesture).toBeNull()
  })

  test('a toy-add press is cancelled and its release adds nothing', () => {
    const app = makeApp({ toyAddPress: () => 7, toyAddCancel: vi.fn(), commitToy: vi.fn(), updateAddCursor: () => {} })
    init(app, document.getElementById('canvas'))
    setTool('d6', {})

    stage().dispatchEvent(makePointerEvent('pointerdown', { clientX: 100, clientY: 100 }))
    expect(cancelGesture()).toBe(true)
    expect(app.toyAddCancel).toHaveBeenCalledWith(7)
    stage().dispatchEvent(makePointerEvent('pointerup', { clientX: 100, clientY: 100 }))
    expect(app.commitToy).not.toHaveBeenCalled()
  })

  test('a rubber band is dropped without changing the selection', () => {
    const app = makeApp({ commitMultiSelect: vi.fn(), select: vi.fn(), clearBoxCandidates: vi.fn() })
    init(app, document.getElementById('canvas'))
    setTool('select', { multi: true })

    stage().dispatchEvent(makePointerEvent('pointerdown', { clientX: 100, clientY: 100 }))
    stage().dispatchEvent(makePointerEvent('pointermove', { clientX: 200, clientY: 200 }))
    expect(cancelGesture()).toBe(true)
    expect(app.clearBoxCandidates).toHaveBeenCalled()
    stage().dispatchEvent(makePointerEvent('pointerup', { clientX: 200, clientY: 200 }))
    expect(app.commitMultiSelect).not.toHaveBeenCalled()
    expect(app.select).not.toHaveBeenCalled()
  })

  test('the cancelled release does not count toward a double-click', () => {
    vi.useFakeTimers()
    const app = makeApp({ getSelectedIds: () => ['shape-a'], onViewReset: vi.fn() })
    init(app, document.getElementById('canvas'))
    setTool('select', {})
    const el = makeHitEl('shape-a')

    stage().dispatchEvent(makePointerEvent('pointerdown', { clientX: 100, clientY: 100, target: el }))
    cancelGesture()
    stage().dispatchEvent(makePointerEvent('pointerup', { clientX: 100, clientY: 100 }))
    stage().dispatchEvent(makePointerEvent('pointerdown', { clientX: 300, clientY: 300 }))
    stage().dispatchEvent(makePointerEvent('pointerup',   { clientX: 300, clientY: 300 }))
    vi.advanceTimersByTime(400)
    expect(app.onViewReset).not.toHaveBeenCalled()
    vi.useRealTimers()
  })
})

describe('the pointer path handed to cancelMove', () => {
  const stage = () => document.getElementById('stage')

  test('a pointercancel after moving passes where the pointer pressed and is now', () => {
    const app = makeApp({ getSelectedIds: () => ['shape-a'], cancelMove: vi.fn() })
    init(app, document.getElementById('canvas'))
    setTool('select', {})
    const el = makeHitEl('shape-a')
    stage().dispatchEvent(makePointerEvent('pointerdown', { clientX: 100, clientY: 100, target: el }))
    stage().dispatchEvent(makePointerEvent('pointermove', { clientX: 150, clientY: 130 }))
    stage().dispatchEvent(makePointerEvent('pointercancel', { clientX: 160, clientY: 140 }))
    expect(app.cancelMove).toHaveBeenCalledWith({ from: { x: 100, y: 100 }, x: 160, y: 140 })
  })

  test('a tap passes none', () => {
    const app = makeApp({ getSelectedIds: () => ['shape-a'], cancelMove: vi.fn() })
    init(app, document.getElementById('canvas'))
    setTool('select', {})
    const el = makeHitEl('shape-a')
    stage().dispatchEvent(makePointerEvent('pointerdown', { clientX: 100, clientY: 100, target: el }))
    stage().dispatchEvent(makePointerEvent('pointerup', { clientX: 100, clientY: 100 }))
    expect(app.cancelMove).toHaveBeenCalledTimes(1)
    expect(app.cancelMove.mock.calls[0][0] ?? null).toBeNull()
  })
})

describe('rummage mode', () => {
  const dim = () => addHandle({ 'data-handle': 'rummage-exit' })
  // The container's clone in #rummage-layer, with one contained toy's ghost;
  // presses land on an inner node, so routing has to look up through closest().
  function ghostDom() {
    const NS = 'http://www.w3.org/2000/svg'
    const container = document.createElementNS(NS, 'g')
    container.setAttribute('data-rummage-container', 'tray-1')
    const plate = document.createElementNS(NS, 'rect')
    const toy = document.createElementNS(NS, 'g')
    toy.setAttribute('data-rummage-toy', 'die-1')
    const face = document.createElementNS(NS, 'rect')
    toy.appendChild(face)
    container.append(plate, toy)
    document.getElementById('canvas').appendChild(container)
    return { plate, face }
  }
  function setup(overrides = {}) {
    const calls = { cycled: [], selected: [], dragged: [], moved: [], pressed: [], drags: [], released: [] }
    const app = makeApp({
      getActiveLayer: () => 'toys',
      getRummageModeId: () => 'tray-1',
      getSelectedIds: () => ['tray-1'],
      nextSelectionMode: (id) => calls.cycled.push(id),
      select: (id) => calls.selected.push(id),
      startDrag: (id) => calls.dragged.push(id),
      commitMove: (...a) => calls.moved.push(a),
      rummagePress: (id, x, y) => { calls.pressed.push([id, x, y]); return true },
      rummageDrag: (x, y) => calls.drags.push([x, y]),
      rummageRelease: (cancel) => calls.released.push(cancel),
      ...overrides,
    })
    init(app, document.getElementById('canvas'))
    setTool('select', {})
    return { calls, stage: document.getElementById('stage') }
  }
  const tapOn = (stage, target, at = 100) => {
    stage.dispatchEvent(makePointerEvent('pointerdown', { clientX: at, clientY: at, target }))
    stage.dispatchEvent(makePointerEvent('pointerup',   { clientX: at, clientY: at }))
  }
  const dragOn = (stage, target) => {
    stage.dispatchEvent(makePointerEvent('pointerdown', { clientX: 100, clientY: 100, target }))
    stage.dispatchEvent(makePointerEvent('pointermove', { clientX: 130, clientY: 150 }))
    stage.dispatchEvent(makePointerEvent('pointerup',   { clientX: 130, clientY: 150 }))
  }

  test('a tap on the dim outside the border leaves rummage mode', () => {
    const { calls, stage } = setup()
    tapOn(stage, dim())
    expect(calls.cycled).toEqual(['tray-1'])
    expect(calls.selected).toEqual([])
  })

  test('dragging on the dim pans instead and does not leave the mode', () => {
    const { calls, stage } = setup()
    dragOn(stage, dim())
    expect(calls.cycled).toEqual([])
  })

  test("a tap on a visible part of the container's clone leaves rummage mode", () => {
    const { calls, stage } = setup()
    tapOn(stage, ghostDom().plate)
    expect(calls.cycled).toEqual(['tray-1'])
  })

  test("a tap on a contained toy's ghost does not leave the mode", () => {
    const { calls, stage } = setup()
    tapOn(stage, ghostDom().face)
    expect(calls.cycled).toEqual([])
    expect(calls.pressed).toEqual([['die-1', 100, 100]])
    expect(calls.released).toEqual([false])
  })

  test("dragging a contained toy's ghost follows the pointer and releases it", () => {
    const { calls, stage } = setup()
    dragOn(stage, ghostDom().face)
    expect(calls.drags).toEqual([[130, 150]])
    expect(calls.released).toEqual([false])
    expect(calls.cycled).toEqual([])
  })

  test('a press on anything else inside the border does nothing', () => {
    const { calls, stage } = setup()
    tapOn(stage, makeHitEl('other', 'toys'))
    expect(calls.cycled).toEqual([])
    expect(calls.selected).toEqual([])
    expect(calls.pressed).toEqual([])
  })

  test('the container cannot be dragged', () => {
    const { calls, stage } = setup()
    dragOn(stage, ghostDom().plate)
    expect(calls.dragged).toEqual([])
    expect(calls.moved).toEqual([])
    expect(calls.cycled).toEqual([])
  })
})
