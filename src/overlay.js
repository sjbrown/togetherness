/**
 * overlay.js — togetherness overlay renderer
 *
 * Renders into three SVG groups:
 *   #selection_shared — peers' claims: their rings and request rings
 *   #awareness        — peers' movement: drags, bowstring charges, add-cursors
 *   #selection_local  — drawn from this client's own state
 * Owns SelectionModeLocal and SelectionModeShared: the per-shape decoration
 * maps for #selection_local and #selection_shared.
 * Called by App after doc changes (renderDoc pipeline, all three) and
 * after awareness changes (renderPresence pipeline, the two peer groups;
 * #selection_shared only when peers' claims or requests changed). Each
 * group is reconciled, not rebuilt (see reconcile()), so a node that is
 * still drawn keeps its identity.
 *
 * SelectionModeLocal modes (the `.mode` property on each Map entry):
 *   'none'         — no decoration
 *   'local'        — solid gradient ring
 *   'candidate'    — same visual as 'local'; live rubber-band candidates
 *                    (cleared on commit/cancel)
 *   'sel-move'     — same visual as 'local'; the default a sole selection
 *                    shows before any mode-cycling click (see below)
 *   'sel-resize'   — local selection ring + 4 corner drag handles
 *   'sel-resize-r' — local selection ring + 1 radius-drag handle (circles)
 *   'sel-rotate'   — local selection ring + 4 corner rotate handles; round,
 *                    with a circular-arrow glyph, so they never read as the
 *                    square resize handles. Fixed pivot (toys).
 *   'sel-rotate-pivot'
 *                  — the same decoration for shapes whose pivot the user can
 *                    place (rects). Only the pivot differs, so the two share
 *                    every rendering path below.
 *   'sel-action'   — local selection ring + the action affordance square
 *                    (kebab/asterisk glyph, bowstring handle's resting state)
 *   'sel-rummage'  — a stitched border of "H" shapes in the player's gradient,
 *                    in place of the ring: two dashed strokes over one outline,
 *                    with everything outside it dimmed. The dim is a
 *                    [data-handle="rummage-exit"] target for canvas.js.
 *
 * SelectionModeShared entries are all mode 'remote': a dashed border and
 * the peer's name label.
 *
 * The two maps are independent: an element both I and a peer claim (e.g.
 * mid soft-lock handoff) shows both rings until the claims converge.
 *
 * Requested/contested indicator (soft_lock.js): a separate, independent
 * decoration drawn on any element with an outstanding acquisition request.
 * It is a ring in the requester's own gradient that draws itself on around
 * the element (see renderRequestedIndicator), repeating until the request
 * resolves. The holder's ring is left as it is.
 *
 * Drop-target hover indicator: another independent decoration,
 * driven by App.move() during a toy drag
 *
 * The awareness fields read here are listed in AWARENESS.md.
 *
 * Drag ghost system:
 *   The native layer element is never touched during drag; but overlay renders:
 *     - a dim <use href="#{id}" filter="url(#drag-placeholder-filter)">
 *       at the committed position (placeholder)
 *     - a ghost <use href="#{id}" transform="translate(dx,dy)"> (flying copy)
 *     - a selection ring translated by around the ghost
 *
 * Resize ghost system:
 *   Same placeholder-plus-live-preview shape as the drag ghost
 *
 * Add-cursor system:
 *   While a non-'select' tool is active, tracks the pointer with a small
 *   crosshair (in the placing player's colour) plus a white outline of
 *   what's about to be placed, centred on the pointer. Local: drawn immediately, offline-safe, same
 *   rationale as the drag ghost. Remote: driven by awareness's `cursor`
 *   field.
 */

import * as SelectionShared from './selection_shared.js';
import { colorMatrixValues, toolInitArgs } from './layer_toys.js';
import { previewResize as previewBounPosResize } from './layer_boun_pos.js';
import {
  previewResize     as previewDrawingResize,
  pivotRayOpacities,
} from './layer_drawing.js';
import { normalizeAngle, resolveRotation as elementRotation, rotationTransform } from './geometry.js';
import { LOCAL_ACTION_FILTER_ID, TOY_OUTLINE_FILTER_ID } from './defs.js';
import { getBowstringState, chargeOpacityFor, chargeRadiusFor, bowstringOrigin, ACTION_SQUARE_SIDE } from './layer_delight.js';
import { drawAsteriskGlyph, drawCrosshairGlyph, drawRotateGlyph, drawPivotGlyph } from './icons.js';

const SVGNS = 'http://www.w3.org/2000/svg';
const HANDLE_SIZE = 12;  // px in canvas-space
export const PAD = 6;    // selection ring padding
const HANDLE_HIT_PAD = 6; // extra px (canvas-space, pre-scale)
                          // added to the handle's own hit box
const PIVOT_SIZE = 9;     // px in canvas-space — the pivot handle's ray reach

const SELECTION_MODES = new Set([
  'sel-move', 'sel-resize', 'sel-resize-r', 'sel-rotate', 'sel-rotate-pivot', 'sel-action',
  'sel-rummage',
]);

// Rummage border: stroke A's dashes are each H's two uprights, stroke B's
// dash is the bar between them. Both are laid on one outline, B shifted by
// one upright so it starts where the first upright ends. Lengths are screen
// px; the renderer divides by view scale as the selection ring does.
const RUMMAGE_UPRIGHT = 2.5;
const RUMMAGE_BAR     = 12;
const RUMMAGE_GAP     = 18;
const RUMMAGE_PAD     = 5;
const RUMMAGE_RADIUS  = 10;
const RUMMAGE_UPRIGHT_HEIGHT = 6.5;
const RUMMAGE_BAR_THICKNESS  = 3;
const RUMMAGE_DIM_OPACITY    = 0.2;
const RUMMAGE_DIM_REACH      = 1e6;
const RUMMAGE_HATCH_SPACING  = 6;    // screen px between lines
const RUMMAGE_HATCH_WIDTH    = 1;
const RUMMAGE_HATCH_OPACITY  = 0.15;
const RUMMAGE_HATCH_HOT_OPACITY = 0.45;   // while a dragged toy's centre is past the border
const RUMMAGE_HATCH_ID       = 'rummage-hatch';

// Everything except the rounded-rect hole `r` (an outline's x/y/width/
// height/rx), as one even-odd path: a canvas-sized square with the hole cut out.
function rummageDimPath(r) {
  const R = RUMMAGE_DIM_REACH, { x, y, width: w, height: h, rx } = r;
  return `M ${-R} ${-R} H ${R} V ${R} H ${-R} Z ` +
    `M ${x + rx} ${y} h ${w - 2 * rx} a ${rx} ${rx} 0 0 1 ${rx} ${rx} v ${h - 2 * rx} ` +
    `a ${rx} ${rx} 0 0 1 ${-rx} ${rx} h ${-(w - 2 * rx)} a ${rx} ${rx} 0 0 1 ${-rx} ${-rx} ` +
    `v ${-(h - 2 * rx)} a ${rx} ${rx} 0 0 1 ${rx} ${-rx} Z`;
}


/**
 * The four resize corner points for a geo rect (already padded out to the
 * selection ring, same as renderLocalResizeSelection draws)
 */
export function resizeCorners(geo) {
  const { x, y, width, height } = geo;
  // order is [NW, NE, SE, SW] -- matching layer_toys.js's RESIZE_CORNER_*
  // constants and layer_drawing.js's corner-drag geometry
  return [
    { x: x - PAD,          y: y - PAD },          //NW
    { x: x + width + PAD,  y: y - PAD },          //NE
    { x: x + width + PAD,  y: y + height + PAD }, //SE
    { x: x - PAD,          y: y + height + PAD }, //SW
  ];
}

/**
 * The single radius-drag handle for a 'sel-resize-r' shape (currently just
 * circles): centered on the right edge of geo, padded out to the
 * selection ring same as resizeCorners. geo's centre is assumed fixed —
 * only the right edge moves as the radius changes.
 */
export function resizeRHandle(geo) {
  const { x, y, width, height } = geo;
  return { x: x + width + PAD, y: y + height / 2 };
}

/**
 * An invisible square giving a corner handle its grab area: HANDLE_SIZE/2 +
 * HANDLE_HIT_PAD screen px either side of (hx, hy), converted to canvas
 * space so grabbing feels the same at any zoom. Drawn before the visible
 * handle and carrying the same data-handle/data-corner, so a press on
 * either is the same press to canvas.js.
 */
