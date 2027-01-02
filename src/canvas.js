/**
 * canvas.js — togetherness canvas interaction
 *
 * Owns ToolMode: which tool is active and what draw parameters are set.
 * Handles all pointer events on #stage.
 * Calls App.* for every action that changes document or selection state.
 *
 * The view transform (pan + zoom) is applied uniformly to all content layers
 * and the overlay layers. canvas.js has no opinion about which layer is "primary".
 *
 * Depends on: App (bus object). No ui.js imports. No Yjs imports.
 */

const SVGNS = 'http://www.w3.org/2000/svg';

// ── ToolMode ──────────────────────────────────────────────────────────────────
// canvas.js is the only writer. Params come from the active tool's registry
// entry (passed in by App) — canvas.js does not know what keys mean.
export const ToolMode = {
  tool:    'select',
  params:  {},        // { fill, stroke, stroke-width, corner-r, ... } — opaque to canvas
  // Internal draw state — not published
  _drawing:  false,
  _draft:    null,
  _pointers: new Map(),
  _gesture:  null,
  _startView:  null,
  _startDist:  0,
  _startMid:   null,
  _moveRef:    null,
  _lastTap:    0,
  _wasPinch:   false,   // latched true for the whole pinch gesture, including
                         // the trailing pointerup(s) as fingers lift one at a time
  _tapCount:   0,
  _tapTimer:   null,
  _tapPts:     [],      // client points of the current tap sequence
  _tapHits:    [],      // id under each tap of the sequence, null for empty table
  _lastAddAt:  0,       // when the last add-tool press was accepted
  _lastAddPt:  null,    // where (client px) it was
  _pendingCycle: null,  // id whose selection mode steps once the double-click window passes
};

// A press that moves less than this (screen px) is still a click, for pan
// and for dragging objects.
const DRAG_THRESHOLD = 4;

// An add-tool press this soon after the last one, and this close to it, is
// the second half of a double-click, not another placement.
const ADD_THROTTLE_MS = 300;
const ADD_THROTTLE_SLOP = 16;

// The object under the press in progress, for the tap sequence to record.
let _downHitId = null;

// A triple-click is three presses in about the same place; three quick
// clicks on different things are not.
const TRIPLE_TAP_SLOP = 16;

// Internal
let App      = null;
let _view    = { x: 0, y: 0, scale: 1 };  // canvas transform
let _svgEl   = null;
let _stageEl    = null;
// All layers that move with the view transform, in DOM order.
// Populated in init(); canvas.js treats them all equally.
let _transformedLayers = [];

// ── Init ──────────────────────────────────────────────────────────────────────
export function init(appBus, svgElement) {
  App      = appBus;
  _svgEl   = svgElement;
  _stageEl = document.getElementById('stage');

  // Collect every layer that pans/zooms with the view, in z-order.
  // New layers in index.html are picked up automatically — no changes here.
  // #background-layer is deliberately excluded: it holds a 100%x100% rect
  // that must stay pinned to the viewport (see applyViewTransform's
  // #bg-pattern handling below) so panning never exposes empty space past
  // its edge.
  _transformedLayers = [
    '#boun_pos-layer',
    '#toys-layer',
    '#drawing-layer',
    '#selection_shared',
    '#awareness',
    '#selection_local',
    '#rummage-layer',
    '#delight-layer',
    '#attention-layer',
  ].map(sel => svgElement.querySelector(sel)).filter(Boolean);

  _stageEl.addEventListener('pointerdown',  onPointerDown);
  _stageEl.addEventListener('pointermove',  onPointerMove);
  _stageEl.addEventListener('pointerup',    onPointerUp);
  _stageEl.addEventListener('pointercancel',onPointerUp);
  _stageEl.addEventListener('pointerleave', onPointerLeaveStage);
  _stageEl.addEventListener('wheel', onWheel, { passive: false });

  // Track shift key for cursor updates — shift implies box-select mode
  window.addEventListener('keydown', onShiftKey);
  window.addEventListener('keyup',   onShiftKey);

  applyViewTransform();
  updateCursor();
}

// ── ToolMode setters (called by App) ─────────────────────────────────────────
export function setTool(name, params = {}) {
  // Presses made with another tool never count toward a multi-click.
  if (name !== ToolMode.tool) {
    ToolMode._tapCount = 0;
    ToolMode._lastTap  = 0;
    ToolMode._tapPts   = [];
    ToolMode._tapHits  = [];
    ToolMode._pendingCycle = null;
    ToolMode._lastAddAt = 0;
  }
  ToolMode.tool = name;
  ToolMode.params = { ...params };
  updateCursor();
}
export function setParams(params) {
  ToolMode.params = { ...params };
  updateCursor();
}
export function getView() { return { ..._view }; }