function handleHit(hx, hy, scale, attrs) {
  const half = (HANDLE_SIZE / 2 + HANDLE_HIT_PAD) / scale;
  return el('rect', {
    x: hx - half, y: hy - half, width: half * 2, height: half * 2,
    fill: 'transparent', class: 'handleHit', ...attrs,
  });
}

// ── Selection modes ───────────────────────────────────────────────────────────
// Map<elId, { mode, color, grad }>, written by the local setters below.
export const SelectionModeLocal = new Map();
// Map<elId, { mode, peerName, color, gradId }>, rebuilt by syncFromAwareness
// from selection_shared.js's derive().
export const SelectionModeShared = new Map();

// ── Drag ghost state ──────────────────────────────────────────────────────────
// Local drags — managed imperatively; elements survive render() calls.
// Map<elId, { placeholderEl, ghostEl, ringEl, dx, dy }>
const _dragGhosts = new Map();

// Remote drags — rebuilt from awareness on each syncFromAwareness() call.
// Map<elId, { peerName, bboxX, bboxY, color, gradId }>
const _remoteDrags = new Map();

// Remote peers' "adding" cursors — clientId -> { x, y, tool, color }.
// Rebuilt from awareness on each syncFromAwareness() call.
const _remoteAddCursors = new Map();

// Local "adding" cursor — drawn immediately (not round-tripped through
// awareness), same rationale as the drag ghost above: works fully offline.
// { tool, groupEl } | null.
let _localAddCursor = null;

// Soft-lock "requested" indicator — Map<elId, { ts, requesterGradId }>
// for every element with an outstanding acquisition request, rebuilt on each
// syncFromAwareness() call from selection_shared.js's derive().
// Deliberately independent of the selection modes: an element can be
// contested regardless of whether it's mine, a peer's, or unselected from
// this client's point of view, so it's rendered as its own decoration
// rather than another mutually-exclusive `kind`.
let _requests = new Map();

// Remote bowstring charges, keyed by clientId. Rebuilt from awareness on
// each syncFromAwareness() call, but firstSeenAt is CARRIED OVER for a
// client that was already charging — that timestamp is what times the
// fade-in locally, so resetting it every sync would restart the fade on
// every awareness packet and it would never finish.
let _remoteBowstrings = new Map();
let _remoteChargeRafId = null;

// Remote double-click markers — clientId -> { x, y, gradId, color }.
// Rebuilt from awareness on each syncFromAwareness() call; the sender
// clears its `ping` field, which is what takes a marker down.
const _remotePings = new Map();
const PING_R       = 15;
const PING_DOT_R   = 5;
const PING_STROKE  = 3;

let App               = null;
let _selectionLocalEl = null;   // #selection_local <g>
let _selectionSharedEl = null;  // #selection_shared <g>
let _awarenessEl       = null;  // #awareness <g>
let _svgEl            = null;   // root <svg> — used to look up live toy DOM nodes for resize ghost cloning
let _myUserId         = null;   // this player's user.id — see user.js's grad-{id} convention

// ── Init ──────────────────────────────────────────────────────────────────────
export function init(appBus, svgElement, myUser = null) {
  App               = appBus;
  _svgEl            = svgElement;
  _selectionLocalEl = svgElement.querySelector('#selection_local');
  _selectionSharedEl = svgElement.querySelector('#selection_shared');
  _awarenessEl       = svgElement.querySelector('#awareness');
  _myUserId         = myUser?.id ?? null;

  // #local-action-filter: same colorMatrixValues() trick toy artwork uses,
  // tinting the action-affordance icon squares (see renderActionAffordance)
  // to the player's own color. Uses color, not a gradient — the filter
  // takes one flat color.
  if (myUser?.color) {
    const filterMatrix = document.querySelector(`#${LOCAL_ACTION_FILTER_ID} feColorMatrix`);
    if (filterMatrix) filterMatrix.setAttribute('values', colorMatrixValues(myUser.color));
  }
}

// This client's own gradient url(#...) reference — the canonical
// <linearGradient id="grad-{id}"> is created/kept current by user.js's
// upsertUserGradient, never by Overlay. Falls back to a flat color when
// no id is known (e.g. a story/test that never called init with one).
function _localGradUrl() {
  return _myUserId ? `url(#grad-${_myUserId})` : null;
}

// ── SelectionModeLocal setters ────────────────────────────────────────────────
/**
 * Called by App whenever the set of ids this client holds changes.
 * Clears all previous local/candidate/mode entries and sets 'local' for
 * each id in the Set. Works for N=0 (deselect), N=1, and N>1 uniformly —
 * the caller passes selectedIds and Overlay decides how to render it.
 */
export function localSelectionChanged(selectedIds) {
  SelectionModeLocal.clear();
  const color = App.user.color;
  const grad  = App.user.gradient;
  for (const id of selectedIds) {
    SelectionModeLocal.set(id, { mode: 'local', color, grad });
  }
  renderSelectionLocal();
}

// Demotes any existing selection-mode entry back to 'local', then
// promotes elId's own entry to `mode` if it's currently 'local'.
//
// Pass elId=null to leave everything 'local'.
// `mode` is one of SELECTION_MODES
export function setSelectionMode(elId, mode) {
  for (const [id, entry] of SelectionModeLocal) {
    if (SELECTION_MODES.has(entry.mode)) SelectionModeLocal.set(id, { ...entry, mode: 'local' });
  }
  if (elId) {
    const entry = SelectionModeLocal.get(elId);
    if (entry && entry.mode === 'local') SelectionModeLocal.set(elId, { ...entry, mode });
  }
  renderSelectionLocal();
}

// Whether the rummage hatch is lit, for a toy being dragged out past the
// border.
let _rummageHot = false;
export function setRummageHot(on) {
  if (_rummageHot === !!on) return;
  _rummageHot = !!on;
  renderSelectionLocal();
}

// Replaces any existing candidate entries; leaves 'local' and mode
// entries alone. A 'local' or mode entry always takes precedence over the
// candidate ring.
export function setHoverCandidates(ids) {
  for (const [id, entry] of SelectionModeLocal) {
    if (entry.mode === 'candidate') SelectionModeLocal.delete(id);
  }
  const color = App.user.color;
  const grad  = App.user.gradient;
  for (const id of ids) {
    const existing = SelectionModeLocal.get(id);
    if (existing && (existing.mode === 'local' || SELECTION_MODES.has(existing.mode))) continue;
    SelectionModeLocal.set(id, { mode: 'candidate', color, grad });
  }
  renderSelectionLocal();
}

// Clear all rubber-band candidate entries (called on box-select cancel or commit).
export function clearHoverCandidates() {
  for (const [id, entry] of SelectionModeLocal) {
    if (entry.mode === 'candidate') SelectionModeLocal.delete(id);
  }
  renderSelectionLocal();
}

// Called by App when awareness changes — rebuilds remote selection + drag entries
export function syncFromAwareness(awarenessStates, myClientId) {
  const shared = SelectionShared.derive(awarenessStates, myClientId);
  SelectionModeShared.clear();
  for (const [elId, entry] of shared.holders) SelectionModeShared.set(elId, entry);
  _requests = shared.requests;

  _remoteDrags.clear();
  _remoteAddCursors.clear();
  _remotePings.clear();

  const nextRemoteBowstrings = new Map();

  awarenessStates.forEach((state, clientId) => {
    if (clientId === myClientId) return;

    // The peer's <linearGradient id="grad-{id}"> is created/kept current
    // by user.js's upsertUserGradient (see app.js's syncUserVisuals) —
    // Overlay only ever references it by id, never creates it.
    const peer     = state?.user;
    const peerName = peer?.name ?? String(clientId);
    const color    = peer?.color ?? '#888';
    const gradId   = peer?.gradient?.c1 ? `grad-${peer.id}` : null;

    // Remote single drag ghost
    if (state?.drag?.elId) {
      _remoteDrags.set(state.drag.elId, {
        peerName,
        bboxX: state.drag.bboxX,
        bboxY: state.drag.bboxY,
        color,
        gradId,
      });
    }

    // Remote bowstring charge
    if (state?.bowstring?.elId) {
      const prev = _remoteBowstrings.get(clientId);
      nextRemoteBowstrings.set(clientId, {
        elId:  state.bowstring.elId,
        pull:  state.bowstring.pull ?? 0,
        gradId,
        // Same peer, same continuing gesture → keep the original start time.
        firstSeenAt: (prev && prev.elId === state.bowstring.elId)
          ? prev.firstSeenAt
          : performance.now(),
      });
    }

    // Remote multi drag ghosts — one entry per element
    if (Array.isArray(state?.multidrag?.elIds) && state.multidrag.elIds.length) {
      state.multidrag.elIds.forEach((elId, i) => {
        const offset = state.multidrag.offsets?.[i];
        if (!offset) return;
        _remoteDrags.set(elId, {
          peerName,
          bboxX: offset.bboxX,
          bboxY: offset.bboxY,
          color,
          gradId,
        });
      });
    }

    // Remote double-click marker
    if (typeof state?.ping?.x === 'number' && typeof state.ping.y === 'number') {
      _remotePings.set(clientId, { x: state.ping.x, y: state.ping.y, gradId, color });
    }

    // Remote add-cursor — peer is hovering/placing with a non-'select'
    // tool active. See "Add-cursor system" in the file header.
    if (state?.cursor && typeof state.cursor.x === 'number' && typeof state.cursor.y === 'number' && state.cursor.tool) {
      _remoteAddCursors.set(clientId, {
        x:     state.cursor.x,
        y:     state.cursor.y,
        tool:  state.cursor.tool,
        color,
      });
    }
  });
  _remoteBowstrings = nextRemoteBowstrings;
  renderSelectionShared();
  renderAwareness();
  _pumpRemoteCharge();
}

/**
 * Begin a local drag. Creates:
 *   - a dim <use> placeholder at the committed position (z-bottom of overlay)
 *   - a ghost <use> + ring that will be translated by updateLocalDragGhost()
 * No-op if a ghost for this elId already exists.
 */
export function startDragPlaceholder(elId) {
  if (!_selectionLocalEl || _dragGhosts.has(elId)) return;

  const href = `#${elId}`;

  // Dim copy at committed position — sits below everything in the overlay
  const placeholderEl = el('use', {});
  placeholderEl.setAttribute('href', href);
  placeholderEl.setAttribute('filter', 'url(#drag-placeholder-filter)');

  // Flying ghost — transform set by updateLocalDragGhost
  const ghostEl = el('use', { opacity: '0.85' });
  ghostEl.setAttribute('href', href);
  ghostEl.setAttribute('transform', 'translate(0, 0)');

  // Ring around the ghost — attributes set by _updateDragRing
  const ringEl = el('rect', {
    fill:   'none',
    class:  'drag-ring',
  });

  _dragGhosts.set(elId, { placeholderEl, ghostEl, ringEl, dx: 0, dy: 0 });
  renderSelectionLocal();
}

/**
 * Update the local drag ghost position.
 * (dx, dy) is the offset from the committed anchor in canvas-space.
 * Called on every pointermove during a drag.
 */
export function updateLocalDragGhost(elId, dx, dy) {
  const entry = _dragGhosts.get(elId);
  if (!entry || !_selectionLocalEl) return;
  entry.dx = dx;
  entry.dy = dy;
  entry.ghostEl.setAttribute('transform', `translate(${dx}, ${dy})`);
  _updateDragRing(entry, elId, App.getViewScale());
}

/**
 * End a local drag (commit or cancel). Removes all ghost elements and
 * triggers a render so selection rings reflect the current committed
 * position. Callers that commit a real change must call this AFTER that
 * change lands — this function's own render() just paints whatever the
 * DOM already shows, so calling it too early paints the pre-move
 * position. (Everything in a commit path runs synchronously with no
 * await in between, so there's no visible intermediate frame either way —
 * ordering here is about correctness, not flicker.)
 */
export function endDragPlaceholder(elId) {
  const entry = _dragGhosts.get(elId);
  if (!entry) return;
  entry.placeholderEl.remove();
  entry.ghostEl.remove();
  entry.ringEl.remove();
  _dragGhosts.delete(elId);
  renderSelectionLocal();
}

// ── Resize ghosts ────────────────────────────────────────────────────────────
// Local corner-drag resize — same rationale as the drag ghost above: the
// real element can be replaced mid-gesture when a peer's op rebuilds the
// layer's projection, so the live preview lives on a detached clone that
// survives render() calls, not the real element.
// Map<elId, { placeholderEl, ghostEl, ringEl }>
const _resizeGhosts = new Map();

/**
 * Begin a local resize. Creates a dim placeholder at the toy's committed
 * geometry (mirrors startDragPlaceholder) and a live clone of the toy's
 * current DOM to preview into. No-op if a ghost for this elId already
 * exists, or if the element can't be found/cloned.
 */
export function startResizeGhost(elId) {
  if (!_selectionLocalEl || _resizeGhosts.has(elId)) return;
  const liveEl = _svgEl?.querySelector(`[data-id="${elId}"]`);
  if (!liveEl) return;

  const placeholderEl = el('use', {});
  placeholderEl.setAttribute('href', `#${elId}`);
  placeholderEl.setAttribute('filter', 'url(#drag-placeholder-filter)');

  const ghostEl = liveEl.cloneNode(true);
  ghostEl.removeAttribute('id');
  ghostEl.setAttribute('opacity', '0.85');

  const ringEl = el('rect', { fill: 'none', class: 'selRing' });

  _resizeGhosts.set(elId, { placeholderEl, ghostEl, ringEl });
  renderSelectionLocal();
}

/**
 * Update the local resize ghost to (x, y, width, height) — canvas-space.
 * Mutates the clone directly: tt_wh_follow_resize children (toys), or
 * its own x/y/width/height or cx/cy/r (rects/circles). DOM-only.
 */
export function updateResizeGhost(elId, x, y, width, height) {
  const entry = _resizeGhosts.get(elId);
  if (!entry) return;
  const ghostSvg = entry.ghostEl.querySelector?.('svg');
  if (ghostSvg) {
    ghostSvg.setAttribute('x', x);
    ghostSvg.setAttribute('y', y);
    ghostSvg.setAttribute('width', width);
    ghostSvg.setAttribute('height', height);
    ghostSvg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    // Update all elements marked with tt_wh_follow_resize class
    for (const el of ghostSvg.querySelectorAll(`.${elId}__tt_wh_follow_resize`)) {
      el.setAttribute('width', width);
      el.setAttribute('height', height);
    }
  } else if (entry.ghostEl.getAttribute?.('data-module') === 'drawing') {
    // Drawing-layer shapes have no embedded <svg> to resize — the ghost
    // clone IS the shape. layer_drawing.js owns which attributes that means,
    // and re-derives a rotated shape's pivot from the new geometry.
    previewDrawingResize(entry.ghostEl, x, y, width, height);
  } else if (entry.ghostEl.getAttribute?.('data-module') === 'boun_pos') {
    // A boundary/pos-set ghost is a <g> with <path>/<text>(/<circle>...)
    // children rather than its own x/y/width/height.
    // A pos-set's grid has to be regenerated, not just stretched.
    previewBounPosResize(entry.ghostEl, x, y, width, height);
  }
  _sizeGhostRing(entry, x, y, width, height);
}

/**
 * A ghost's own selection ring: same geometry as the live one, pinned to
 * whatever the gesture is previewing rather than to the committed bbox, and
 * turned to match whatever rotation the ghost itself is carrying.
 */
function _sizeGhostRing(entry, x, y, width, height) {
  const scale  = App.getViewScale();
  const ringEl = entry.ringEl;
  ringEl.setAttribute('x',            x - PAD);
  ringEl.setAttribute('y',            y - PAD);
  ringEl.setAttribute('width',        width  + PAD * 2);
  ringEl.setAttribute('height',       height + PAD * 2);
  ringEl.setAttribute('rx',           10);
  ringEl.setAttribute('stroke',       _localGradUrl());
  ringEl.setAttribute('stroke-width', 2 / scale);
  // Resolved against what the gesture is previewing, not the committed
  // geometry — the pivot moves with the shape during a resize.
  const transform = rotationTransform(elementRotation(entry.ghostEl, { x, y, width, height }));
  if (transform) ringEl.setAttribute('transform', transform);
  else           ringEl.removeAttribute('transform');
}

/**
 * Update the local rotate ghost to `deg` — the rotate counterpart of
 * updateResizeGhost, sharing its ghost/placeholder pair. geo is the
 * element's committed (unrotated) bbox, which a rotation never changes.
 */
export function updateRotateGhost(elId, deg, geo) {
  const entry = _resizeGhosts.get(elId);
  if (!entry || !geo) return;
  // An explicit geom, not a shape-keyed getGeom default, keeps this
  // tagName-agnostic — a rotated <rect> ghost or a toy's <g> ghost alike.
  entry.ghostEl.setAttribute('data-rotate', String(normalizeAngle(deg)));
  const transform = rotationTransform(elementRotation(entry.ghostEl, geo));
  if (transform) entry.ghostEl.setAttribute('transform', transform);
  else           entry.ghostEl.removeAttribute('transform');
  _sizeGhostRing(entry, geo.x, geo.y, geo.width, geo.height);
}