// Re-applies the current view transform to #bg-pattern. Exported so app.js
// can call it right after renderBackgroundLayer() rebuilds the pattern from
// scratch — otherwise a freshly (re)created pattern briefly sits untransformed
// until the next pan/zoom.
export function syncBackgroundTransform() { applyViewTransform(); }

export function resetView() {
  _view = { x: 0, y: 0, scale: 1 };
  applyViewTransform();
}

// Pans so canvas point (cx, cy) sits at the middle of the stage; zoom is kept.
export function centerOn(cx, cy) {
  const r = _stageEl.getBoundingClientRect();
  _view.x = r.width  / 2 - cx * _view.scale;
  _view.y = r.height / 2 - cy * _view.scale;
  applyViewTransform();
}

function applyViewTransform() {
  const tf = `translate(${_view.x} ${_view.y}) scale(${_view.scale})`;
  for (const layer of _transformedLayers) layer.setAttribute('transform', tf);
  // #background-layer's rect stays untransformed and pinned to the full
  // viewport (see init()). To still read as panning/zooming with everything
  // else, the tile pattern's own content moves instead of the rect that
  // references it — patternTransform, not the layer's transform attribute.
  // Queried fresh each call since renderBackgroundLayer() (app.js) rebuilds
  // #bg-pattern from scratch whenever the background image/size changes.
  const pattern = _svgEl?.querySelector('#bg-pattern');
  if (pattern) pattern.setAttribute('patternTransform', tf);
  // Sync dot-grid background position (CSS custom property for the tile pattern)
  document.documentElement.style.setProperty('--bgx', _view.x + 'px');
  document.documentElement.style.setProperty('--bgy', _view.y + 'px');
  // For the .tt_label rules in ui.css
  document.documentElement.style.setProperty('--tt-zoom', _view.scale);
}

function toCanvas(clientX, clientY) {
  return {
    x: (clientX - _view.x) / _view.scale,
    y: (clientY - _view.y) / _view.scale,
  };
}

// ── Cursor ────────────────────────────────────────────────────────────────────
let _shiftHeld = false;

function updateCursor() {
  if (!_stageEl) return;
  _stageEl.dataset.tool = ToolMode.tool;
  if (ToolMode.tool === 'select') {
    _stageEl.dataset.selectMode = (ToolMode.params.multi || _shiftHeld) ? 'multi' : 'pan';
  } else {
    delete _stageEl.dataset.selectMode;
  }
}

function onShiftKey(e) {
  const held = e.shiftKey;
  if (held === _shiftHeld) return;
  _shiftHeld = held;
  updateCursor();
}

// Clears the add-cursor when the pointer leaves the canvas — otherwise it
// would sit stranded at its last position instead of following the actual
// (now off-canvas) OS cursor.
function onPointerLeaveStage() {
  if (ToolMode.tool !== 'select') App.clearAddCursor();
}

// ── Layer-aware hit testing ───────────────────────────────────────────────────
// Return the [data-id] element under the pointer that belongs to the active
// layer, or null if the pointer landed on a different layer or empty canvas.
// A layer's id is also the data-module value stamped on its elements.
function hitForActiveLayer(e) {
  const el = e.target.closest?.('[data-module]') ?? null;
  if (!el) return null;
  return el.dataset.module === App.getActiveLayer() ? el : null;
}

// The #selection_local handle under the pointer, or null. Each one carries
// data-handle naming what a press on it does (see overlay.js).
function handleUnder(e) {
  return e.target.closest?.('[data-handle]') ?? null;
}

// A corner handle's data-corner as the RESIZE_CORNER_* index (0-3, in
// layer_toys.js's NW, NE, SE, SW order), or 'r' for the single radius handle.
const CORNERS = ['nw', 'ne', 'se', 'sw'];
function cornerOf(handleEl) {
  const c = handleEl.dataset.corner;
  return c === 'r' ? 'r' : CORNERS.indexOf(c);
}