/**
 * End a local resize (commit or cancel). Removes the ghost/placeholder/ring
 * and triggers a render so the (now-committed, or reverted) real element's
 * own selection ring takes over. Same ordering requirement as
 * endDragPlaceholder: call this AFTER a real size change lands, not before.
 */
export function endResizeGhost(elId) {
  const entry = _resizeGhosts.get(elId);
  if (!entry) return;
  entry.placeholderEl.remove();
  entry.ghostEl.remove();
  entry.ringEl.remove();
  _resizeGhosts.delete(elId);
  renderSelectionLocal();
}

// ── Edit-preview ghosts ──────────────────────────────────────────────────────
// Live preview for an in-progress Edit-panel gesture
//
// Changes no geometry — same rationale as the resize ghost above: the real
// element can be replaced mid-gesture when a peer's op rebuilds the layer's
// projection, so the live preview lives on a detached clone that survives
// render() calls, not the real element.
//
// Map<elId, { placeholderEl, ghostEl }>
const _ghosts = new Map();

/**
 * Begin a local edit preview. Creates a dim placeholder at the element's
 * committed state and a live clone to preview changes into.
 */
export function startGhost(elId) {
  if (!_selectionLocalEl || _ghosts.has(elId)) return;
  const liveEl = _svgEl?.querySelector(`[data-id="${elId}"]`);
  if (!liveEl) return;

  const placeholderEl = el('use', {});
  placeholderEl.setAttribute('href', `#${elId}`);
  placeholderEl.setAttribute('filter', 'url(#drag-placeholder-filter)');

  const ghostEl = liveEl.cloneNode(true);
  ghostEl.removeAttribute('id');

  _ghosts.set(elId, { placeholderEl, ghostEl });
  renderSelectionLocal();
}

/**
 * Hand the live ghost clone's DOM node to `mutate` so the caller can apply
 * whatever change it represents. Deliberately generic — overlay.js doesn't
 * know or care whether that means setting one attribute or rebuilding a
 * whole subtree of children
 */
export function updateGhost(elId, mutate) {
  const entry = _ghosts.get(elId);
  if (!entry) return;
  mutate(entry.ghostEl);
}

/**
 * End a local edit preview (commit or cancel). Removes the
 * ghost/placeholder and triggers a render so the (now-committed, or
 * reverted) real element takes over. Same ordering requirement as
 * endResizeGhost: call this AFTER a real change lands, not before.
 */
export function endGhost(elId) {
  const entry = _ghosts.get(elId);
  if (!entry) return;
  entry.placeholderEl.remove();
  entry.ghostEl.remove();
  _ghosts.delete(elId);
  renderSelectionLocal();
}

// ── Pivot drag preview ───────────────────────────────────────────────────────
// Where a pivot drag currently has the handle, before it commits. Module
// state rather than a DOM node, because each render draws the handle from
// state — same rationale as the bowstring charge below.
let _pivotPreview = null;   // { elId, fx, fy } | null

/** Set (or clear, with null) the live pivot position for elId. */
export function setPivotPreview(elId, pivot) {
  if (!pivot) {
    if (!_pivotPreview) return;
    _pivotPreview = null;
  } else {
    if (_pivotPreview?.elId === elId && _pivotPreview.fx === pivot.fx && _pivotPreview.fy === pivot.fy) return;
    _pivotPreview = { elId, fx: pivot.fx, fy: pivot.fy };
  }
  renderSelectionLocal();
}

// ── Drop-target hover
// The el id currently under a toy being dragged, or null. Set by
// App.move() on every pointermove while dragging a toy (re-hit-tested each
// time against the drop position, not the raw pointer); cleared on
// commit/cancel. A single id — at most one el can be the live drop target
let _dropTargetId = null;

/**
 * Called by App while dragging a toy, with the id of a .tt_contents-having
 * element currently under the drop position, or null.
 * Short circuits when the id is unchanged,
 * since this fires on every pointermove.
 */
export function setDropTargetHover(containerElId) {
  if (_dropTargetId === containerElId) return;
  _dropTargetId = containerElId;
  renderSelectionLocal();
}

// ── Render ────────────────────────────────────────────────────────────────────
export function render() {
  renderSelectionLocal();
  _selectionSharedKey = null;
  renderSelectionShared();
  renderAwareness();
}

// #selection_local: everything drawn from this client's own state. Awareness
// ticks never reach here, so its nodes are rebuilt only on local or doc change.
function renderSelectionLocal() {
  if (!_selectionLocalEl) return;
  // Collected rather than appended, then reconciled into the live layer, so
  // a node that is still wanted keeps its identity (see reconcile()).
  const next = [];
  const layer = { appendChild: (node) => (next.push(node), node) };

  const scale = App.getViewScale();

  // ── Dim placeholders — z-bottom ────────────────────────────────────────
  for (const entry of _dragGhosts.values()) {
    layer.appendChild(entry.placeholderEl);
  }
  for (const entry of _resizeGhosts.values()) {
    layer.appendChild(entry.placeholderEl);
  }
  for (const entry of _ghosts.values()) {
    layer.appendChild(entry.placeholderEl);
  }

  // ── Selection rings  ───────────────────────────────
  for (const [elId, entry] of SelectionModeLocal) {
    if (entry.mode === 'none') continue;
    const geo = App.getBBox(elId);
    if (!geo) continue;
    // getBBox is UNROTATED; furniture rides the element's own rotation so
    // the ring hugs the shape, not its axis-aligned bounds.
    const rot = App.getRotation?.(elId) ?? null;
    const parent = decorGroup(rot, elId, layer); // one group per element
    switch (entry.mode) {
      case 'local':
      case 'candidate':
      case 'sel-move':
        renderLocalSelection(geo, entry, scale, parent);
        break;
      case 'sel-resize':
        renderLocalResizeSelection(geo, entry, scale, rot, parent);
        break;
      case 'sel-resize-r':
        renderLocalResizeRSelection(geo, entry, scale, parent);
        break;
      case 'sel-rotate':
        renderLocalRotateSelection(geo, entry, scale, rot, parent);
        break;
      case 'sel-rotate-pivot':
        renderLocalRotateSelection(geo, entry, scale, rot, parent);
        renderPivotHandle(elId, geo, scale, parent);
        break;
      case 'sel-rummage':
        renderLocalRummage(geo, entry, scale, parent);
        break;
      case 'sel-action':
        renderLocalSelection(geo, entry, scale, parent);
        if (App.hasToyActions(elId)) renderActionAffordance(bowstringOrigin(geo, rot), scale, 'bowstring', layer, `bowstring:${elId}`);
        break;
    }
  }

  // ── Group action square — one for a multi-selection sharing a default action
  const group = App.getGroupAction?.();
  if (group) renderActionAffordance(group.origin, scale, 'groupAction', layer, 'group-action');

  // ── Drop-target hover — highlight on the el under the drop point
  if (_dropTargetId) {
    const geo = App.getBBox(_dropTargetId);
    if (geo) renderDropTargetHover(geo, scale, layer);
  }

  // ── Local drag ghosts + rings — z-top ──────────────────────────────────
  for (const [elId, entry] of _dragGhosts) {
    layer.appendChild(entry.ghostEl);
    layer.appendChild(entry.ringEl);
    _updateDragRing(entry, elId, scale);
  }

  // ── Local resize ghosts + rings — z-top ────────────────────────────────
  for (const entry of _resizeGhosts.values()) {
    layer.appendChild(entry.ghostEl);
    layer.appendChild(entry.ringEl);
  }

  // ── Local edit-preview ghosts — z-top ──────────────────────────────────
  for (const entry of _ghosts.values()) {
    layer.appendChild(entry.ghostEl);
  }

  const local = getBowstringState();
  if (local) drawCharge(local.elId, local.pull, local.heldMs, _localGradUrl(), scale, layer, local.elId);

  // Retained between renders, same as the drag/resize ghosts.
  if (_localAddCursor) layer.appendChild(_localAddCursor.groupEl);

  reconcile(_selectionLocalEl, next);
}

// What #selection_shared was last drawn from. Awareness ticks that change
// only peers' movement leave it equal, so the layer is left alone. render()
// clears it to force a redraw.
let _selectionSharedKey = null;

// Each open request's age when it was first drawn, `${elId}:${ts}` → ms.
// Its ring's animation-delay comes from this and never changes, so a redraw
// leaves the running CSS animation alone (see renderRequestedIndicator).
let _requestAges = new Map();