// ── Pointer handling ──────────────────────────────────────────────────────────
// These handlers are the only way pointer input selects anything. Nothing
// listens for click: on touch it lands on the element under the finger,
// after these have already acted, and would act a second time.
function onPointerDown(e) {
  // Let ui.js know to close dropdowns — it listens on document capture
  ToolMode._pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  _stageEl.setPointerCapture(e.pointerId);
  _downHitId = null;

  // Attention mode, select tool only: while it is on it takes every
  // single-pointer press; otherwise the third press of a tap sequence enters
  // it, and a press on an expired origin dismisses that origin (still
  // counting as a tap, so a triple-click there starts a new one).
  if (ToolMode.tool === 'select' && ToolMode._pointers.size === 1) {
    const p = toCanvas(e.clientX, e.clientY);
    // An open standing radial menu takes the press: it fires or closes.
    if (App.standingRadialActive?.()) {
      ToolMode._gesture = 'radial-press';
      ToolMode._moveRef = null;
      App.standingRadialPress(p.x, p.y);
      return;
    }
    if (App.attentionActive()) {
      ToolMode._gesture = 'attention';
      ToolMode._moveRef = null;
      App.attentionPress(p.x, p.y);
      return;
    }
    if (ToolMode._tapCount === 2 && Date.now() - ToolMode._lastTap < 300 &&
        ToolMode._tapPts.every((t) => dist(t, { x: e.clientX, y: e.clientY }) <= TRIPLE_TAP_SLOP)) {
      clearTimeout(ToolMode._tapTimer);
      ToolMode._tapTimer = null;
      ToolMode._tapCount = 0;
      ToolMode._lastTap  = 0;
      ToolMode._pendingCycle = null;
      ToolMode._gesture  = 'attention';
      ToolMode._moveRef  = null;
      App.attentionEnter(p.x, p.y, e.clientX, e.clientY);
      return;
    }
    if (App.attentionDismissAt(p.x, p.y)) {
      ToolMode._gesture = 'attention-dismiss';
      ToolMode._moveRef = null;
      return;
    }
  }

  // Two-finger gesture
  if (ToolMode._pointers.size === 2) {
    cancelDraft();
    ToolMode._gesture = 'pinch';
    ToolMode._wasPinch = true;
    const pts = [...ToolMode._pointers.values()];
    ToolMode._startDist = dist(pts[0], pts[1]);
    ToolMode._startMid  = mid(pts[0], pts[1]);
    ToolMode._startView = { ..._view };
    return;
  }

  const hitEl = hitForActiveLayer(e);
  const hitId = hitEl?.dataset?.id ?? null;
  _downHitId = hitId;
  const handleEl = handleUnder(e);
  const handle = handleEl?.dataset.handle ?? null;

  if (ToolMode.tool === 'select') {
    // A press on a selection handle (overlay.js's [data-handle] elements in
    // #selection_local) is that handle's gesture, ahead of ordinary
    // hit-testing: the handles mostly sit just outside the element's own
    // hit-testable bounds, so hitId alone would miss them. Each App call
    // still checks that the selection is in the mode the handle belongs
    // to. A bowstring gesture (layer_delight.js) takes over the pointer
    // completely; no move/select gesture starts for it.
    // Rummage mode takes every press ahead of ordinary hit-testing, so the
    // sole selection can't be moved. The real container is hidden and its
    // clone in #rummage-layer is what gets pressed. A press on the dim
    // outside the border pans, or on release without a pan leaves the mode;
    // a press on a contained toy's ghost drags it; a press on a visible part
    // of the container's clone leaves the mode on release. Any other press
    // does nothing.
    const rummageId = App.getRummageModeId();
    if (rummageId) {
      const ref = { id: rummageId, sx: e.clientX, sy: e.clientY, moved: false };
      const ghostId = e.target.closest?.('[data-rummage-toy]')?.getAttribute('data-rummage-toy') ?? null;
      if (handle === 'rummage-exit') {
        ToolMode._gesture = 'pan-or-deselect';
        ToolMode._moveRef = { ...ref, rummageExit: rummageId };
        ToolMode._startView = { ..._view };
      } else if (ghostId && App.rummagePress(ghostId, e.clientX, e.clientY)) {
        ToolMode._gesture = 'rummage-drag';
        ToolMode._moveRef = ref;
      } else {
        const onContainer = e.target.closest?.('[data-rummage-container]') != null;
        ToolMode._gesture = onContainer ? 'rummage-tap' : 'rummage-inert';
        ToolMode._moveRef = ref;
      }
      return;
    }

    if (handle === 'group-action' && App.fireGroupAction()) return;

    if (handle === 'bowstring' && App.startBowstring(e)) {
      ToolMode._gesture = 'bowstring';
      return;
    }

    const resizeId = App.getResizeModeId();
    if (resizeId && handle === 'resize') {
      const corner = cornerOf(handleEl);
      ToolMode._gesture = 'resize';
      ToolMode._moveRef = { id: resizeId, corner, moved: false };
      App.startResize(resizeId, corner);
      return;
    }

    // Rotate mode: the pivot, or a rotate corner.
    const rotateId = App.getRotateModeId();
    if (rotateId) {
      if (handle === 'pivot') {
        ToolMode._gesture = 'pivot';
        ToolMode._moveRef = { id: rotateId, moved: false };
        _stageEl.classList.add('pivot-dragging');
        App.startPivotDrag(rotateId);
        return;
      }
      if (handle === 'rotate') {
        const corner = cornerOf(handleEl);
        ToolMode._gesture = 'rotate';
        ToolMode._moveRef = { id: rotateId, corner, moved: false };
        App.startRotate(rotateId, corner);
        return;
      }
    }

    if (hitId) {
      if (e.shiftKey) {
        // Shift-click: toggle selection membership.
        ToolMode._gesture = 'shift-tap';
        ToolMode._moveRef = { id: hitId, sx: e.clientX, sy: e.clientY, moved: false };
        return;
      }
      const p = toCanvas(e.clientX, e.clientY);

      ToolMode._gesture = 'move';
      const anchor = App.getAnchor(hitEl);
      // If the hit element is part of a multi-selection, start a multi-element drag
      if (App.getSelectedIds().length > 1 && App.getSelectedIds().includes(hitId)) {
        ToolMode._gesture = 'multi-move';
        ToolMode._moveRef = { sx: e.clientX, sy: e.clientY, moved: false };
        App.startMultiDrag({ ...toCanvas(e.clientX, e.clientY), leaderId: hitId });
        return;
      }
      // A plain (non-shift) click that lands on the element already the
      // client's own sole selection is a reclick — a tap (no movement) on
      // pointerup cycles its selection mode instead of re-affirming the
      // selection. A real drag leaves the mode untouched.
      const wasSoleSelected =
        App.getSelectedIds().length === 1 && App.getSelectedIds()[0] === hitId;
      ToolMode._moveRef = { id: hitId, sx: e.clientX, sy: e.clientY, dx: p.x - anchor.x, dy: p.y - anchor.y, moved: false, wasReclick: wasSoleSelected };
      App.select(hitId);
      // select() may have bailed into a soft-lock request instead of
      // actually selecting hitId (held by another peer) — in that case
      // there's nothing local to drag, and starting a drag ghost anyway
      // would broadcast a bogus `drag` awareness field for an element we
      // don't hold, and its z-top ghost/ring would visually occlude the
      // request indicator.
      if (App.getSelectedIds().includes(hitId)) {
        App.startDrag(hitId);
      }
    } else {
      // Empty canvas: shift OR multi-toggle → box-select; otherwise pan
      if (ToolMode.params.multi || e.shiftKey) {
        ToolMode._gesture = 'box-select';
        ToolMode._moveRef = { sx: e.clientX, sy: e.clientY, moved: false, additive: e.shiftKey };
      } else {
        ToolMode._gesture = 'pan-or-deselect';
        ToolMode._moveRef = { sx: e.clientX, sy: e.clientY, moved: false };
      }
      ToolMode._startView = { ..._view };
    }
  } else {
    // Draw mode
    if (Date.now() - ToolMode._lastAddAt < ADD_THROTTLE_MS &&
        ToolMode._lastAddPt && dist(ToolMode._lastAddPt, { x: e.clientX, y: e.clientY }) <= ADD_THROTTLE_SLOP) {
      ToolMode._gesture = 'throttled';
      return;
    }
    ToolMode._lastAddAt = Date.now();
    ToolMode._lastAddPt = { x: e.clientX, y: e.clientY };
    ToolMode._gesture = 'draw';
    const p = toCanvas(e.clientX, e.clientY);
    ToolMode._draft = { type: ToolMode.tool, ox: p.x, oy: p.y };
    // Placement happens on release, but a toy tool announces the press now.
    ToolMode._draft.pressId = App.toyAddPress(ToolMode.tool, Math.round(p.x), Math.round(p.y));
    App.hideDragBox('draw');
  }
}

function onPointerMove(e) {
  // Add-cursor: tracks the pointer whenever a non-'select' tool is active,
  // including plain hover with no button down — deliberately runs before
  // the pointer-tracking guard below, which only covers pointers already
  // captured by an in-progress gesture. See overlay.js's "Add-cursor
  // system" doc.
  if (ToolMode.tool !== 'select') {
    const p = toCanvas(e.clientX, e.clientY);
    App.updateAddCursor(p.x, p.y, ToolMode.tool);
  }

  if (ToolMode.tool === 'select' && App.standingRadialActive?.()) {
    const p = toCanvas(e.clientX, e.clientY);
    App.standingRadialMove(p.x, p.y);
    return;
  }

  // In attention mode moves go to attention, hovering or not; a pinch still
  // pans and zooms.
  if (App.attentionActive() && ToolMode._gesture !== 'pinch') {
    const p = toCanvas(e.clientX, e.clientY);
    App.attentionMove(p.x, p.y, e.clientX, e.clientY);
    if (ToolMode._pointers.has(e.pointerId)) ToolMode._pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    return;
  }

  if (!ToolMode._pointers.has(e.pointerId)) return;
  ToolMode._pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

  if (ToolMode._gesture === 'pinch' && ToolMode._pointers.size === 2) {
    const pts    = [...ToolMode._pointers.values()];
    const d      = dist(pts[0], pts[1]);
    const m2     = mid(pts[0], pts[1]);
    const sv     = ToolMode._startView;
    let   scale  = Math.max(0.25, Math.min(5, sv.scale * (d / ToolMode._startDist)));
    _view.scale  = scale;
    _view.x = m2.x - (ToolMode._startMid.x - sv.x) * (scale / sv.scale);
    _view.y = m2.y - (ToolMode._startMid.y - sv.y) * (scale / sv.scale);
    applyViewTransform();
    return;
  }

  if (ToolMode._gesture === 'draw' && ToolMode._draft) {
    const p = toCanvas(e.clientX, e.clientY);
    const d = ToolMode._draft;
    if (d.type === 'rect' || d.type === 'boundary' || d.type === 'pos-grid-sq' || d.type === 'pos-grid-hex' || d.type === 'pos-grid-flat-hex') {
      const x = Math.min(p.x, d.ox), y = Math.min(p.y, d.oy);
      const w = Math.abs(p.x - d.ox), h = Math.abs(p.y - d.oy);
      // Rubber-band preview: an HTML box over the canvas, in stage px
      const stageRect = _stageEl.getBoundingClientRect();
      const sx = Math.min(e.clientX, _view.x + d.ox * _view.scale) - stageRect.left;
      const sy = Math.min(e.clientY, _view.y + d.oy * _view.scale) - stageRect.top;
      App.showDragBox('draw', sx, sy, w * _view.scale, h * _view.scale);
    } else if (d.type === 'circle') {
      const r = Math.hypot(p.x - d.ox, p.y - d.oy);
      const sx = (_view.x + d.ox * _view.scale) - r * _view.scale - _stageEl.getBoundingClientRect().left;
      const sy = (_view.y + d.oy * _view.scale) - r * _view.scale - _stageEl.getBoundingClientRect().top;
      App.showDragBox('draw', sx, sy, r * 2 * _view.scale, r * 2 * _view.scale);
    }
    return;
  }

  if (ToolMode._gesture === 'bowstring') {
    App.moveBowstring(e, toCanvas(e.clientX, e.clientY));
    return;
  }

  if (ToolMode._gesture === 'move' && ToolMode._moveRef) {
    const ref  = ToolMode._moveRef;
    if (!ref.moved && !pastDragThreshold(e, ref)) return;
    const p    = toCanvas(e.clientX, e.clientY);
    ref.moved  = true;
    App.move(ref.id, p.x - ref.dx, p.y - ref.dy);
    return;
  }

  if (ToolMode._gesture === 'resize' && ToolMode._moveRef) {
    const ref = ToolMode._moveRef;
    const p   = toCanvas(e.clientX, e.clientY);
    ref.moved = true;
    App.resize(ref.id, ref.corner, p.x, p.y);
    return;
  }

  if (ToolMode._gesture === 'rotate' && ToolMode._moveRef) {
    const ref = ToolMode._moveRef;
    const p   = toCanvas(e.clientX, e.clientY);
    ref.moved = true;
    App.rotate(ref.id, ref.corner, p.x, p.y);
    return;
  }

  if (ToolMode._gesture === 'pivot' && ToolMode._moveRef) {
    const ref = ToolMode._moveRef;
    const p   = toCanvas(e.clientX, e.clientY);
    ref.moved = true;
    App.movePivot(ref.id, p.x, p.y);
    return;
  }

  if (ToolMode._gesture === 'rummage-drag' && ToolMode._moveRef) {
    const ref = ToolMode._moveRef;
    if (!ref.moved && !pastDragThreshold(e, ref)) return;
    ref.moved = true;
    App.rummageDrag(e.clientX, e.clientY);
    return;
  }

  if (ToolMode._gesture === 'multi-move' && ToolMode._moveRef) {
    const ref = ToolMode._moveRef;
    if (!ref.moved && !pastDragThreshold(e, ref)) return;
    const ddx = (e.clientX - ref.sx) / _view.scale;
    const ddy = (e.clientY - ref.sy) / _view.scale;
    ref.moved = true;
    App.moveMulti(ddx, ddy);
    return;
  }

  if (ToolMode._gesture === 'pan-or-deselect' && ToolMode._moveRef) {
    const ref = ToolMode._moveRef;
    const ddx = e.clientX - ref.sx, ddy = e.clientY - ref.sy;
    if (Math.abs(ddx) > DRAG_THRESHOLD || Math.abs(ddy) > DRAG_THRESHOLD) {
      ref.moved   = true;
      _stageEl.classList.add('dragging');
      _view.x = ToolMode._startView.x + ddx;
      _view.y = ToolMode._startView.y + ddy;
      applyViewTransform();
    }
  }

  if (ToolMode._gesture === 'box-select' && ToolMode._moveRef) {
    const ref = ToolMode._moveRef;
    const ddx = e.clientX - ref.sx, ddy = e.clientY - ref.sy;
    if (Math.abs(ddx) > 2 || Math.abs(ddy) > 2) {
      ref.moved = true;
      const stageRect = _stageEl.getBoundingClientRect();
      const sx = Math.min(e.clientX, ref.sx) - stageRect.left;
      const sy = Math.min(e.clientY, ref.sy) - stageRect.top;
      const sw = Math.abs(ddx);
      const sh = Math.abs(ddy);
      App.showDragBox('select', sx, sy, sw, sh);

      const candidates = App.getBoxCandidates({
        x:      (Math.min(e.clientX, ref.sx) - _view.x) / _view.scale,
        y:      (Math.min(e.clientY, ref.sy) - _view.y) / _view.scale,
        width:  sw / _view.scale,
        height: sh / _view.scale,
      });
      App.broadcastCandidates(candidates);
    }
  }
}