// #selection_shared: peers' claims and every open request. Reconciled like
// #selection_local, so a ring that is still wanted keeps its node.
function renderSelectionShared() {
  if (!_selectionSharedEl) return;
  const scale = App.getViewScale();
  const key = JSON.stringify([scale, [...SelectionModeShared], [..._requests]]);
  if (key === _selectionSharedKey) return;
  _selectionSharedKey = key;
  const next = [];
  const layer = { appendChild: (node) => (next.push(node), node) };

  for (const [elId, entry] of SelectionModeShared) {
    const geo = App.getBBox(elId);
    if (!geo) continue;
    renderRemoteSelection(geo, entry, scale, App.getRotation?.(elId) ?? null, layer, `remote:${elId}`);
  }

  // ── Requested/contested indicator — independent of the selection modes ──
  // Drawn regardless of who (if anyone) currently holds the element from
  // this client's point of view.
  const ages = new Map();
  for (const [elId, req] of _requests) {
    const ageKey = `${elId}:${req.ts}`;
    const age = _requestAges.get(ageKey) ?? Math.max(0, Date.now() - req.ts);
    ages.set(ageKey, age);
    const geo = App.getBBox(elId);
    if (!geo) continue;
    renderRequestedIndicator(geo, scale, App.getRotation?.(elId) ?? null, elId, req, age, layer);
  }
  _requestAges = ages;

  reconcile(_selectionSharedEl, next);
}

// #awareness: peers' movement. Rebuilt on every awareness tick.
function renderAwareness() {
  if (!_awarenessEl) return;
  const next = [];
  const layer = { appendChild: (node) => (next.push(node), node) };

  const scale = App.getViewScale();

  // ── Remote drag placeholders — z-bottom ────────────────────────────────
  for (const [elId] of _remoteDrags) {
    const ph = el('use', { 'data-key': `drag-ph:${elId}` });
    ph.setAttribute('href',   `#${elId}`);
    ph.setAttribute('filter', 'url(#drag-placeholder-filter)');
    layer.appendChild(ph);
  }

  // ── Remote drag ghosts + rings ─────────────────────────────────────────
  for (const [elId, drag] of _remoteDrags) {
    const bbox = App.getBBox(elId);
    if (!bbox) continue;
    const tdx = drag.bboxX - bbox.x; // relative to current committed
    const tdy = drag.bboxY - bbox.y;

    const ghostEl = el('use', { opacity: '0.85', 'data-key': `drag-ghost:${elId}` });
    ghostEl.setAttribute('href', `#${elId}`);
    ghostEl.setAttribute('transform', `translate(${tdx}, ${tdy})`);
    layer.appendChild(ghostEl);

    renderRemoteSelection(
      { x: drag.bboxX, y: drag.bboxY, width: bbox.width, height: bbox.height },
      { color: drag.color, gradId: drag.gradId, peerName: drag.peerName },
      scale,
      null,
      layer,
      `drag-ring:${elId}`,
    );
  }

  renderRemoteBowstringCharges(scale, layer);
  renderRemotePings(layer);
  renderRemoteAddCursors(layer);

  reconcile(_awarenessEl, next);
}

// ── Bowstring charge indicators ──────────────────────────────────────────────
// Read (never written) from layer_delight.js's live gesture state. Pull-based
// on purpose: the charge is redrawn every frame, so it reads from a source that
// outlives any one render. layer_delight.js's rAF loop calls
// App.requestOverlayRender() to keep this ticking even when the pointer isn't
// moving.
//
// Nothing here is persisted: pull and heldMs describe how someone is
// manipulating a toy right now, not what the toy is, so they stay out of
// the document entirely.

// Peers' charges are drawn like the local one (see renderSelectionLocal), in
// their own colour, with the fade timed from when this client first saw the
// charge rather than from the sender's clock.
function renderRemoteBowstringCharges(scale, layerEl) {
  const now = performance.now();
  for (const [clientId, bs] of _remoteBowstrings) {
    drawCharge(bs.elId, bs.pull, now - bs.firstSeenAt, `url(#${bs.gradId})`, scale, layerEl, `peer-${clientId}`);
  }
}

/**
 * While any peer is charging, keep repainting: their heldMs advances with
 * no awareness traffic at all (the sender stays quiet when the pointer
 * holds still), so nothing else would drive the fade forward. Self-cancels
 * as soon as the last remote charge clears.
 */
function _pumpRemoteCharge() {
  if (_remoteChargeRafId !== null) return;
  if (_remoteBowstrings.size === 0) return;
  const step = () => {
    _remoteChargeRafId = null;
    if (_remoteBowstrings.size === 0) return;
    renderAwareness();
    _remoteChargeRafId = requestAnimationFrame(step);
  };
  _remoteChargeRafId = requestAnimationFrame(step);
}

// `key` names this charge's nodes for reconcile(): one charge per key.
function drawCharge(elId, pull, heldMs, stroke, scale, layerEl, key) {
  const geo = App.getBBox(elId);
  if (!geo) return;
  const rot = App.getRotation?.(elId) ?? null;
  const origin = bowstringOrigin(geo, rot);

  const toyEl = _svgEl?.querySelector(`[data-id="${elId}"]`);
  const toySvgEl = toyEl?.querySelector('svg');

  // 1. Toy clone, fading in over its first half-second and then holding.
  //    Deep clone keeps the toy's own x/y/width/height/viewBox so it lands
  //    exactly on the original with no positioning math. Text is stripped
  //    so labels don't double up; any url(#...) inside still resolves,
  //    since SVG id lookup is document-global and the original outlives
  //    this clone.
  if (toySvgEl) {
    // Clones the toy's own <svg>, not the outer <g> its rotation actually
    // lives on — carry rot over via a wrapping <g> below.
    const clone = toySvgEl.cloneNode(true);
    clone.removeAttribute('id');
    clone.querySelectorAll('[id]').forEach(n => n.removeAttribute('id'));
    clone.querySelectorAll('text, tspan').forEach(n => n.remove());
    clone.setAttribute('class', 'bowstring-charge-clone');
    clone.setAttribute('opacity', chargeOpacityFor(heldMs).toFixed(3));
    clone.setAttribute('pointer-events', 'none');
    if (rot) {
      const wrap = el('g', { transform: `rotate(${rot.deg} ${rot.cx} ${rot.cy})`, 'data-key': `charge-clone:${key}` });
      wrap.appendChild(clone);
      layerEl.appendChild(wrap);
    } else {
      clone.setAttribute('data-key', `charge-clone:${key}`);
      layerEl.appendChild(clone);
    }
  }

  // 2. Charge circle in the player's own color, centred on the SE corner of
  //    the selection ring. Radius tracks pull distance and is capped; both
  //    are screen-space px, so /scale converts to the canvas space this
  //    layer draws in and the circle looks identical at any zoom.
  const r = chargeRadiusFor(pull);
  if (r > 0) {
    layerEl.appendChild(el('circle', {
      cx: origin.x,
      cy: origin.y,
      r:  r / scale,
      fill:   'none',
      stroke,
      'stroke-width': 2 / scale,
      class: 'bowstring-charge-ring',
      'data-key': `charge-ring:${key}`,
    }));
  }
}

// Refresh a local drag ring's geometry from the committed bbox + current
// dx/dy. The ghost (a rotated <use>, translated by dx/dy) is a rigid-body
// move; the ring, a plain <rect> with no transform to inherit, matches it
// by rotating about the centre shifted by that same (dx,dy) — equivalent
// to rotate-then-translate for a rigid translation.
function _updateDragRing(entry, elId, scale) {
  const bbox = App.getBBox(elId);
  if (!bbox) return;
  const { dx, dy, ringEl } = entry;
  ringEl.setAttribute('x',                  bbox.x + dx - PAD);
  ringEl.setAttribute('y',                  bbox.y + dy - PAD);
  ringEl.setAttribute('width',              bbox.width  + PAD * 2);
  ringEl.setAttribute('height',             bbox.height + PAD * 2);
  ringEl.setAttribute('rx',                 4);
  ringEl.setAttribute('fill',               'none');
  ringEl.setAttribute('stroke',             _localGradUrl());
  ringEl.setAttribute('stroke-width',       2 / scale);
  ringEl.setAttribute('stroke-dasharray',   `${6 / scale} ${3 / scale}`);

  const rot = App.getRotation?.(elId) ?? null;
  if (rot) ringEl.setAttribute('transform', `rotate(${rot.deg} ${rot.cx + dx} ${rot.cy + dy})`);
  else     ringEl.removeAttribute('transform');
}