function onPointerUp(e) {
  ToolMode._pointers.delete(e.pointerId);
  App.hideDragBox('draw');
  App.hideDragBox('select');
  _stageEl.classList.remove('dragging');
  _stageEl.classList.remove('pivot-dragging');

  const isCancelled = e.type === 'pointercancel';

  // Attention and radial-menu presses never count toward a tap sequence.
  if (ToolMode._gesture === 'attention' || ToolMode._gesture === 'radial-press') {
    ToolMode._gesture = null;
    ToolMode._moveRef = null;
    if (ToolMode._pointers.size === 0) {
      ToolMode._tapCount = 0;
      ToolMode._lastTap  = 0;
      ToolMode._wasPinch = false;
    }
    return;
  }

  if (ToolMode._gesture === 'bowstring') {
    App.endBowstring(e);
    ToolMode._gesture = null;
    ToolMode._moveRef = null;
    return;
  }

  if (ToolMode._gesture === 'move' && ToolMode._moveRef) {
    if (ToolMode._moveRef.moved) {
      if (isCancelled) {
        App.cancelMove(pointerPath(e.clientX, e.clientY));
      } else {
        const ref = ToolMode._moveRef;
        const p   = toCanvas(e.clientX, e.clientY);
        App.commitMove(ref.id, p.x - ref.dx, p.y - ref.dy);
      }
    } else {
      // Tap with no movement — still started a drag; cancel it cleanly.
      App.cancelMove();
      // ...and if this tap landed on an element that was ALREADY the sole
      // selection, it's a deliberate second click — toggle the next mode
      // in the cycle
      // The step waits out the double-click window, so a double-click on a
      // selected object doesn't also cycle it; the second press of one is
      // never a reclick.
      const secondOfDouble = ToolMode._tapCount >= 1 && Date.now() - ToolMode._lastTap < 300;
      if (!isCancelled && ToolMode._moveRef.wasReclick && !secondOfDouble) {
        ToolMode._pendingCycle = ToolMode._moveRef.id;
      }
    }
  }

  if (ToolMode._gesture === 'resize' && ToolMode._moveRef) {
    if (isCancelled || !ToolMode._moveRef.moved) {
      App.cancelResize();
    } else {
      const ref = ToolMode._moveRef;
      const p   = toCanvas(e.clientX, e.clientY);
      App.commitResize(ref.id, ref.corner, p.x, p.y);
    }
  }

  if (ToolMode._gesture === 'rotate' && ToolMode._moveRef) {
    if (isCancelled || !ToolMode._moveRef.moved) {
      App.cancelRotate();
    } else {
      const ref = ToolMode._moveRef;
      const p   = toCanvas(e.clientX, e.clientY);
      App.commitRotate(ref.id, ref.corner, p.x, p.y);
    }
  }

  if (ToolMode._gesture === 'pivot' && ToolMode._moveRef) {
    if (isCancelled || !ToolMode._moveRef.moved) {
      App.cancelPivot();
    } else {
      const ref = ToolMode._moveRef;
      const p   = toCanvas(e.clientX, e.clientY);
      App.commitPivot(ref.id, p.x, p.y);
    }
  }

  if (ToolMode._gesture === 'multi-move' && ToolMode._moveRef) {
    if (ToolMode._moveRef.moved) {
      if (isCancelled) {
        App.cancelMultiMove(pointerPath(e.clientX, e.clientY));
      } else {
        const ref = ToolMode._moveRef;
        const ddx = (e.clientX - ref.sx) / _view.scale;
        const ddy = (e.clientY - ref.sy) / _view.scale;
        App.commitMultiMove(ddx, ddy);
      }
    } else {
      App.cancelMultiMove();
    }
  }

  if (ToolMode._gesture === 'draw' && ToolMode._draft) {
    finishDraft(e);
  } else if (ToolMode._gesture === 'pan-or-deselect' && ToolMode._moveRef && !ToolMode._moveRef.moved) {
    if (ToolMode._moveRef.rummageExit) {
      if (!isCancelled) App.nextSelectionMode(ToolMode._moveRef.rummageExit);
    } else {
      App.select(null);
    }
  } else if (ToolMode._gesture === 'rummage-drag' && ToolMode._moveRef) {
    App.rummageRelease(isCancelled);
  } else if (ToolMode._gesture === 'rummage-tap' && ToolMode._moveRef) {
    const ref = ToolMode._moveRef;
    const slid = dist({ x: ref.sx, y: ref.sy }, { x: e.clientX, y: e.clientY }) > 4;
    if (!isCancelled && !slid) App.nextSelectionMode(ref.id);
  } else if (ToolMode._gesture === 'shift-tap' && ToolMode._moveRef) {
    if (!ToolMode._moveRef.moved) {
      App.toggleSelection(ToolMode._moveRef.id);
    }
  } else if (ToolMode._gesture === 'box-select' && ToolMode._moveRef) {
    const ref = ToolMode._moveRef;
    if (isCancelled || !ref.moved) {
      // Tap (no drag): shift-tap on canvas clears selection; plain tap also clears
      App.clearBoxCandidates();
      App.select(null);
    } else {
      App.clearBoxCandidates();
      App.commitMultiSelect?.({
        x:        (Math.min(e.clientX, ref.sx) - _view.x) / _view.scale,
        y:        (Math.min(e.clientY, ref.sy) - _view.y) / _view.scale,
        width:    Math.abs(e.clientX - ref.sx) / _view.scale,
        height:   Math.abs(e.clientY - ref.sy) / _view.scale,
        additive: ref.additive ?? false,
      });
    }
  }

  if (ToolMode._pointers.size < 2 && ToolMode._gesture === 'pinch') {
    ToolMode._gesture = ToolMode._pointers.size === 1 ? 'pending' : null;
  }

  if (ToolMode._pointers.size === 0) {
    // wasPinch is latched from pointerdown through every pointerup in the
    // gesture — fingers lift one at a time, not simultaneously, so by the
    // time the *last* finger's pointerup arrives ToolMode._gesture has
    // already been downgraded away from 'pinch' (see above). Re-deriving
    // "was this a pinch" from _gesture here would miss that last pointerup
    // and misread it as a plain tap.
    const wasMultiPointer = ToolMode._wasPinch;
    const moved = !!ToolMode._moveRef?.moved;
    ToolMode._wasPinch = false;
    ToolMode._gesture = null;
    ToolMode._moveRef = null;

    const isPlainTap = !moved && !wasMultiPointer;
    const now = Date.now();

    if (isPlainTap) {
      if (now - ToolMode._lastTap < 300) {
        ToolMode._tapCount++;
        ToolMode._tapPts.push({ x: e.clientX, y: e.clientY });
        ToolMode._tapHits.push(_downHitId);
      } else {
        ToolMode._tapCount = 1;
        ToolMode._tapPts = [{ x: e.clientX, y: e.clientY }];
        ToolMode._tapHits = [_downHitId];
      }
      ToolMode._lastTap = now;

      // Multi-click counting: we can't tell a double-click from the first
      // half of a triple-click until a little more time has passed, so we
      // wait out the double-tap window before acting on the final count.
      clearTimeout(ToolMode._tapTimer);
      ToolMode._tapTimer = setTimeout(() => {
        const cycleId = ToolMode._pendingCycle;
        ToolMode._pendingCycle = null;
        if (ToolMode._tapCount === 1 && cycleId) App.nextSelectionMode(cycleId);
        if (ToolMode._tapCount === 2 && ToolMode.tool === 'select') {
          const [first, second] = ToolMode._tapHits;
          if (first === second) {
            const last = ToolMode._tapPts[ToolMode._tapPts.length - 1];
            const p = toCanvas(last.x, last.y);
            App.broadcastPing(p.x, p.y);
            if (first) {
              App.objectDoubleClick(first);
            } else {
              resetView();
              App.onViewReset();
            }
          }
        }
        ToolMode._tapCount = 0;
      }, 300);
    } else {
      // A drag or multi-pointer gesture breaks any pending tap sequence.
      ToolMode._pendingCycle = null;
      ToolMode._tapCount = 0;
      ToolMode._lastTap  = 0;
      clearTimeout(ToolMode._tapTimer);
      ToolMode._tapTimer = null;
    }
  }
}