/**
 * The <g> one element's selection furniture is appended to, keyed by the
 * element so reconcile() keeps it across renders, and turned with the
 * element when it is rotated. `rot` is a resolved rotation ({ deg, cx, cy })
 * or null — layers that don't rotate report none and everything below
 * takes the untransformed path unchanged.
 */
function decorGroup(rot, elId, layerEl) {
  const g = el('g', { 'data-key': `sel:${elId}`, ...(rot && { transform: rotationTransform(rot) }) });
  layerEl.appendChild(g);
  return g;
}

// The eight directions CSS resize cursors come in, 45° apart, clockwise on
// screen — so stepping forward through this list is stepping clockwise.
const COMPASS = ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw'];

// Which way a handle's drag runs, before the shape's own rotation is added.
// A resize corner moves along the radius, out from the centre. A rotating
// corner travels along the tangent — the perpendicular, which for a corner
// is the other diagonal.
const HANDLE_AXIS = {
  resize: { nw: 'nw', ne: 'ne', se: 'se', sw: 'sw' },
  rotate: { nw: 'ne', ne: 'nw', se: 'sw', sw: 'se' },
};

/**
 * The cursor for a handle at `corner` of a shape turned `deg` degrees, in
 * mode `kind` ('resize' | 'rotate'). The handle is drawn rotated with the
 * shape, so the direction it drags along turns with it too; a static CSS
 * rule per corner would be right only at 0°. Rounded to the nearest 45°,
 * which is as fine as the cursor set goes.
 */
export function handleCursor(corner, deg, kind) {
  const axis = HANDLE_AXIS[kind]?.[corner];
  if (!axis) return null;
  const steps = Math.round((deg || 0) / 45);
  return `${COMPASS[(COMPASS.indexOf(axis) + steps % 8 + 8) % 8]}-resize`;
}

function renderLocalSelection(geo, entry, scale, parent) {
  const { x, y, width, height } = geo;
  const stroke = _localGradUrl();
  const ring = el('rect', {
    x:      x - PAD,
    y:      y - PAD,
    width:  width  + PAD * 2,
    height: height + PAD * 2,
    rx:     4,
    fill:           'none',
    stroke,
    'stroke-width': 2 / scale,
    class:          'selRing',
  });
  parent.appendChild(ring);

}

// The diagonal-line tile laid over the dim, sized in screen px like the rest
// of the border.
function rummageHatchDefs(scale) {
  const size = RUMMAGE_HATCH_SPACING / scale;
  const pattern = el('pattern', {
    id: RUMMAGE_HATCH_ID, width: size, height: size,
    patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)',
  });
  pattern.appendChild(el('line', {
    x1: 0, y1: 0, x2: 0, y2: size,
    stroke: 'var(--text)',
    'stroke-width': RUMMAGE_HATCH_WIDTH / scale,
  }));
  const defs = el('defs', {});
  defs.appendChild(pattern);
  return defs;
}

function renderLocalRummage(geo, entry, scale, parent) {
  const { x, y, width, height } = geo;
  const stroke = _localGradUrl() ?? entry.color ?? 'var(--info)';
  const u = RUMMAGE_UPRIGHT / scale;
  const bar = RUMMAGE_BAR / scale;
  const gap = RUMMAGE_GAP / scale;
  const pad = RUMMAGE_PAD / scale;
  const outline = {
    x:      x - pad,
    y:      y - pad,
    width:  width  + pad * 2,
    height: height + pad * 2,
    rx:     RUMMAGE_RADIUS,
    fill:   'none',
    stroke,
    'stroke-linecap': 'butt',
  };
  const g = el('g', { class: 'rummageRing' });
  g.appendChild(el('path', {
    class:          'rummageDim',
    d:              rummageDimPath(outline),
    fill:           '#000',
    'fill-opacity': RUMMAGE_DIM_OPACITY,
    'fill-rule':    'evenodd',
    'data-handle':  'rummage-exit',
  }));
  g.insertBefore(rummageHatchDefs(scale), g.firstChild);
  g.appendChild(el('path', {
    class:  _rummageHot ? 'rummageHatch hot' : 'rummageHatch',
    d:      rummageDimPath(outline),
    fill:   `url(#${RUMMAGE_HATCH_ID})`,
    'fill-rule': 'evenodd',
    opacity: _rummageHot ? RUMMAGE_HATCH_HOT_OPACITY : RUMMAGE_HATCH_OPACITY,
  }));
  g.appendChild(el('rect', {
    ...outline,
    class:              'rummageUprights',
    'stroke-width':     RUMMAGE_UPRIGHT_HEIGHT / scale,
    'stroke-dasharray': `${u} ${bar} ${u} ${gap}`,
  }));
  g.appendChild(el('rect', {
    ...outline,
    class:               'rummageBar',
    'stroke-width':      RUMMAGE_BAR_THICKNESS / scale,
    'stroke-dasharray':  `${bar} ${2 * u + gap}`,
    'stroke-dashoffset': -u,
  }));
  parent.appendChild(g);
}

function renderLocalResizeSelection(geo, entry, scale, rot, parent) {
  const { x, y, width, height } = geo;
  const stroke = (entry.grad ? (_localGradUrl() ?? entry.color ?? 'var(--info)') : (entry.color ?? 'var(--info)'));
  const ring = el('rect', {
    x:      x - PAD,
    y:      y - PAD,
    width:  width  + PAD * 2,
    height: height + PAD * 2,
    rx:     10,
    fill:           'none',
    stroke,
    'stroke-width': 2 / scale,
    class:          'selRing',
  });
  parent.appendChild(ring);

  // Build corner handles
  const side_len = HANDLE_SIZE / scale;
  const corners = ['nw', 'ne', 'se', 'sw'];
  for (let i = 0; i < resizeCorners(geo).length; i++) {
    const { x: hx, y: hy } = resizeCorners(geo)[i];
    const cursor = handleCursor(corners[i], rot?.deg ?? 0, 'resize');
    const hit = handleHit(hx, hy, scale, { 'data-handle': 'resize', 'data-corner': corners[i] });
    hit.style.cursor = cursor;
    parent.appendChild(hit);
    const handle = el('rect', {
      x: hx - side_len / 2,
      y: hy - side_len / 2,
      width: side_len,
      height: side_len,
      rx: 3 / scale,
      fill: 'var(--surface-solid)', stroke: 'var(--info)',
      'stroke-width': 1.5 / scale,
      class: 'handle',
      'data-handle': 'resize',
      'data-corner': corners[i],
    });
    handle.style.cursor = cursor;
    parent.appendChild(handle);
  }
}

/**
 * The pivot a shape turns about, drawn as a centre dot with up to eight
 * radiating lines. Each ray fades as the pivot nears the edge it points at,
 * which keeps the handle legible against the rotate handles: a pivot
 * dragged into a corner has already dropped every ray pointing at it.
 */
function renderPivotHandle(elId, geo, scale, parent) {
  const committed = App.getPivot?.(elId);
  if (!committed) return;
  // Mid-drag: the shape itself never moves, so the handle is all there is to preview.
  const dragged = _pivotPreview?.elId === elId ? _pivotPreview : null;
  const pivot = dragged
    ? { fx: dragged.fx, fy: dragged.fy,
        cx: geo.x + dragged.fx * geo.width, cy: geo.y + dragged.fy * geo.height }
    : committed;
  // Drawn after the rotate handles, so a pivot parked on a corner is the
  // one a press there lands on: it is the smaller, more deliberate target.
  const g = el('g', { class: 'pivotHandle', 'data-handle': 'pivot' });
  // Invisible circle giving the handle its grab radius: the rays/dot below
  // it opt out of pointer-events, and a <g> has no geometry of its own to
  // hover or press.
  g.appendChild(el('circle', {
    cx: pivot.cx, cy: pivot.cy, r: (PIVOT_SIZE / 2 + HANDLE_HIT_PAD) / scale,
    fill: 'transparent',
  }));
  drawPivotGlyph(pivot.cx, pivot.cy, PIVOT_SIZE / scale, g, pivotRayOpacities(pivot.fx, pivot.fy));
  parent.appendChild(g);
}

/**
 * Same selection ring as renderLocalResizeSelection, but the four corner
 * handles are ROUND and carry a circular-arrow glyph instead of being plain
 * squares — the one visual cue that says this drag spins the shape rather
 * than stretching it. Shared by both 'sel-rotate' and 'sel-rotate-pivot'.
 */