function pastDragThreshold(e, ref) {
  return Math.abs(e.clientX - ref.sx) > DRAG_THRESHOLD || Math.abs(e.clientY - ref.sy) > DRAG_THRESHOLD;
}

function finishDraft(e) {
  const d = ToolMode._draft;
  ToolMode._draft = null;
  if (!d) return;

  const p = toCanvas(e.clientX, e.clientY);

  if (d.type === 'rect') {
    const w = Math.round(Math.abs(p.x - d.ox));
    const h = Math.round(Math.abs(p.y - d.oy));
    if (w < 8 || h < 8) {
      // Tap: drop a default rect centered on tap point
      App.commitDrawing({ type:'rect', x: Math.round(d.ox) - 60, y: Math.round(d.oy) - 40, width:120, height:80, ...drawAttrs() });
      return;
    }
    App.commitDrawing({
      type: 'rect',
      x: Math.round(Math.min(p.x, d.ox)), y: Math.round(Math.min(p.y, d.oy)),
      width: w, height: h,
      'corner-r': ToolMode.params['corner-r'] ?? 8,
      ...drawAttrs(),
    });
  } else if (d.type === 'boundary') {
    const w = Math.round(Math.abs(p.x - d.ox));
    const h = Math.round(Math.abs(p.y - d.oy));
    if (w < 8 || h < 8) {
      // Tap: drop a default boundary centered on tap point
      App.commitBoundary({ x: Math.round(d.ox) - 150, y: Math.round(d.oy) - 100, w: 300, h: 200 });
      return;
    }
    App.commitBoundary({
      x: Math.round(Math.min(p.x, d.ox)), y: Math.round(Math.min(p.y, d.oy)),
      w, h,
    });
  } else if (d.type === 'pos-grid-flat-hex' || d.type === 'pos-grid-sq' || d.type === 'pos-grid-hex') {
    const w = Math.round(Math.abs(p.x - d.ox));
    const h = Math.round(Math.abs(p.y - d.oy));
    if (w < 8 || h < 8) return;        // too small to generate a grid
    App.commitPositionSet({
      x: Math.round(Math.min(p.x, d.ox)),
      y: Math.round(Math.min(p.y, d.oy)),
      w, h, toolName: d.type,
    });
  } else if (d.type === 'circle') {
    const r = Math.round(Math.hypot(p.x - d.ox, p.y - d.oy));
    if (r < 8) {
      App.commitDrawing({ type:'circle', cx: Math.round(d.ox), cy: Math.round(d.oy), r: 46, ...drawAttrs() });
      return;
    }
    App.commitDrawing({ type:'circle', cx: Math.round(d.ox), cy: Math.round(d.oy), r, ...drawAttrs() });
  } else {
    // Toy tools (marker, d6, etc.) and future drawing tools (pen, text):
    // drop the toy centered on the tap/drag origin.
    App.commitToy(d.type, Math.round(d.ox), Math.round(d.oy), d.pressId);
  }
}

function drawAttrs() {
  const p = ToolMode.params || {};
  return {
    fill:           p.fill           ?? '#c8941e',
    stroke:         p.stroke         ?? 'none',
    'stroke-width': p['stroke-width'] ?? 1.5,
  };
}

function cancelDraft() {
  if (ToolMode._draft?.pressId != null) App.toyAddCancel(ToolMode._draft.pressId);
  ToolMode._draft = null;
  App.hideDragBox('draw');
}

// Where a drag's pointer pressed and where it is now (client coords in,
// canvas coords out), for the cancel signals; null for a press that never
// moved.
function pointerPath(clientX, clientY) {
  const ref = ToolMode._moveRef;
  if (!ref?.moved || ref.sx == null) return null;
  return { from: toCanvas(ref.sx, ref.sy), ...toCanvas(clientX, clientY) };
}

function currentPointerPath() {
  const [pt] = ToolMode._pointers.values();
  return pt ? pointerPath(pt.x, pt.y) : null;
}

// What each cancellable gesture undoes, as its pointercancel would.
const GESTURE_CANCELS = {
  'move':       () => App.cancelMove(currentPointerPath()),
  'multi-move': () => App.cancelMultiMove(currentPointerPath()),
  'resize':     () => App.cancelResize(),
  'rotate':     () => App.cancelRotate(),
  'pivot':      () => App.cancelPivot(),
  'draw':       () => cancelDraft(),
  'box-select': () => { App.clearBoxCandidates(); App.hideDragBox('select'); },
  'rummage-drag': () => App.rummageRelease(true),
};