function renderLocalRotateSelection(geo, entry, scale, rot, parent) {
  const { x, y, width, height } = geo;
  const stroke = (entry.grad ? (_localGradUrl() ?? entry.color ?? 'var(--info)') : (entry.color ?? 'var(--info)'));
  parent.appendChild(el('rect', {
    x:      x - PAD,
    y:      y - PAD,
    width:  width  + PAD * 2,
    height: height + PAD * 2,
    rx:     10,
    fill:           'none',
    stroke,
    'stroke-width': 2 / scale,
    class:          'selRing',
  }));

  // A shade larger than the resize squares — both because a disc reads
  // smaller than a square of the same span, and because the arrow inside
  // needs the room to be legible. Still well inside handleHit's grab
  // square, which both modes share.
  const r = (HANDLE_SIZE * 0.62) / scale;
  const corners = ['nw', 'ne', 'se', 'sw'];
  resizeCorners(geo).forEach(({ x: hx, y: hy }, i) => {
    // The disc and its glyph ride together in one <g> so the whole handle
    // is addressable as a unit (and so the glyph never takes the pointer
    // away from the disc under it).
    const handle = el('g', { class: 'handle rotateHandle', 'data-handle': 'rotate', 'data-corner': corners[i], 'data-rotate-handle': '' });
    handle.style.cursor = handleCursor(corners[i], rot?.deg ?? 0, 'rotate');
    handle.appendChild(handleHit(hx, hy, scale, {}));
    handle.appendChild(el('circle', {
      cx: hx, cy: hy, r,
      fill: 'var(--surface-solid)', stroke: 'var(--info)',
      'stroke-width': 1.5 / scale,
    }));
    drawRotateGlyph(hx, hy, r * 0.46, handle);
    parent.appendChild(handle);
  });
}

/**
 * Same selection ring as renderLocalResizeSelection, but a single
 * radius-drag handle centered on the right edge instead of four corner
 * handles — used for the 'sel-resize-r' mode (currently: circles).
 */
function renderLocalResizeRSelection(geo, entry, scale, parent) {
  const { x, y, width, height } = geo;
  const stroke = (entry.grad ? (_localGradUrl() ?? entry.color ?? 'var(--info)') : (entry.color ?? 'var(--info)'));
  const ring = el('rect', {
    x:      x - PAD,
    y:      y - PAD,
    width:  width  + PAD * 2,
    height: height + PAD * 2,
    rx:     10,
    fill:           'none',
    stroke,
    'stroke-width': 2 / scale,
    class:          'selRing',
  });
  parent.appendChild(ring);

  const side_len = HANDLE_SIZE / scale;
  const { x: hx, y: hy } = resizeRHandle(geo);
  parent.appendChild(handleHit(hx, hy, scale, { 'data-handle': 'resize', 'data-corner': 'r' }));
  parent.appendChild(el('rect', {
    x: hx - side_len / 2,
    y: hy - side_len / 2,
    width: side_len,
    height: side_len,
    rx: 3 / scale,
    fill: 'var(--surface-solid)', stroke: 'var(--info)',
    'stroke-width': 1.5 / scale,
    class: 'handle',
    'data-handle': 'resize',
    'data-corner': 'r',
  }));
}

// ── Action-mode affordance ───────────────────────────────────────────────────
// Render a single rounded-corner icon square — asterisk (*), the bowstring
// handle's resting state
function renderActionAffordance(origin, scale, groupClass, layerEl, key) {
  const side = ACTION_SQUARE_SIDE / scale;
  // Drawn in the layer, not the rotated decorGroup, so it stays upright at
  // layer_delight.js's bowstringOrigin like the live handle. The
  // <g class="bowstring"> wrapper makes square plus glyph one unit; the live
  // gesture lives in #delight-layer.
  drawActionSquare(origin, side, scale, groupClass, layerEl, key);
}

// The data-handle each clickable square carries, read by canvas.js's
// pointerdown.
const ACTION_SQUARE_HANDLES = { bowstring: 'bowstring', groupAction: 'group-action' };

function drawActionSquare({ x: cx, y: cy }, side, scale, groupClass, host, key) {
  const handle = ACTION_SQUARE_HANDLES[groupClass];
  const parent = groupClass
    ? el('g', { class: groupClass, ...(handle && { 'data-handle': handle }), ...(key && { 'data-key': key }) })
    : host;
  parent.appendChild(el('rect', {
    x: cx - side / 2, y: cy - side / 2,
    width: side, height: side,
    rx: side * 0.25,
    fill:   'white',
    filter: `url(#${LOCAL_ACTION_FILTER_ID})`,
    class:  'actionSquare',
  }));
  drawAsteriskGlyph(cx, cy, side, parent);
  if (parent !== host) host.appendChild(parent);
}

function renderRemoteSelection(geo, entry, scale, rot, layerEl, key = null) {
  const { x, y, width, height } = geo;
  const group = el('g', { class: 'remote-sel', ...(key && { 'data-key': key }) });

  // Ring strokes with the peer's own <linearGradient id="grad-{id}"> (see
  // user.js's upsertUserGradient) when one is available; solid color is
  // only a fallback for peers who haven't broadcast a gradient.
  const stroke = (entry.gradId ? `url(#${entry.gradId})` : (entry.color ?? '#888'));
  const ring = el('rect', {
    x:      x - PAD,
    y:      y - PAD,
    width:  width  + PAD * 2,
    height: height + PAD * 2,
    rx:     6,
    fill:           'none',
    stroke,
    'stroke-width': 1.5 / scale,
    'stroke-dasharray': `${4 / scale} ${3 / scale}`,
  });
  // Only the ring rides the rotation — the peer name label stays upright
  // and readable however the element is turned.
  if (rot) ring.setAttribute('transform', rotationTransform(rot));
  group.appendChild(ring);

  // Peer name label above the ring
  const name = entry.peerName ?? '?';
  const lx   = x - PAD;
  const ly   = y - PAD - 4 / scale;
  const fs   = 9 / scale;
  const bgW  = name.length * 6.5 / scale + 8 / scale;
  const bgH  = 13 / scale;

  group.appendChild(el('rect', {
    x: lx, y: ly - bgH,
    width: bgW, height: bgH,
    fill: entry.color, rx: 2 / scale,
  }));

  const txt = document.createElementNS(SVGNS, 'text');
  txt.setAttribute('x',           lx + 4 / scale);
  txt.setAttribute('y',           ly - 2 / scale);
  txt.setAttribute('font-size',   fs);
  txt.setAttribute('font-family', 'ui-monospace, Menlo, monospace');
  txt.setAttribute('fill',        '#0c0c0f');
  txt.textContent = name;
  group.appendChild(txt);

  layerEl.appendChild(group);
}

// The request ring's geometry. Gap and radius are canvas units, like PAD,
// so the ring always clears the holder's own ring; the width is screen px.
const REQUEST_RING_PAD    = 10;
const REQUEST_RING_RADIUS = 6;
const REQUEST_RING_WIDTH  = 6;

// Contested/"requested" indicator — a ring in the requester's own gradient
// that draws itself on clockwise from the top-left over the request window,
// then repeats (ui.css's request-ring keyframes). Drawn on top of whatever
// else is rendered for the element (my ring, a peer's, or nothing at all).
// pathLength="1" lets the CSS animate stroke-dashoffset from 1 to 0 at any
// size. The animation-delay starts it as far in as the request already was
// when first drawn. Without a known requester gradient it is the warn
// colour.
function renderRequestedIndicator(geo, scale, rot, elId, req, ageMs, layerEl) {
  const pad = REQUEST_RING_PAD;
  const x = geo.x - pad, y = geo.y - pad;
  const w = geo.width + pad * 2, h = geo.height + pad * 2;
  const r = Math.min(REQUEST_RING_RADIUS, w / 2, h / 2);
  const ring = el('path', {
    d: `M ${x + r} ${y} H ${x + w - r} A ${r} ${r} 0 0 1 ${x + w} ${y + r} `
     + `V ${y + h - r} A ${r} ${r} 0 0 1 ${x + w - r} ${y + h} `
     + `H ${x + r} A ${r} ${r} 0 0 1 ${x} ${y + h - r} `
     + `V ${y + r} A ${r} ${r} 0 0 1 ${x + r} ${y}`,
    pathLength:     1,
    fill:           'none',
    stroke:         req.requesterGradId ? `url(#${req.requesterGradId})` : 'var(--warn)',
    'stroke-width': REQUEST_RING_WIDTH / scale,
    class:          'requestedRing',
    style:          `animation-delay: ${-ageMs}ms`,
    'data-key':     `request:${elId}`,
  });
  if (rot) ring.setAttribute('transform', rotationTransform(rot));
  layerEl.appendChild(ring);
}