/**
 * Abandon the pointer gesture in flight (Escape): a drag, resize, rotate
 * or pivot snaps back, a draft or rubber band is dropped, and nothing is
 * committed. The pointer is ignored until it lifts, and its release
 * doesn't count as a tap. Returns false when nothing was in flight.
 */
export function cancelGesture() {
  const cancel = GESTURE_CANCELS[ToolMode._gesture];
  if (!cancel) return false;
  cancel();
  _stageEl?.classList.remove('dragging', 'pivot-dragging');
  ToolMode._gesture = 'cancelled';
  ToolMode._moveRef = { moved: true };
  return true;
}

// ── Wheel (trackpad + mouse) ──────────────────────────────────────────────────
function onWheel(e) {
  e.preventDefault();
  if (e.ctrlKey || e.metaKey) {
    // Zoom centred on cursor
    const factor = Math.exp(-e.deltaY * 0.0015);
    const scale  = Math.max(0.25, Math.min(5, _view.scale * factor));
    _view.x = e.clientX - (e.clientX - _view.x) * (scale / _view.scale);
    _view.y = e.clientY - (e.clientY - _view.y) * (scale / _view.scale);
    _view.scale = scale;
  } else {
    _view.x -= e.deltaX;
    _view.y -= e.deltaY;
  }
  applyViewTransform();
}

// ── Geometry helpers ──────────────────────────────────────────────────────────
function dist(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }
function mid(a, b)  { return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; }