function renderDropTargetHover(geo, scale, layerEl) {
  const { x, y, width, height } = geo;
  const ring = el('rect', {
    x:      x - PAD,
    y:      y - PAD,
    width:  width  + PAD * 2,
    height: height + PAD * 2,
    rx:     6,
    fill:               'var(--warn-soft)',
    stroke:             'var(--warn)',
    'stroke-width':     2.5 / scale,
    class:              'dropTargetRing',
    'data-key':         'drop-target',
  });
  layerEl.appendChild(ring);
}

// ── SVG element factory ─────────────────────────────────────────────────────
// ── Add-cursor (awareness crosshair + placement preview) ─────────────────────
// See "Add-cursor system" in the file header.
const ADD_CURSOR_ARM           = 12; // crosshair half-length, canvas-space units

// Cache of parsed preview templates, keyed by tool name — avoids re-parsing
// the icon markup string on every pointermove. Only successful builds are
// cached; a not-yet-fetched result (App.getToolPreviewMarkup returns null)
// is retried on the next call rather than permanently remembered as
// "no preview", since the underlying fetch (kicked off by ui.js the first
// time that tool's pill icon rendered) may still be in flight.
const _addCursorPreviewTemplates = new Map(); // toolName -> SVGSVGElement

function _addCursorPreviewTemplate(toolName) {
  const cached = _addCursorPreviewTemplates.get(toolName);
  if (cached) return cached;

  const markup = App.getToolPreviewMarkup(toolName);
  if (!markup) return null;

  const src = new DOMParser().parseFromString(markup, 'image/svg+xml').documentElement;
  if (!src || src.nodeName !== 'svg') return null;

  // The toy's own size, as placed; viewBox dims for an icon without one.
  const vb = src.getAttribute('viewBox')?.split(/[\s,]+/).map(Number);
  const width  = parseFloat(src.getAttribute('width'))  || vb?.[2] || 24;
  const height = parseFloat(src.getAttribute('height')) || vb?.[3] || 24;
  const template = el('svg', {
    width,
    height,
    x:       -width / 2,
    y:       -height / 2,
    viewBox: src.getAttribute('viewBox') || `0 0 ${width} ${height}`,
    class:   'addCursorClone',
  });
  // Scripts are stripped — this is a decorative preview, not a live toy
  // instance. Real placement (App.commitToy) is what actually activates a
  // toy's namespace.
  for (const child of Array.from(src.childNodes)) {
    if (child.nodeName?.toLowerCase() === 'script') continue;
    template.appendChild(document.importNode(child, true));
  }
  _addCursorPreviewTemplates.set(toolName, template);
  return template;
}

// What the local player's tool would place, with its current options
// (App.toolPreview), at full size and centred on the origin. Null for a
// tool with no preview.
function _localPreviewClone(tool) {
  const preview = App.toolPreview(tool);
  if (!preview) return null;
  const wrap = el('g', { class: 'addCursorClone' });
  wrap.appendChild(preview);
  return wrap;
}

// Builds one add-cursor group: (if a preview is available) the clone's
// outline centred on the local origin, then a crosshair over it. The clone
// is the local player's own preview when local, else the tool's untinted
// template. The outline filter sits on a wrapper outside the toy's own
// viewBox, so its stroke width is in canvas units. Position on the canvas
// is left to the caller (a transform on the returned group).
function _buildAddCursorGroup(tool, color, local = false) {
  const groupEl = el('g', { class: 'add-cursor' });
  const outlineEl = el('g', { filter: `url(#${TOY_OUTLINE_FILTER_ID})` });
  const localClone = local ? _localPreviewClone(tool) : null;
  if (localClone) {
    outlineEl.appendChild(localClone);
  } else {
    const template = _addCursorPreviewTemplate(tool);
    if (template) {
      outlineEl.appendChild(template.cloneNode(true));
    }
  }
  if (outlineEl.firstChild) groupEl.appendChild(outlineEl);
  drawCrosshairGlyph(0, 0, ADD_CURSOR_ARM, groupEl, color);
  return groupEl;
}

/**
 * Update the local add-cursor position. Called by App on every
 * pointermove while a non-'select' tool is active — including while just
 * hovering, before any gesture has started. Rebuilds the group only when
 * the tool changes (a new preview clone is needed); otherwise just
 * repositions the existing one.
 */
export function updateLocalAddCursor(x, y, tool) {
  if (!_selectionLocalEl) return;
  const def = App.getTool(tool);
  const initArgs = def?.toyType ? toolInitArgs(def, App.getToolParams(tool), App.user.color) : null;
  const key = JSON.stringify(initArgs);
  if (!_localAddCursor || _localAddCursor.tool !== tool || _localAddCursor.key !== key) {
    _localAddCursor?.groupEl.remove();
    const groupEl = _buildAddCursorGroup(tool, App.user.color, true);
    _localAddCursor = { tool, key, groupEl };
    _selectionLocalEl.appendChild(groupEl);
  }
  _localAddCursor.groupEl.setAttribute('transform', `translate(${x}, ${y})`);
}

// Ends the local add-cursor (tool switched back to 'select', or pointer
// left the canvas).
export function clearLocalAddCursor() {
  _localAddCursor?.groupEl.remove();
  _localAddCursor = null;
}

// Draws one group per remote peer currently in an add-tool, from
// _remoteAddCursors. Called at the end of renderAwareness() — z-top, like the
// bowstring charge.
function renderRemoteAddCursors(layerEl) {
  for (const [clientId, cursor] of _remoteAddCursors) {
    const groupEl = _buildAddCursorGroup(cursor.tool, cursor.color);
    groupEl.setAttribute('transform', `translate(${cursor.x}, ${cursor.y})`);
    groupEl.setAttribute('data-key', `cursor:${clientId}`);
    layerEl.appendChild(groupEl);
  }
}

// A dot inside a ring, in the peer's gradient, where they double-clicked.
function renderRemotePings(layerEl) {
  for (const [clientId, ping] of _remotePings) {
    const paint = ping.gradId ? `url(#${ping.gradId})` : ping.color;
    const g = el('g', { class: 'remote-ping', 'data-key': `ping:${clientId}`, 'pointer-events': 'none' });
    g.appendChild(el('circle', { cx: ping.x, cy: ping.y, r: PING_DOT_R, fill: paint }));
    g.appendChild(el('circle', {
      cx: ping.x, cy: ping.y, r: PING_R, fill: 'none', stroke: paint, 'stroke-width': PING_STROKE,
    }));
    layerEl.appendChild(g);
  }
}

/**
 * Makes layerEl's children exactly `next`, in order. A wanted node that is
 * already a child (a retained ghost) stays put; a fresh node whose data-key
 * matches a current child is patched onto that child instead of replacing
 * it. Either way the node keeps its identity, and with it any CSS
 * transition or animation running on it. Everything else is removed.
 */
function reconcile(layerEl, next) {
  const byKey = new Map();
  for (const child of layerEl.children) {
    const key = child.getAttribute('data-key');
    if (key) byKey.set(key, child);
  }
  const keep = next.map((node) => {
    if (node.parentNode === layerEl) return node;
    const old = byKey.get(node.getAttribute('data-key'));
    if (!old || old.localName !== node.localName) return node;
    patch(old, node);
    return old;
  });
  const wanted = new Set(keep);
  for (const child of [...layerEl.children]) if (!wanted.has(child)) child.remove();
  keep.forEach((node, i) => {
    if (layerEl.children[i] !== node) layerEl.insertBefore(node, layerEl.children[i] ?? null);
  });
}

// Makes `old` match `fresh` in place: attributes, then children by
// position, patching each pair of the same tag and replacing the rest. A
// mode change that adds handles to a ring keeps the ring.
function patch(old, fresh) {
  for (const { name } of [...old.attributes]) if (!fresh.hasAttribute(name)) old.removeAttribute(name);
  for (const { name, value } of fresh.attributes) if (old.getAttribute(name) !== value) old.setAttribute(name, value);
  const b = [...fresh.children];
  if (!b.length && !old.children.length) {
    if (old.textContent !== fresh.textContent) old.textContent = fresh.textContent;
    return;
  }
  b.forEach((child, i) => {
    const mine = old.children[i];
    if (!mine) old.appendChild(child);
    else if (mine.localName === child.localName) patch(mine, child);
    else mine.replaceWith(child);
  });
  while (old.children.length > b.length) old.lastElementChild.remove();
}

function el(tag, attrs) {
  const node = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  return node;
}
