/**
 * app.js — togetherness application bus
 *
 * Wires the modules together through a narrow interface.
 *
 * Roles:
 *   - Initialise all modules and inject this bus object as their sole dependency
 *   - Translate canvas events → CRDT writes
 *   - Translate CRDT/awareness changes → render calls
 *   - Answer read queries from ui.js and overlay.js
 *   - Maintain the undo stack (since it spans canvas + drawing layer)
 *
 * Usage in index.html:
 *   <script type="module">
 *     import { boot } from '/app.js';
 *     boot(...)
 *   </script>
 */

import { initIcons }                              from './icons.js';
import { rotatePoint }                            from './geometry.js';
import * as Background                            from './layer_background.js';
import * as BounPos                               from './layer_boun_pos.js';
import * as Drawing                               from './layer_drawing.js';
import * as Toys                                  from './layer_toys.js';
import { setToyRegistry, paletteTools }           from './toy_registry.js';
import { tablesAPI }                              from './tables.js';
import * as OpDag                                 from './op_dag.js';
import * as OpHead                                from './op_head.js';
import * as OpCheckpoint                          from './op_checkpoint.js';
import * as OpPrune                               from './op_prune.js';
import * as OpLayer                               from './op_layer.js';
import * as OpHistory                             from './op_history.js';
import { opLayers, getOpLayer }                   from './op_layers.js';
import * as User                                  from './user.js';
import * as Trace                                 from './trace.js';
import * as Storage                               from './storage.js';
import { SELECT_TOOL, paramDefaults } from './tools-schema.js';
import * as UI                                    from './ui.js';
import * as Canvas                                from './canvas.js';
import * as Overlay                               from './overlay.js';
import * as Delight                               from './layer_delight.js';
import { NO_PULL_DIRECTION }                     from './delight_toy.js';
import * as Radial                                from './ui_radial.js';
import * as Rummage                               from './rummage.js';
import * as Attention                             from './layer_attention.js';
import * as Events                                from './events.js';
import { entityGradient }            from './entity_gradient.js';
import { isElementHeldByOther, computeTickActions } from './soft_lock.js';
import * as Selection                              from './selection.js';
import * as SelectionLocal                         from './selection_local.js';
import * as ExternalServices                      from './external_services.js';


// Diagnostic logging — opt-in via ?debug=1 in the URL
const DEBUG = typeof location !== 'undefined'
  && new URLSearchParams(location.search).get('debug') === '1';



// ── Internal app state ────────────────────────────────────────────────────────
let _ydoc, _yMeta,
    _awareness, _provider;

// Layers — the canonical LayerAPI dispatch table, built once at boot() once
// the ydoc exists. Maps the data-module value stamped on each rendered SVG
// element ('drawing'|'toys'|'boun_pos'), which is also the op layer's name,
// to that layer's API (OpLayer.makeOpLayerAPI). See moduleForElement() for
// the lookup key.
let _Layers = {};

// Per-layer visibility (local state, not synced).
const _layerVisibility = {
  'background': true,
  'boun_pos':   true,
  'toys':       true,
  'drawing':    true,
};
let _tableId, _isCreator;
let _svgEl;
let _activeLayer  = 'toys';

// Transport facts the provider reports through events and never exposes as
// readable state. Mirrored here purely so the Debug panel can show what the
// connection is doing right now, not only what it did.
const _netStatus = { connected: false, synced: false, webrtcPeers: 0, bcPeers: 0, signaling: [], signalingConns: [] };

// Called whenever the held-id SET has changed (not just a bid or a mode),
// before SelectionLocal broadcasts it.
function _onHeldChanged(held, prevHeld) {
  // Deselecting to nothing is an intent signal - good time to try checkpointing
  if (prevHeld.length > 0 && held.size === 0) {
    for (const layer of opLayers()) maybeIdleCheckpoint(layer, 'deselect');
  }
  Overlay.localSelectionChanged(held);
  // The active mode is already reconciled by this point, so this is pure
  // rendering. Still needed even when the mode is unchanged, since
  // localSelectionChanged just reset every claimed id to 'local'.
  _renderSelectionMode();
  UI.onSelectionChanged(held);
}

// ── Selection-gated mode ─────────────────────────────────────────────────

// Modes with their own drag handles.
const RESIZE_HANDLE_MODES = new Set(['sel-resize', 'sel-resize-r']);
const ROTATE_HANDLE_MODES = new Set(['sel-rotate', 'sel-rotate-pivot']);

function _layerFor(id) {
  const domEl = _svgEl.querySelector(`[data-id="${id}"]`);
  return { domEl, layer: _Layers[moduleForElement(domEl)] };
}

// What to call a layer object in a message: a toy's type ('chip', 'tray
// sum'), a boundary or position set, else its shape ('rect', 'circle').
function _objectNoun(domEl) {
  const word = domEl.getAttribute('data-toy-type')
    ?? domEl.getAttribute('data-bounpos-type')
    ?? domEl.tagName.toLowerCase();
  return word.replace(/[_-]/g, ' ');
}

function _defaultModeFor(id) {
  const { domEl, layer } = _layerFor(id);
  return layer?.nextSelectMode?.(domEl, null) ?? null;
}

function _rotationOf(id) {
  const { domEl, layer } = _layerFor(id);
  return layer?.resolveRotation?.(domEl) ?? null;
}

function _rotationCenterOf(id, geom) {
  const { domEl, layer } = _layerFor(id);
  return layer?.rotationCenter?.(domEl, geom) ?? null;
}

// Local-only notifications (App.on), for modules that decorate what
// happens on the table. Nothing sent here reaches the doc or awareness.
const _localEvents = new EventTarget();
function _emit(type, detail) {
  _localEvents.dispatchEvent(new CustomEvent(type, { detail }));
}

// Pairs a :press signal with the release, place or cancel that follows it.
let _pressSeq = 0;
let _bowstringPressId = null;

// Run a menu action between its toy:action:before and :done (or :fail).
// how is { how, charged, direction, intensity } (App.invokeToyMenuAction).
function _invokeWithSignals(ids, namespace, key, params, how, run) {
  const { how: by = 'menu', charged = false, direction = NO_PULL_DIRECTION, intensity = 0 } = how ?? {};
  _emit('toy:action:before', { ids, namespace, key, how: by });
  try {
    run();
  } catch (err) {
    _emit('toy:action:fail', { ids });
    UI.toast(`Action failed: ${err.message}`, 'warn');
    App.addLog(`toy action failed: ${err.message}`, 'del');
    return;
  }
  _emit('toy:action:done', {
    ids, namespace, key, how: by, charged, direction, intensity,
    t: Math.min(intensity / Delight.MAX_PULL, 1), params: params ?? {},
  });
}

// A multi-drag element as a toy:move:* signal's { id, from }.
function _moveFrom(el) {
  return { id: el.id, from: { x: el.anchorX, y: el.anchorY } };
}

// A toy about to be deleted, as a toy:gone signal's { id, x, y, w, h }:
// its centre carried through its own transform (and any container's) into
// the toys layer, so a rotated or contained toy reports where it shows, and
// its own size. Null for anything that isn't a toy.
function _toyGone(svgEl) {
  if (!svgEl || moduleForElement(svgEl) !== 'toys') return null;
  const geom = Toys.getGeom(svgEl);
  if (!geom) return null;
  const local = { x: geom.x + geom.width / 2, y: geom.y + geom.height / 2 };
  const toyCtm = svgEl.getScreenCTM?.();
  const layerCtm = layerElOf('toys')?.getScreenCTM?.();
  const centre = toyCtm && layerCtm
    ? new DOMPoint(local.x, local.y).matrixTransform(layerCtm.inverse().multiply(toyCtm))
    : local;
  return { id: svgEl.getAttribute('data-id'), x: centre.x, y: centre.y, w: geom.width, h: geom.height };
}

// computeResize keeps the corner opposite the dragged one fixed in the
// shape's own space, but a resize also moves the pivot a rotated shape
// turns about, sliding that anchor corner on canvas even though it never
// moved locally. Translating by d = R(delta) - delta, delta being how far
// the pivot moved, puts it back exactly where the user sees it.
function _reanchorRotated(id, rect, rot) {
  if (!rot) return rect;
  const centre = _rotationCenterOf(id, rect);
  if (!centre) return rect;
  const dx = centre.cx - rot.cx;
  const dy = centre.cy - rot.cy;
  const shifted = rotatePoint({ x: dx, y: dy }, { deg: rot.deg });
  return { ...rect, x: rect.x + shifted.x - dx, y: rect.y + shifted.y - dy };
}

// The one place a pivot change is written. Moving the pivot re-derives the
// rotation about a new point, which would shift the shape; the compensating
// x/y therefore ride in the SAME gesture, never as a follow-up write a
// peer could observe on its own.
function _writePivot(id, mtype, startRect, fromPivot, toPivot, deg) {
  const shift = _Layers[mtype].pivotShift(startRect, fromPivot, toPivot, deg);
  const el    = _Layers[mtype]?.find(id);
  _Layers[mtype]?.applyPivot(el, toPivot.fx, toPivot.fy,
                             startRect.x + shift.dx, startRect.y + shift.dy);
}

// Canvas-space (px, py) expressed in id's own UNROTATED space. Handles are
// drawn rotated with the element, and getGeom()/computeResize() both speak
// local space, so every hit-test and resize computation comes through here
// first. A no-op for anything unrotated, which is nearly everything.
function _toLocalPoint(id, px, py, rot = _rotationOf(id)) {
  return rotatePoint({ x: px, y: py }, rot && { ...rot, deg: -rot.deg });
}

function _renderSelectionMode() {
  const soleId = SelectionLocal.soleHeldId();
  Overlay.setSelectionMode(soleId, soleId ? SelectionLocal.activeMode().mode : null);
  _syncRummage(App.getRummageModeId());
  UI.onModeChanged();
}

// ── Rummage ──────────────────────────────────────────────────────────────
// While a container is in rummage mode the person works on a clone of it in
// #rummage-layer (rummage.js), and the real one is hidden by a stylesheet
// scoped to its id, since the toys' own DOM is watched for changes and
// shouldn't be marked up for a purely local state. Leaving the mode keeps
// the result, as one gesture, whether by cycling out or by deselecting.
// Escape throws it away, as does a change to the real container underneath
// (a peer's undo, say), since the clone no longer shows what would be
// committed.

let _rummage = null;   // { id, state, observer } while rummaging

function _syncRummage(id) {
  if (_rummage && _rummage.id !== id) _commitRummage();
  if (id && !_rummage) _beginRummage(id);
}

function _beginRummage(id) {
  const realEl = _svgEl?.querySelector(`#toys-layer [data-id="${id}"]`);
  const hostEl = _svgEl?.querySelector('#rummage-layer');
  if (!realEl || !hostEl) return;
  const state = Rummage.begin(realEl, hostEl);
  if (!state) return;
  const style = document.createElement('style');
  style.id = 'rummage-hide';
  style.textContent = `[data-id="${id}"] { visibility: hidden; }`;
  document.head.appendChild(style);
  const observer = new MutationObserver(() => {
    if (_rummage?.id !== id) return;
    UI.toast('Rummage cancelled: the container changed', 'warn');
    App.cancelRummage();
  });
  observer.observe(realEl, { attributes: true, childList: true, subtree: true, characterData: true });
  _rummage = { id, state, observer };
}

// Whether the dragged ghost's centre is past the rummage border. The border
// is taken as the stitched ring's own rectangle; its rounded corners are
// ignored.
function _rummageOutside() {
  const c = Rummage.dragCentre(_rummage.state);
  const ring = _svgEl?.querySelector('#selection_local .rummageUprights')?.getBoundingClientRect();
  if (!c || !ring) return false;
  return c.x < ring.left || c.x > ring.right || c.y < ring.top || c.y > ring.bottom;
}

// Throws the clone away and shows the real container again.
function _endRummage() {
  if (!_rummage) return;
  const { state, observer } = _rummage;
  _rummage = null;
  observer.disconnect();
  Overlay.setRummageHot(false);
  Rummage.end(state);
  document.getElementById('rummage-hide')?.remove();
}

// Writes the clone's final state to the real container as one gesture, so
// its contents change handler runs once, and toys left outside the border
// end up on top of the toys layer.
function _commitRummage() {
  if (!_rummage) return;
  const { id, state, observer } = _rummage;
  observer.disconnect();
  if (state.drag) Rummage.release(state, { cancel: true });
  const p = Rummage.plan(state);
  const layerEl = layerElOf('toys');
  const realEl = layerEl?.querySelector(`[data-id="${id}"]`);
  if (realEl) {
    try {
      Toys.runGesture(_ydoc, layerEl, () => {
        Rummage.applyPlan(realEl, p, (toyId) => Toys.reparentEl(layerEl, toyId, null));
      }, { gesture: 'rummage', authorId: App.user.id, tableId: _tableId });
    } catch (err) {
      UI.toast(`Could not finish rummage: ${err.message}`, 'warn');
    }
  }
  _endRummage();
}

// Soft-lock tick — periodically evaluates computeTickActions() and applies
// the result. Nothing is coordinated between clients; each client's tick
// independently recomputes the same facts from the same shared awareness
// state and the same REQUEST_WINDOW_MS deadline (see soft_lock.js).
const SOFT_LOCK_TICK_MS = 250;

// How many operations the Debug panel orders and renders. totalOrder is a
// topological sort over everything it is given; a table with thousands of
// operations should not pay for the whole log on every panel refresh.
const MAX_DEBUG_OPS = 250;
const MAX_HISTORY_ROWS = 50;

// Minimum gap between claim-refresh broadcasts during a single drag
// gesture (App.move). Well under REQUEST_WINDOW_MS (3s), so a long drag
// always has a fresh-enough claim by the time any request's window could
// elapse, without broadcasting on every pointermove.
const CLAIM_REFRESH_THROTTLE_MS = 500;
let _softLockTickHandle = null;

let _pingTimer = null;   // clears awareness `ping` after Overlay.PING_MS

function _softLockTick() {
  const tickActions = computeTickActions({
    myClientId:      _awareness.clientID,
    awarenessStates: _awareness.getStates(),
    now:             Date.now(),
  });

  const { elIdsToAcquire, elIdsToDropRequest, elIdsToRelease } = tickActions;
  if (!elIdsToAcquire.length && !elIdsToDropRequest.length && !elIdsToRelease.length) return;

  SelectionLocal.apply(Selection.applyTickActions(SelectionLocal.state(), tickActions));
}

// Returns the single selected id, or null if zero or more than one are selected.
// Callers that need to work on a single element must check
// this returns non-null before proceeding
function _singleSelectedId() {
  return SelectionLocal.soleHeldId();
}

// The container a toy added by toolName at (x, y) would go into, or null.
function _addDropTarget(toolName, x, y) {
  const toyType = _toolById[toolName]?.toyType;
  return toyType ? Toys.findDropTargetForType(layerElOf('toys'), toyType, x, y) : null;
}
let _activeTool   = 'select';
let _previewCache = { key: null, states: null }; // getOpPreview's last result
let _offline      = false;

// Active drag — set by App.startDrag, cleared by commitMove / cancelMove.
// Broadcast as the awareness `drag` field (see AWARENESS.md).
let _dragState    = null;    // { id, startX, startY, startBboxX, startBboxY,
                              //   boundsRects: [{x,y,w,h}]|null, lastValidX, lastValidY,
                              //   snapPoints: [{cx,cy,snapRadius}] } | null

// Active multi-element drag — set by App.startMultiDrag,
// cleared by commitMultiMove / cancelMultiMove.
// Broadcast as the awareness `multidrag` field (see AWARENESS.md).
// No boundary/snap constraints — those are per-toy and don't compose cleanly for a group.
let _multiDragState = null;  // { elements: [{ id, mtype, anchorX, anchorY, bboxX, bboxY }],
                             //   leaderEl, boundsRects, snapPoints,
                             //   lastValidDx, lastValidDy } | null

// Active corner-drag resize
let _resizeState = null;    // { id, corner, mtype, mode, rotation,
                            //   startRect: {x,y,width,height},
                            //   lastRect: {x,y,width,height} } | null

let _rotateState = null;    // { id, corner, mtype, centre: {cx,cy},
                            //   startRect: {x,y,width,height} } | null

let _pivotState = null;     // { id, mtype, startRect, fromPivot, deg } | null

let _rotateSnapDegByLayer = {
  drawing: Drawing.ROTATE_SNAP_DEG,
  toys:    Toys.ROTATE_SNAP_DEG,
};

let _pivotSnapFraction = Drawing.PIVOT_SNAP_FRACTION;

// ── Tool registry ───────────────────────────────────────────────────────────
// Built from the layer registries + the universal Select tool.
// _toolsByLayer: layer → ToolDef[] (Select first)
// _toolById:     name  → ToolDef
// _toolParams:   name  → live params object (seeded from def.params' defaults)
const _toolsByLayer = {};
const _toolById     = {};
const _toolParams   = {};
const _layerMeta = [
  { id: 'background', label: 'Background',               iconId: 'layer-bg' },
  { id: 'boun_pos',   label: 'Boundaries and Positions', iconId: 'layer-bounpos' },
  { id: 'toys',       label: 'Toys',                     iconId: 'layer-toys' },
  { id: 'drawing',    label: 'Drawing',                  iconId: 'layer-draw' },
];

function buildToolRegistry() {
  const register = (def) => {
    _toolById[def.name] = def;
    _toolParams[def.name] = paramDefaults(def.params);
  };
  register(SELECT_TOOL);
  _toolsByLayer['background'] = [SELECT_TOOL];
  const bounPosTools = Object.entries(BounPos.BOUN_POS_TYPES).map(([name, def]) => ({
    name,
    label:   def.label,
    layer:   'boun_pos',
    iconUrl: def.iconUrl,
  }));
  bounPosTools.forEach(def => {
    _toolById[def.name] = def;
    _toolParams[def.name] = { ...BounPos.BOUN_POS_TYPES[def.name].schema.values };
  });
  _toolsByLayer['boun_pos'] = [SELECT_TOOL, ...bounPosTools];
  const toyTools = paletteTools();
  toyTools.forEach(register);
  _toolsByLayer['toys'] = [SELECT_TOOL, ...toyTools];
  const drawTools = Object.entries(Drawing.SHAPE_TYPES).map(([name, def]) => ({
    name,
    label:   def.schema.label,
    layer:   'drawing',
    iconUrl: def.iconUrl,
  }));
  drawTools.forEach(def => {
    _toolById[def.name] = def;
    const { id, type, ...defaults } = Drawing.SHAPE_TYPES[def.name].schema.values;
    _toolParams[def.name] = defaults;
  });
  _toolsByLayer['drawing'] = [SELECT_TOOL, ...drawTools];
}

// ── Provider watch ──────────────────────────────────────────────────────────
/**
 * Network status and its trace rows: synced, WebRTC peers, signaling
 * connect/disconnect and room traffic. index.html calls this as soon as the
 * provider exists, because a joiner's handshake and first sync happen while
 * the join dialog is still probing, long before boot(). Idempotent per
 * provider.
 */
let _watchedProvider = null;
export function watchProvider(provider, { tableId, signalingUrls = [] } = {}) {
  if (_watchedProvider === provider) return;
  _watchedProvider = provider;
  _netStatus.signaling = signalingUrls;
  // y-webrtc emits {synced:false} too, when a new peer has yet to sync.
  provider.on('synced', ({ synced } = {}) => {
    _netStatus.synced = !!synced;
    Trace.net('synced', synced ? 'provider reports synced with peers' : 'provider reports a peer not yet synced',
      { synced: !!synced, ops: opLayers().reduce((n, layer) => n + OpDag.getOps(provider.doc, layer).size, 0) });
  });
  // y-webrtc's own peer bookkeeping — the WebRTC handshakes themselves,
  // which awareness only reflects indirectly and after the fact.
  provider.on('peers', ({ added = [], removed = [], webrtcPeers = [], bcPeers = [] }) => {
    _netStatus.webrtcPeers = webrtcPeers.length;
    _netStatus.bcPeers     = bcPeers.length;
    for (const id of added) {
      Trace.net('peer-connected', `WebRTC peer connected: ${id}`, { peer: id, webrtcPeers, bcPeers });
    }
    for (const id of removed) {
      Trace.net('peer-disconnected', `WebRTC peer left: ${id}`, { peer: id, webrtcPeers, bcPeers });
    }
  });
  // NOTE: provider.on('status' is a red herring. It's just true after
  // construction. We really want the real connect/disconnect state
  const signalingTracker = ExternalServices.createSignalingTracker(
    provider.signalingConns.map(conn => ({ url: conn.url, connected: conn.connected })));
  const syncSignalingStatus = () => {
    _netStatus.signalingConns = signalingTracker.snapshot();
    _netStatus.connected      = signalingTracker.anyConnected();
  };
  syncSignalingStatus();
  const onSignalingChange = (conn, connected) => {
    const r = signalingTracker.update(conn.url, connected);
    if (!r.changed) return;
    syncSignalingStatus();
    // Only losing every server is worth a warning; one of several going
    // away is routine. Neither interrupts the person — a table keeps
    // working offline and syncs when a server returns.
    Trace.net('status',
      `signaling ${connected ? 'connected' : 'disconnected'}: ${conn.url}`,
      { url: conn.url, role: r.entry.role, connected, anyConnected: r.anyConnected },
      connected || r.anyConnected ? 'info' : 'warn');
  };
  provider.signalingConns.forEach(conn => {
    conn.on('connect', () => onSignalingChange(conn, true));
    conn.on('disconnect', () => onSignalingChange(conn, false));
    conn.on('message', (m) => {
      if (m?.type !== 'publish' || m.topic !== tableId) return;
      const data = m.data;
      const mine = data?.from === provider.room?.peerId;
      if (data?.type === 'announce') {
        Trace.net(mine ? 'announce-sent' : 'announce-received',
          mine ? 'announced ourselves to the room' : `peer announced itself: ${data.from}`,
          { peerId: data.from, via: conn.url });
      } else if (data?.type === 'signal') {
        Trace.net(mine ? 'signal-sent' : 'signal-received',
          `${data.signal?.type ?? 'signal'} ${mine ? 'to' : 'from'} ${mine ? data.to : data.from}`,
          { from: data.from, to: data.to, kind: data.signal?.type, via: conn.url });
      }
    });
  });
}

// ── Boot ────────────────────────────────────────────────────────────────────
export function boot({ ydoc, awareness, provider, user, tableId, isCreator = false, svgElement, signalingUrls = [], toyRegistry }) {
  setToyRegistry(toyRegistry);
  _ydoc      = ydoc;
  _yMeta     = ydoc.getMap('meta');
  _awareness = awareness;
  _provider  = provider;
  App.user   = user;
  UI.setFavicon(user);
  _tableId   = tableId;
  _isCreator = isCreator;
  _svgEl     = svgElement ?? document.querySelector('#stage svg');
  SelectionLocal.init({
    awareness,
    defaultModeFor: _defaultModeFor,
    onHeldChanged:  _onHeldChanged,
    onModeChanged:  _renderSelectionMode,
  });

  _netStatus.signaling = signalingUrls;

  Trace.boot('boot', `booting table ${tableId}`, {
    tableId, user, isCreator,
    ops:      Object.fromEntries(opLayers().map(l => [l.name, OpDag.getOps(ydoc, l).size])),
    head:     Object.fromEntries(opLayers().map(l => [l.name, OpHead.getHead(tableId, l)])),
    clientId: ydoc.clientID,
  });

  // Layers - the canonical LayerAPI dispatch table, keyed by the data-module
  _Layers = {
    drawing:  Drawing.makeLayerAPI(_ydoc, () => layerElOf('drawing'),  user, tableId, isCreator),
    toys:     Toys.makeLayerAPI(_ydoc,    () => layerElOf('toys'),     user, tableId, isCreator),
    boun_pos: BounPos.makeLayerAPI(_ydoc, () => layerElOf('boun_pos'), user, tableId, isCreator),
  };

  // Icons - stamp symbols into DOM before anyone builds HTML
  initIcons();

  // Tool registry - assemble layer tool palettes from registries
  buildToolRegistry();

  User.init(App, user);

  // Awareness layer - indicators of peers and for peers
  Overlay.init(App, _svgEl, user);

  // Delight (bowstring handle, sparks, and the delight effects)
  Delight.init(App, _svgEl);
  Radial.setVisibilityListener((open) => UI.onRadialMenu(open));

  // Attention mode (triple-click pointing), on its own top layer
  Attention.init({
    awareness: _awareness,
    layerEl:   _svgEl.querySelector('#attention-layer'),
    stageEl:   document.getElementById('stage'),
    user,
    getView:   () => Canvas.getView(),
  });

  // Canvas - attaches pointer listeners
  Canvas.init(App, _svgEl);

  // UI — needs App; attaches panel/menu/readyMenu listeners
  UI.init(App);
  UI.setIdentity({ user, tableId: tableId });

  // Toy request bus - toy menu/handler code will dispatch CustomEvents
  Events.init(App, _svgEl, Toys, UI);
  Events.keyboardHandlers(App)

  // Warm toy scripts - activate every registered type up front so
  // toy:add (including menu-triggered ones like chip's stack action)
  // doesn't hit the network mid-gesture.
  Toys.init(_ydoc);

  // CRDT observers
  // Every canvas layer arrives through its ops map.
  _yMeta.observe(onMetaChanged);
  for (const layer of opLayers()) {
    OpDag.getOps(_ydoc, layer).observe((evt, tx) => onOpsChanged(layer, evt, tx));
  }
  _awareness.on('change', onPresenceChanged);

  // Provider status. A joiner's provider was watched from index.html,
  // before the join dialog; this only covers callers that never did.
  watchProvider(_provider, { tableId, signalingUrls });
  _provider.on('synced', ({ synced } = {}) => {
    if (!synced) return;
    UI.toast('Synced with peers');
    App.addLog('synced with peers', 'remote');
  });

  // Every checkpoint in the loaded log starts its prune clock now.
  OpPrune.resetFirstSeen();
  for (const layer of opLayers()) OpPrune.noteAllSeen(OpDag.getOps(_ydoc, layer));

  // Initial render
  renderDoc();
  renderPresence();

  // Re-select the layer this client was last on. Before restorePanelState:
  // the Layers and Tools tabs read the active layer as they render.
  UI.restoreLayerState();

  // Reopen the panel wherever it was left
  // Must go after the render above: tabs read live doc-derived data
  UI.restorePanelState();

  // Soft-lock tick — see soft_lock.js / computeTickActions.
  _softLockTickHandle = setInterval(_softLockTick, SOFT_LOCK_TICK_MS);
}

// ── Render pipelines ──────────────────────────────────────────────────────────
function findNearestSnap(x, y, snapPoints) {
  let best = null, bestD2 = Infinity;
  for (const { cx, cy, snapRadius } of snapPoints) {
    const d2 = (x - cx) ** 2 + (y - cy) ** 2;
    if (d2 < snapRadius ** 2 && d2 < bestD2) { best = { cx, cy }; bestD2 = d2; }
  }
  // Returns {cx, cy} or null if nothing is within reach.
  return best;
}

function filterSnapPoints(domEl, snapPoints) {
  const isToy       = moduleForElement(domEl) === 'toys';
  const matchesSelf = function(snapPoint) {
    return domEl.getAttribute('data-id') === (snapPoint.ownerId)
  }
  const matchesToy = function(snapPoint) {
    return isToy && Toys.selectorMatchesToy(snapPoint.matches, domEl)
  }
  // Later in the document paints higher, so the last toy at a point is the
  // topmost one there. Only a toy above the one offering the position can
  // be its occupier: not that toy itself, nor anything it rests on.
  const zById       = new Map()
  const topZByPoint = new Map()
  _svgEl.querySelectorAll('#toys-layer > [data-id]').forEach((topToyEl, z) => {
    const { x, y } = Toys.getAnchor(topToyEl)
    zById.set(topToyEl.getAttribute('data-id'), z)
    topZByPoint.set(`${x},${y}`, z)
  })
  const occupierExists = function(snapPoint) {
    const topZ = topZByPoint.get(`${snapPoint.cx},${snapPoint.cy}`) ?? -1
    return topZ > (zById.get(snapPoint.ownerId) ?? -1)
  }

  return snapPoints
    .filter(p => !occupierExists(p))
    .filter(p => !matchesSelf(p))
    .filter(p => matchesToy(p))
}

function renderDoc() {
  renderBackgroundLayer();
  renderOpLayers();
  applyLayerVisibility();
  Overlay.render();          // doc geometry may have changed under selections
}

function renderPresence() {
  syncUserVisuals();
  Overlay.syncFromAwareness(_awareness.getStates(), _awareness.clientID);
}

// Keeps every live peer's (and my own) <linearGradient id="grad-{id}">
// current — see user.js's upsertUserGradient/pruneUserGradients. Runs on
// every awareness change, same cadence Overlay.syncFromAwareness runs at.
function syncUserVisuals() {
  const liveUserIds = new Set([App.user.id]);
  _awareness.getStates().forEach((state) => {
    if (!state?.user?.id) return;
    liveUserIds.add(state.user.id);
    User.upsertUserGradient(state.user);
  });
  User.pruneUserGradients(liveUserIds);
}

// Each layer id maps to a group element id via the convention: `${id}-layer`.
// e.g. 'toys' → '#toys-layer', 'boun_pos' → '#boun_pos-layer'.
function applyLayerVisibility() {
  for (const l of _layerMeta) {
    const el = _svgEl?.querySelector(`#${l.id}-layer`);
    if (!el) continue;
    const visible = _layerVisibility[l.id] ?? true;
    el.setAttribute('visibility',     visible ? 'visible' : 'hidden');
    el.setAttribute('pointer-events', visible ? 'auto'    : 'none');
  }
}

function renderOpLayers() {
  const joinSequence = tablesAPI.getJoinSequenceArray(_ydoc);
  for (const layer of opLayers()) {
    const layerEl = layerElOf(layer);
    if (!layerEl) throw new Error(`renderOpLayers: '${layer.selector}' not found in SVG document — malformed template?`);
    _Layers[layer.name].render(layerEl, joinSequence);
  }
}

// A layer's live element, from its op layer descriptor or name.
const layerElOf = (layer) =>
  _svgEl?.querySelector((typeof layer === 'string' ? getOpLayer(layer) : layer).selector) ?? null;

const totalOps = () =>
  opLayers().reduce((n, layer) => n + OpDag.getOps(_ydoc, layer).size, 0);

/**
 * A conflicting operation arrived. Every peer — bystander or not — ends
 * up viewing the leader (the session never "leaves" the shared table).
 * A peer who authored anything on the losing branch also gets it forked
 * into a separate table, so nothing is lost, and is shown the branch
 * dialog once that fork lands.
 */
function handleBranchConflict(layer, tips) {
  const layerEl = layerElOf(layer);
  if (!layerEl) return;

  const joinSequence = tablesAPI.getJoinSequenceArray(_ydoc);
  const decision = OpLayer.settleBranchConflict(_ydoc, layer, layerEl, _tableId, tips,
    { authorId: App.user.id, joinSequence });

  if (!decision.authoredSplitter) {
    App.addLog('branch resolved (adopted shared history)', 'remote');
    return;
  }

  App.addLog('branch conflict — preserving your divergent work in a new table', 'remote');
  // No LCA means the sides share no history: this peer was offline past the prune age.
  forkIntoNewTable(layer, decision.orderedIds, decision.seed, { offline: decision.lca == null });
}

function forkIntoNewTable(layer, orderedIds, seed, { offline = false } = {}) {
  tablesAPI.forkLiveDoc(_ydoc, orderedIds, { layer, seed })
    .then(forkedTableId => {
      tablesAPI.touchTableRecord(forkedTableId, { name: `${_tableId} (branch)` });
      UI.showBranchDialog(forkedTableId, { offline });
    })
    .catch(err => {
      console.error('[app] branch fork failed', err);
      UI.toast('Could not preserve your divergent work in a new table', 'warn');
    });
}

/**
 * The idle-checkpoint trigger
 * Only proceeds if the player's own checkpoint-frequency setting is non-zero
 * AND that many minutes have passed since the last checkpoint ANYONE wrote
 * in the layer
 */
function maybeIdleCheckpoint(layer, reason) {
  const frequencyMin = User.getCheckpointFrequency();
  if (frequencyMin <= 0) return null;
  if (!_tableId || !_ydoc) return null;

  const ops = OpDag.getOps(_ydoc, layer);
  const lastTs = OpCheckpoint.lastCheckpointTs(ops);
  // No checkpoint has ever landed on this table — nothing to measure
  // "since", so there's no reason to withhold on time grounds; let
  // maybeCheckpoint's own ops-since-checkpoint gate decide.
  const elapsedMs = lastTs == null ? Infinity : Date.now() - lastTs;
  if (elapsedMs < frequencyMin * 60_000) return null;

  return maybeCheckpoint(layer, reason);
}

/**
 * Write a checkpoint at the layer's current local tips, 10+ ops behind.
 * Authored by this peer, not hashed deterministically — nothing else needs
 * to match it.
 */
function maybeCheckpoint(layer, reason) {
  if (!_tableId || !_ydoc) return null;
  if (Toys.isInsideEnvelope()) return null;

  const ops = OpDag.getOps(_ydoc, layer);
  const headId = OpHead.getHead(_tableId, layer);
  if (headId == null) return null;
  const tips = OpHead.maximalTips(ops, [headId, ...OpHead.getMergeTips(_tableId, layer)]);
  if (!OpCheckpoint.shouldCheckpoint(ops, tips)) return null;

  const layerEl = layerElOf(layer);
  if (!layerEl) return null;

  // Parent on the full tip set, not just headId — with pending merge tips,
  // [headId] alone wouldn't be a cut.
  const { op, content } = OpCheckpoint.checkpointOp(layerEl, { authorId: App.user.id, parents: tips });
  OpDag.appendCheckpoint(_ydoc, layer, op, content);
  OpHead.setHead(_tableId, layer, op.id);
  OpHead.setMergeTips(_tableId, layer, []);
  OpLayer.markProjectedAt(layerEl, [op.id]);
  Trace.op('checkpoint', `wrote checkpoint ${op.id} (${reason})`, { layer: layer.name, id: op.id, reason });
  OpLayer.pruneAfterCheckpoint(_ydoc, layer, _tableId, op.id, tablesAPI.getJoinSequenceArray(_ydoc));
  return op;
}

/**
 * Deletes arrived (a peer pruned) and this peer's tips were left behind.
 * Called before any new op in the same event is received.
 */
function handleOrphanedLocalTips(layer, layerEl, deletedIds) {
  const joinSequence = tablesAPI.getJoinSequenceArray(_ydoc);
  const out = OpLayer.resolveOrphanedTips(_ydoc, layer, layerEl, _tableId,
    { authorId: App.user.id, joinSequence, deletedIds });
  if (!out) return;
  Trace.op('orphaned', `local tips were pruned away; adopted ${out.tips.join(', ')}`,
    { layer: layer.name, authored: out.authored, tips: out.tips }, 'warn');
  if (!out.fork) {
    App.addLog('shared history moved on while you were away (adopted)', 'remote');
    return;
  }
  App.addLog('you were offline while others pruned history — preserving your work in a new table', 'remote');
  forkIntoNewTable(layer, out.fork.orderedIds, out.fork.seed, { offline: true });
}

function onOpsChanged(layer, evt, transaction) {
  // A local gesture sets its head after the op lands, so the panel is
  // refreshed once the gesture has returned.
  if (transaction?.local) { queueMicrotask(() => UI.refreshFromDoc()); return; }
  const layerEl = layerElOf(layer);
  if (!layerEl) return;

  const deletedIds = new Set();
  for (const [opId, change] of evt.changes.keys) {
    if (change.action === 'delete') deletedIds.add(opId);
  }
  if (deletedIds.size) handleOrphanedLocalTips(layer, layerEl, deletedIds);

  // Gestures that are derived/internal, not independent peer intent — not
  // worth a log line.
  const SILENT_GESTURES = new Set(['checkpoint', 'contents_change', 'initialize']);
  const ops = OpDag.getOps(_ydoc, layer);
  for (const [opId, change] of evt.changes.keys) {
    if (change.action !== 'add') continue;
    const op = ops.get(opId);
    Trace.op('arrived', `remote operation arrived: ${op?.gesture ?? '?'} ${opId}`,
      { layer: layer.name, ...(op ?? { id: opId }) });
    if (op && !SILENT_GESTURES.has(op.gesture)) {
      const named = revertLine(layer, op);
      const msg = named ? named.line : `remote: ${op.gesture}`;
      App.addLog(msg, 'remote');
      if (named?.owner === App.user.id) UI.toast(named.line);
    }
    const out = OpLayer.receiveLayerOp(_ydoc, layer, layerEl, opId, _tableId,
      tablesAPI.getJoinSequenceArray(_ydoc));
    Trace.op('received', `${opId} → ${out.result}`,
      { layer: layer.name, id: opId, ...out },
      out.result === 'received-conflict' ? 'warn' : 'info');
    if (out.result === 'received-conflict') {
      handleBranchConflict(layer, out.tips);
    }
  }
  // A remote op may have removed an element this peer still holds.
  SelectionLocal.apply(Selection.dropMissingClaims(SelectionLocal.state(),
    (id) => !!_svgEl.querySelector(`[data-id="${id}"]`)));
  Overlay.render();
  // The layer list reads the live DOM, which these ops just changed.
  UI.refreshFromDoc();
}


// ── CRDT observers ────────────────────────────────────────────────────────────
function onPresenceChanged(changes, origin) {
  logAwarenessChange(changes, origin);
  renderPresence();
  UI.updatePeersPanel();
}

function logAwarenessChange({ added, updated, removed }, origin) {
  // Presence arrivals and departures only. `updated` fires on every cursor
  // move from every peer — tracing it would evict everything else from the
  // ring within seconds and tell nobody anything.
  for (const clientId of added) {
    const state = _awareness.getStates().get(clientId);
    Trace.net('presence-join', `peer present: ${state?.user?.name ?? clientId}`,
      { clientId, peerId: state?.user?.id ?? null, origin, self: clientId === _awareness.clientID });
  }
  for (const clientId of removed) {
    Trace.net('presence-leave', `peer gone: ${clientId}`, { clientId, origin });
  }

  if (!DEBUG) return;
  const direction = origin === 'local' ? 'SEND' : 'RECV';
  const ts = new Date().toISOString().slice(11, 23); // HH:MM:SS.mmm, for ordering when pasted
  const lines = [];

  for (const clientId of removed) {
    lines.push(`[awareness ${direction} ${ts}] client=${clientId} removed`);
  }
  for (const clientId of [...added, ...updated]) {
    const state = _awareness.getStates().get(clientId);
    // makes a single pre-stringified string, not an object
    // devtools renders object/array arguments as collapsed, clickable
    // trees, which makes copy/paste tedious (must expand-everything-by-hand).
    const payload = JSON.stringify({
      desired: state?.desired ?? {},
      drag:    state?.drag ?? null,
    });
    lines.push(`[awareness ${direction} ${ts}] client=${clientId} ${payload}`);
  }
  if (lines.length) console.log(lines.join('\n'));
}

function moduleForElement(el) {
  return el?.getAttribute?.('data-module') ?? null;
}

// ── App bus — the object passed to all modules ───────────────────────────────
const App = {
  // ── Queries (ui.js, overlay.js read these) ─────────────────────────────────
  getActiveLayer:  () => _activeLayer,
  getLayers:       () => _layerMeta.map(l => ({
    ...l,
    visible: _layerVisibility[l.id] ?? true,
    count: l.id === 'background' ? 1 : (_Layers[l.id]?.listData().length ?? 0),
  })),
  // ── Tool registry queries ──────────────────────────────────────────────────
  getTools:        (layer) => _toolsByLayer[layer] ?? [SELECT_TOOL],
  getTool:         (name)  => _toolById[name] ?? null,
  getToolParams:   (name)  => _toolParams[name] ?? {},
  // Cached SVG markup for a tool's readyMenu icon (fetched via ui.js's iconUrl
  // cache) — for toy tools this is the actual full toy SVG, so it doubles
  // as a "clone of the currently selected toy"; for drawing/boundary tools
  // it's just the icon glyph. Used by Overlay's add-cursor preview. Returns
  // null if the tool has no iconUrl or the fetch hasn't resolved yet.
  getToolPreviewMarkup: (name) => {
    const def = _toolById[name];
    return def ? UI.getToolPreviewMarkup(def) : null;
  },
  // A tool's fields, { label, values, types }, with its default values: its
  // SHAPE_TYPES or BOUN_POS_TYPES schema, or built from the tool def's params.
  getToolFields:   (name)  => {
    const typeDef = Drawing.SHAPE_TYPES[name] ?? BounPos.BOUN_POS_TYPES[name];
    if (typeDef) return typeDef.schema;
    const def = _toolById[name];
    if (!def) return { types: {}, values: {} };
    return { label: def.label, types: def.params?.properties ?? {}, values: paramDefaults(def.params) };
  },
  getPeers:        () => {
    const out = [];
    _awareness.getStates().forEach((state, cid) => {
      if (cid === _awareness.clientID) return;
      const peer = state.user ?? { id: String(cid), name: String(cid), color: '#888', gradient: null };
      out.push({ ...peer, live: true });
    });
    return out;
  },
  getTableId:      () => _tableId,
  getYdoc:         () => _ydoc,
  // Keyed by layer name; null where a layer had nothing to checkpoint.
  maybeCheckpoint: (reason) =>
    Object.fromEntries(opLayers().map(layer => [layer.name, maybeCheckpoint(layer, reason)])),
  getCheckpointFrequency: () => User.getCheckpointFrequency(),
  setCheckpointFrequency: (minutes) => User.setCheckpointFrequency(minutes),
  getSelectedIds:  () => SelectionLocal.heldIds(),
  getBBox:  (id) => {
    const svgEl = _svgEl.querySelector(`[data-id="${id}"]`);
    if (!svgEl) return null;
    const mtype = moduleForElement(svgEl);
    return _Layers[mtype]?.getGeom(svgEl) ?? null;
  },
  getAnchor: (svgEl) => {
    if (!svgEl) return { x: 0, y: 0 };
    const mtype = moduleForElement(svgEl);
    return _Layers[mtype]?.getAnchor(svgEl) ?? { x: 0, y: 0 };
  },
  // { deg, cx, cy } or null
  getRotation: (id) => _rotationOf(id),
  // { fx, fy, cx, cy } — the pivot as fractions of the bbox plus the
  // canvas-space point they resolve to, or null for a layer with no pivot.
  getPivot: (id) => {
    const { domEl, layer } = _layerFor(id);
    const pivot = layer?.getPivot?.(domEl);
    const geo   = App.getBBox(id);
    if (!pivot || !geo) return null;
    return { ...pivot, ...layer.rotationCenter(domEl, geo) };
  },
  getLayerObjects: (layerId) => _Layers[layerId]?.listData() ?? [],
  // Return ids of objects on the active layer whose bbox is fully inside rect.
  // rect is canvas-space { x, y, width, height }.
  // Also updates overlay candidate rings as a side effect.
  getBoxCandidates: (rect) => {
    const objects = App.getLayerObjects(_activeLayer);
    const ids = objects
      .map(obj => ({ id: obj.id, bbox: App.getBBox(obj.id) }))
      .filter(({ bbox }) => {
        if (!bbox) return false;
        return (
          bbox.x >= rect.x &&
          bbox.y >= rect.y &&
          bbox.x + bbox.width  <= rect.x + rect.width &&
          bbox.y + bbox.height <= rect.y + rect.height
        );
      })
      // Rubber-band box-select can never invoke a soft-lock request — held
      // elements are silently excluded, as if they weren't swept at all.
      // (Shift-click is the only gesture that can request additions.)
      .filter(({ id }) => !App.isHeldByOther(id))
      .map(({ id }) => id);
    Overlay.setHoverCandidates(ids);
    return ids;
  },
  // Broadcast the current rubber-band candidate set via awareness.
  // Uses its own `candidates` awareness field, separate from `desired`,
  // so that committed holdings are never clobbered during a sweep
  broadcastCandidates: (ids) => {
    _awareness.setLocalStateField('candidates', ids.length ? ids : null);
  },
  // Clear rubber-band candidates from overlay and awareness (commit or cancel).
  clearBoxCandidates: () => {
    Overlay.clearHoverCandidates();
    _awareness.setLocalStateField('candidates', null);
  },

  // The rubber-band boxes canvas.js shows while drawing or box-selecting.
  showDragBox: (kind, x, y, w, h) => UI.showDragBox(kind, x, y, w, h),
  hideDragBox: (kind) => UI.hideDragBox(kind),

  // ── Add-cursor (awareness crosshair + placement preview) ──────────────────
  // Called by canvas.js on every pointermove while a non-'select' tool is
  // active — including while just hovering, before any gesture has
  // started. Local rendering is immediate (Overlay draws it straight away,
  // same as a drag ghost); the same position + tool is also broadcast via
  // awareness so peers see this player's crosshair and a preview of what
  // they're about to place, in this player's colour.
  // A toy tool also rings the container the toy would be placed into, the
  // same affordance a dragged toy gets.
  updateAddCursor: (x, y, tool) => {
    _awareness.setLocalStateField('cursor', { x, y, tool });
    Overlay.updateLocalAddCursor(x, y, tool);
    Overlay.setDropTargetHover(_addDropTarget(tool, Math.round(x), Math.round(y)));
  },
  clearAddCursor: () => {
    _awareness.setLocalStateField('cursor', null);
    Overlay.clearLocalAddCursor();
    Overlay.setDropTargetHover(null);
  },
  getViewScale:    () => Canvas.getView().scale,
  isOffline:       () => _offline,

  // ── Tool mutations (canvas.js calls back into ui.js via these) ────────────
  onToolChanged:          (t)   => UI.onToolChanged(t),
  onViewReset:            ()    => UI.toast('View reset'),
  attentionActive:        ()             => Attention.isActive(),
  attentionEnter:         (x, y, sx, sy) => { Attention.enter(x, y, sx, sy); UI.toast('Attention 3-Click'); },
  attentionMove:          (x, y, sx, sy) => Attention.move(x, y, sx, sy),
  attentionPress:         (x, y)         => Attention.press(x, y),
  attentionExit:          ()             => Attention.exit(),
  attentionDismissAt:     (x, y)         => Attention.dismissAt(x, y),

  // ── Selection ────────────────────────────────────────────────────────────

  isHeldByOther: (id) => isElementHeldByOther(id, _awareness.getStates(), _awareness.clientID),

  // Advisory soft-lock request: write/refresh this client's own acquisition
  // entry for `id`. A no-op if one is already outstanding for this id.
  requestElement: (id) => {
    SelectionLocal.apply(Selection.request(SelectionLocal.state(), id));
  },

  // Refresh this client's claim timestamp for a single already-held
  // elId, without touching the rest of the current multi-selection.
  reassertClaim: (id) => {
    SelectionLocal.apply(Selection.reassertClaim(SelectionLocal.state(), id));
  },

  // Drop every claim this client currently holds
  //  * no tool switch, unlike select(null).
  clearSelection: () => {
    SelectionLocal.clearClaims();
  },

  // Exclusive single-select: a held-by-other id becomes a request
  // instead of a claim, abandoning any stale request for a different
  // id; a re-click of a held-by-self id is a rebuttal.
  select: (id) => {
    App.setTool('select');
    SelectionLocal.apply(Selection.select(SelectionLocal.state(), id, { isHeldByOther: App.isHeldByOther }));
  },

  // Toggle a single id in/out of the selection: deselect if held,
  // request if held-by-other, else add.
  toggleSelection: (id) => {
    SelectionLocal.apply(Selection.toggle(SelectionLocal.state(), id, { isHeldByOther: App.isHeldByOther }));
  },

  commitMultiSelect: ({ x, y, width, height, additive = false } = {}) => {
    const newIds = App.getBoxCandidates({ x, y, width, height });
    // additive: union with existing selection; otherwise replace
    const ids = additive
      ? [...new Set([...SelectionLocal.heldIds(), ...newIds])]
      : newIds;
    if (ids.length === 0) {
      App.select(null);
    } else if (ids.length === 1) {
      App.select(ids[0]);
    } else {
      SelectionLocal.apply(Selection.commitMultiSelect(SelectionLocal.state(), ids));
    }
  },

  deleteMultiSelected: () => {
    const ids = SelectionLocal.heldIds();
    if (ids.length === 0) return;

    // A selection can never span layers (App.setLayer clears claims on
    // switch), so every id here shares one mtype — resolve it from
    // whichever id happens to still exist in the DOM.
    const firstEl = ids.map(id => _svgEl.querySelector(`[data-id="${id}"]`)).find(Boolean);
    const mtype   = firstEl ? moduleForElement(firstEl) : null;

    const gone = ids.map(id => _toyGone(_svgEl.querySelector(`[data-id="${id}"]`))).filter(Boolean);

    // One op for the whole batch; the exact per-id count isn't tracked.
    const op = _Layers[mtype]?.deleteMany(ids);
    const deleted = op ? ids.length : 0;

    if (deleted > 0) {
      App.addLog(`deleted ${deleted} objects`, 'local');
      if (gone.length) _emit('toy:gone', { toys: gone });
    }
    SelectionLocal.clearClaims();
    Overlay.clearHoverCandidates();
  },

  // ── Document mutations ────────────────────────────────────────────────────
  commitDrawing: (attrs) => {
    const id = Drawing.newShapeId(App.user.id);
    _Layers.drawing.add({ ...attrs, id });
    App.addLog(`added ${attrs.type} ${id}`, 'local');
  },

  commitBounPos: ({ toolName, x, y, w, h }) => {
    const def = BounPos.BOUN_POS_TYPES[toolName];
    if (!def) return;
    const { id, matches } = def.newId();
    let params;
    if (def.genType === null) {
      params = { id, matches, x, y, w, h };
    } else {
      const toolParams   = App.getToolParams(toolName);
      const createParams = BounPos.toolParamsToCreateParams(def.genType, toolParams, {x, y, w, h});
      if (createParams.circles.length === 0) return;
      params = {
        id, matches, snapRadius: createParams.snapRadius, genType: def.genType,
        xSpacing: createParams.xSpacing, ySpacing: createParams.ySpacing,
        x, y, w, h,
        circles: createParams.circles,
      };
    }
    _Layers.boun_pos.add(toolName, params);
    App.addLog(`added ${def.label} ${matches}`, 'local');
    App.select(id);
  },

  // Per-type entry points for canvas.js's boundary and position-set tools
  commitBoundary:    (geom)   => App.commitBounPos({ toolName: 'boundary',    ...geom }),
  commitPositionSet: ({ toolName, ...geom }) => App.commitBounPos({ toolName, ...geom }),

  setLayerVisible: (id, visible) => {
    _layerVisibility[id] = visible;
    UI.saveLayerState();
    applyLayerVisibility();
  },

  // Returns a sorted, deduplicated array of every CSS class name found on any
  // toy's wrapper <g> or inner <svg> currently in the document.  Used by the
  // Boundaries and Positions tools panel to suggest linkable class names.
  getToyClasses: () => {
    const classes = new Set();
    _svgEl?.querySelectorAll('[data-module="toys"]').forEach(g => {
      g.classList.forEach(c => classes.add(c));
      g.querySelector('svg')?.classList.forEach(c => classes.add(c));
    });
    return [...classes].sort();
  },

  /**
   * The selected element's Edit-panel fields, { label, values, types }, plus
   * its `ltype` and `id`. Null unless exactly one element is selected.
   *
   * Delegates to the layer-scoped LayerAPI's getEditFields(svgEl) so that
   * app.js stays ignorant of per-type field definitions.
   */
  getEditFields: () => {
    const id = _singleSelectedId();
    if (!id) return null;
    const svgEl = _svgEl?.querySelector(`[data-id="${id}"]`);
    if (!svgEl) return null;
    const mtype = moduleForElement(svgEl);
    const L = _Layers[mtype];
    if (!L) return null;
    return { ...L.getEditFields(svgEl), ltype: mtype, id };
  },

  /**
   * The ltype ('drawing' | 'toys' | 'boun_pos') of the sole selected
   * element, or null for zero/multi selections. Used by ui.js to decide
   * which readyMenu actions apply (e.g. Duplicate is drawing-only).
   */
  getSelectedLtype: () => {
    const id = _singleSelectedId();
    if (!id) return null;
    const svgEl = _svgEl?.querySelector(`[data-id="${id}"]`);
    return svgEl ? moduleForElement(svgEl) : null;
  },

  /**
   * The selected toy's currently-applicable menu actions, as plain data for
   * the Edit panel to render as buttons — see layer_toys.js's getMenuActions.
   * [] for non-toy selections, multi-selections, or nothing selected.
   */
  getToyMenuActions: () => {
    const id = _singleSelectedId();
    if (!id) return [];
    const svgEl = _svgEl?.querySelector(`[data-id="${id}"]`);
    if (!svgEl || moduleForElement(svgEl) !== 'toys') return [];
    return Toys.getMenuActions(svgEl, { forReadyMenu: true });
  },

  /**
   * Invoke one of a toy's menu actions by (namespace, key)
   * Runs the handler inside an envelope and commits its DOM mutations,
   * plus any triggered reactions, as a single op. how says what fired it
   * ('menu' unless a caller says otherwise), for the toy:action:* signals
   * along with the pull that did, if any: { how, charged, direction, intensity }.
   */
  invokeToyMenuAction: (id, namespace, key, params, how) => {
    const svgEl = _svgEl?.querySelector(`[data-id="${id}"]`);
    if (!svgEl) return;
    const layerEl = layerElOf('toys');
    if (!layerEl) return;
    _invokeWithSignals([id], namespace, key, params, how, () =>
      Toys.invokeMenuAction(_ydoc, layerEl, svgEl, namespace, key, undefined, App.user.id, _tableId, params));
  },

  /** invokeToyMenuAction across several toys, as one op and one history entry. */
  invokeToyMenuActions: (ids, namespace, key, how = { how: 'group' }) => {
    const svgEls = ids.map(id => _svgEl?.querySelector(`[data-id="${id}"]`));
    const layerEl = layerElOf('toys');
    if (!layerEl || svgEls.some(svgEl => !svgEl)) return;
    _invokeWithSignals(ids, namespace, key, undefined, how, () =>
      Toys.invokeMenuActionOn(_ydoc, layerEl, svgEls, namespace, key, undefined, App.user.id, _tableId));
  },

  /**
   * Re-project the toys layer from the doc, discarding anything in its DOM
   * that no op put there. delight_toy.js calls this when an animation wrote
   * to a toy.
   */
  reprojectToys: () => {
    const layerEl = layerElOf('toys');
    if (!layerEl) return;
    layerEl.removeAttribute(OpLayer.HEAD_MARKER);
    _Layers.toys.render(layerEl, tablesAPI.getJoinSequenceArray(_ydoc));
    Overlay.render();
  },

  /**
   * Apply a partial editData object to the selected element.
   * Dispatches to the appropriate layer's edit() function, which handles
   * one gesture.  App.commitEdit is the single entry point that
   * the Edit panel UI calls for all element mutations.
   */
  commitEdit: (id, editData) => {
    const svgEl = _svgEl?.querySelector(`[data-id="${id}"]`);
    if (!svgEl) return;
    const mtype = moduleForElement(svgEl);
    const L = _Layers[mtype];
    if (L) L.edit(L.find(id), editData);
    // Refresh the Edit panel body to show the updated values.
    // endGhost's render() paints current DOM state, so it must run
    // after the real change lands
    Overlay.endGhost(id);
  },

  previewEdit: (id, editData) => {
    const domEl = _svgEl?.querySelector(`[data-id="${id}"]`);
    if (!domEl) return;
    const mtype = moduleForElement(domEl);
    const L = _Layers[mtype];
    Overlay.startGhost(id);
    Overlay.updateGhost(id, (ghostEl) => L.previewEdit(ghostEl, editData));
  },

  // Discard an in-progress preview without writing anything
  cancelEdit: (id) => Overlay.endGhost(id),

  /**
   * Subscribe to a local-only notification; handler gets its detail.
   * Returns the unsubscribe function. Signals are <thing>:<verb>:<phase>;
   * a pointer gesture sends :press, then :release, then :place or :cancel
   * (:cancel can also follow :release, when the change fails), all with the
   * same pressId.
   *   toy:add:press    { pressId, tool, x, y, preview } — preview() builds a
   *                    fresh App.toolPreview of what will be added, at (x, y)
   *   toy:add:release  { pressId } — placement starts
   *   toy:add:place    { pressId, id } — the toy is in its layer
   *   toy:add:cancel   { pressId }
   *   toy:move:press   { pressId, moves: [{ id, from: { x, y } }] } — each
   *                    toy is centred on from
   *   toy:move:release { pressId }
   *   toy:move:place   { pressId, moves: [{ id, from: { x, y }, x, y }] } —
   *                    each toy moved from `from` and now rests centred on
   *                    (x, y)
   *   toy:move:snap    { pressId, moves: [{ id, x, y }] } — right after
   *                    :place, for the toys of a move that ended on a snap
   *                    point, each now centred on (x, y)
   *   toy:move:cancel  { pressId, pointer } — Escape, a pointercancel, a
   *                    tap that didn't move, or a failed drop. pointer is
   *                    { from: { x, y }, x, y }: where the pointer pressed
   *                    and where it is now; null for a tap, or a failed
   *                    drop
   * Deleting isn't a pointer gesture, so it has one signal, no phases:
   *   toy:gone         { toys: [{ id, x, y, w, h }] } — the player deleted
   *                    these toys; each was centred on (x, y), w×h
   * Menu actions, and the bowstring press that fires one:
   *   toy:action:press   { pressId, id, namespace, key, pull } — a press on
   *                      id's action square, whose default action is
   *                      (namespace, key); pull() is the live
   *                      { direction, intensity, t, pick }
   *   toy:action:release { pressId, direction, intensity }
   *   toy:action:before  { ids, namespace, key, how } — just before the
   *                      handler runs; how is tap, charged, radial,
   *                      dblclick, menu or group
   *   toy:action:done    { ids, namespace, key, how, charged, direction,
   *                      intensity, t, params } — it committed
   *   toy:action:fail    { ids } — it threw
   */
  on: (type, handler) => {
    const listener = (e) => handler(e.detail);
    _localEvents.addEventListener(type, listener);
    return () => _localEvents.removeEventListener(type, listener);
  },

  /**
   * What toolName would place, as a detached, inert element centred on
   * (x, y): nothing that marks it as a toy (id, data-id, data-toy-type…),
   * scripts dropped, internal ids freshly scoped.
   * Built by the tool's layer with the tool's current options. Null for a
   * tool whose layer has no preview, or until its SVG is cached.
   */
  toolPreview: (toolName, { x = 0, y = 0 } = {}) => {
    const def = _toolById[toolName];
    const markup = def && UI.getToolPreviewMarkup(def);
    const layer = def && _Layers[def.layer];
    if (!markup || !layer?.preview) return null;
    const initArgs = Toys.toolInitArgs(def, _toolParams[toolName] ?? {}, App.user.color);
    return layer.preview(def, markup, initArgs, { x, y });
  },

  /**
   * A press that will add toolName's toy at (x, y) on release. Returns the
   * pressId to hand to commitToy or toyAddCancel, or null for a tool that
   * doesn't add a toy.
   */
  toyAddPress: (toolName, x, y) => {
    if (!_toolById[toolName]?.toyType) return null;
    const pressId = ++_pressSeq;
    _emit('toy:add:press', { pressId, tool: toolName, x, y, preview: () => App.toolPreview(toolName, { x, y }) });
    return pressId;
  },

  /** The press from toyAddPress was abandoned. */
  toyAddCancel: (pressId) => {
    if (pressId != null) _emit('toy:add:cancel', { pressId });
  },

  /**
   * Place a toy on the table, then run its namespace(s)' initialize(elem)
   * hook exactly once. pressId, from toyAddPress, keys the toy:add:*
   * signals.
   */
  commitToy: (toolName, x, y, pressId = null) => {
    const def = _toolById[toolName];
    if (!def?.toyType) { App.toyAddCancel(pressId); UI.toast(`Unknown toy: ${toolName}`, 'warn'); return; }
    const id = Toys.newToyId();
    const layerEl = layerElOf('toys');
    if (!layerEl) { App.toyAddCancel(pressId); return; }
    const params = _toolParams[toolName] ?? {};
    // initialize()'s options always carries color + every other tool option
    const initArgs = Toys.toolInitArgs(def, params, App.user.color);
    const color    = initArgs.color;
    if (pressId != null) _emit('toy:add:release', { pressId });
    const containerId = _addDropTarget(toolName, x, y);
    // initializeToy below runs its own gesture, so initialize commits as a
    // separate op from placement. Deliberate: initialize is its own
    // gesture, not part of "place".
    _Layers.toys.add({ id, toyType: def.toyType, x, y, color }, containerId).then(async () => {
      App.addLog(`placed ${def.label} ${id}`, 'local');
      if (pressId != null) _emit('toy:add:place', { pressId, id });

      // Awaiting activateToyScripts() here guarantees the namespace is actually
      // ready before initialize() reads it off window[namespace]. Placing the toy
      // already kicked this off; the promise is memoized, so this just
      // waits on the same one.
      await Toys.activateToyScripts(_ydoc, def.toyType);
      const svgEl = _svgEl?.querySelector(`[data-id="${id}"]`);
      if (svgEl && layerEl) {
        Toys.initializeToy(_ydoc, layerEl, svgEl, def.toyType, App.user.id, _tableId, initArgs);
      }
    }).catch(err => {
      App.toyAddCancel(pressId);
      UI.toast(`Failed to place ${def.label}`, 'warn');
      App.addLog(`place failed: ${err.message}`, 'del');
    });
  },

  deleteElement: (svgEl) => {
    const id    = svgEl.getAttribute('data-id');
    const mtype = moduleForElement(svgEl);
    const L = _Layers[mtype];
    if (!L) return false;
    const yEl = L.find(id);
    if (!yEl) return false;
    const gone = _toyGone(svgEl);
    L.delete(id);
    App.addLog(`deleted ${id}`, 'local');
    if (gone) _emit('toy:gone', { toys: [gone] });
    if (SelectionLocal.isHeld(id)) {
      SelectionLocal.unclaim([id]);
    }
    return true;
  },

  deleteSelected: () => {
    const id = _singleSelectedId();
    if (!id) {
      if (SelectionLocal.heldIds().length > 1) {
        UI.toast('Use Delete Button for multi-selection', 'warn');
        console.error('deleteSelected called with multi-selection; use deleteMultiSelected');
      }
      return;
    }
    const svgEl = _svgEl.querySelector(`[data-id="${id}"]`);
    if (svgEl) App.deleteElement(svgEl);
  },
  duplicateSelected: () => {
    const id = _singleSelectedId();
    if (!id) {
      if (SelectionLocal.heldIds().length > 1) UI.toast('Duplicate works on a single shape', 'warn');
      return;
    }
    const src = _Layers.drawing.find(id);
    if (!src || !_Layers.drawing.duplicate(src, Drawing.newShapeId(App.user.id))) return;
    App.addLog(`duplicated ${id}`, 'local');
  },

  // ── Drag lifecycle ────────────────────────────────────────────────────────
  // startDrag   — called once on pointerdown when a move gesture begins
  // move        — called on every pointermove; updates overlay ghost + awareness
  // commitMove  — called on pointerup; commits the final position as one gesture
  // cancelMove  — called on pointercancel; reverts with no gesture

  startDrag: (id) => {
    // Defense in depth: client should not be drag an element it doesn't
    // hold — the primary guard is in canvas.js (only calls startDrag when
    // select() actually succeeded), but a stray caller reaching this
    // directly should silently no-op rather than broadcast a bogus `drag`
    // awareness field for someone else's element.
    if (App.isHeldByOther(id)) return;
    const toysLayerEl = layerElOf('toys');
    const domEl = _svgEl.querySelector(`[data-id="${id}"]`);
    const anchor = App.getAnchor(domEl);
    const bbox = App.getBBox(id);
    const isToy = moduleForElement(domEl) === 'toys';
    const bounPosEl   = layerElOf('boun_pos');
    const boundsRects = isToy ? BounPos.computeBoundaryRects(bounPosEl, domEl, anchor) : null;
    const boundsSnap  = BounPos.getSnapPoints(bounPosEl);
    const toySnap     = Toys.getSnapPoints(toysLayerEl);
    const snapPoints  = filterSnapPoints(domEl, [...boundsSnap, ...toySnap]);
    _dragState = { id, startX: anchor.x, startY: anchor.y,
      startBboxX: bbox.x,
      startBboxY: bbox.y,
      boundsRects,
      lastValidX: anchor.x,
      lastValidY: anchor.y,
      snapped: false,
      snapPoints,
      pressId: isToy ? ++_pressSeq : null,
    };
    Overlay.startDragPlaceholder(id);
    _awareness.setLocalStateField('drag', { elId: id, bboxX: bbox.x, bboxY: bbox.y });
    if (isToy) _emit('toy:move:press', { pressId: _dragState.pressId, moves: [{ id, from: { x: anchor.x, y: anchor.y } }] });
  },

  move: (id, x, y) => {
    if (!_dragState || _dragState.id !== id) return;
    let rx = Math.round(x), ry = Math.round(y);

    // Throttled claim refresh: a drag that runs long enough to cross the
    // 3s request window should defend itself, the same way clicking a
    // multi-selected element does (App.reassertClaim)
    // select()/startDrag already stamp a fresh claim at the start
    // of the gesture, so this only matters for drags that outlast that —
    // throttled to avoid broadcasting on every pointermove
    const now = Date.now();
    if (now - (_dragState.lastClaimRefresh ?? 0) >= CLAIM_REFRESH_THROTTLE_MS) {
      _dragState.lastClaimRefresh = now;
      App.reassertClaim(id);
    }

    // Boundary constraint: if this toy belongs to boundary zones (via class
    // names), only allow positions that fall inside at least one of them.
    if (_dragState.boundsRects !== null) {
      const inBounds = _dragState.boundsRects.some(
        r => rx >= r.x && rx <= r.x + r.w && ry >= r.y && ry <= r.y + r.h
      );
      if (!inBounds) return;
    }

    // Snap-to-position: pull ghost to the nearest snap point if within radius.
    // Reject the snap if the snap point itself is outside the boundary zone.
    const snapped = findNearestSnap(rx, ry, _dragState.snapPoints);
    if (snapped) {
      const snapOk = !_dragState.boundsRects || _dragState.boundsRects.some(
        r => snapped.cx >= r.x && snapped.cx <= r.x + r.w &&
             snapped.cy >= r.y && snapped.cy <= r.y + r.h
      );
      if (snapOk) { rx = snapped.cx; ry = snapped.cy; }
    }

    _dragState.snapped = !!snapped && (rx === snapped.cx && ry === snapped.cy);
    _dragState.lastValidX = rx;
    _dragState.lastValidY = ry;

    const dx = rx - _dragState.startX;
    const dy = ry - _dragState.startY;
    Overlay.updateLocalDragGhost(id, dx, dy);
    _awareness.setLocalStateField('drag', {
      elId: id,
      bboxX: _dragState.startBboxX + dx,
      bboxY: _dragState.startBboxY + dy,
    });

    // Live drop-target affordance: re-hit-test on every move against the
    // *drop* position (rx, ry — already boundary/snap-validated above), not
    // the raw pointer, so the highlighted container always matches what
    // commitMove would actually reparent into.
    const domEl = _svgEl.querySelector(`[data-id="${id}"]`);
    if (moduleForElement(domEl) === 'toys') {
      const toysLayerEl = layerElOf('toys');
      const dt = Toys.findDropTarget(toysLayerEl, id, rx, ry)
      Overlay.setDropTargetHover(dt)
    }
  },

  commitMove: (id, x, y) => {
    if (!_dragState) return;
    // If the drag was boundary-constrained or snap-enabled, the raw pointer
    // position may differ from the validated position — use the last position
    // accepted by move().
    const constrained = _dragState.boundsRects !== null || _dragState.snapPoints.length > 0;
    const rx = constrained ? _dragState.lastValidX : Math.round(x);
    const ry = constrained ? _dragState.lastValidY : Math.round(y);
    const domEl = _svgEl.querySelector(`[data-id="${id}"]`);
    const mtype = moduleForElement(domEl);

    // Same hit-test move() used for the live hover highlight, run once more
    // against the final drop position
    const dropContainerId = mtype === 'toys'
      ? Toys.findDropTarget(layerElOf('toys'), id, rx, ry)
      : null;

    const { pressId, startX, startY, snapped } = _dragState;
    const from = { x: startX, y: startY };
    Overlay.setDropTargetHover(null);
    _awareness.setLocalStateField('drag', null);
    _dragState = null;
    if (pressId != null) _emit('toy:move:release', { pressId });

    if (dropContainerId) {
      // Drop into a container = reparent + reposition into it, plus its
      // own on_contents_changed reaction.
      try {
        const layerEl = layerElOf('toys');
        Toys.runGesture(_ydoc, layerEl, () => {
          Toys.moveIntoContainer(layerEl, id, dropContainerId, rx, ry);
        }, {
          gesture: 'reparent', authorId: App.user.id, tableId: _tableId,
          positionEvents: Toys.departingPositionEvents(layerEl, domEl),
        });
      } catch (err) {
        // a malformed container asset can reach here and throw.
        // Surface it, else the pointerup handler may crash silently mid-drag.
        UI.toast(`Could not move into container: ${err.message}`, 'warn');
        Overlay.endDragPlaceholder(id);
        if (pressId != null) _emit('toy:move:cancel', { pressId, pointer: null });
        return;
      }

      // Ghost ends after the commit, not before — see the comment on the
      // plain-move branch below for why.
      Overlay.endDragPlaceholder(id);

      // A toy landing inside a container leaves selection
      SelectionLocal.clearClaims();
      if (pressId != null) _emit('toy:move:place', { pressId, moves: [{ id, from, x: rx, y: ry }] });

      return;
    }

    if (_Layers[mtype]) {
      _Layers[mtype].applyMoveCommit(_Layers[mtype].find(id), rx, ry);
    }
    // Ghost ends after the commit: endDragPlaceholder's own render() paints
    // the selection ring from whatever the DOM currently shows.
    Overlay.endDragPlaceholder(id);
    if (pressId != null) {
      _emit('toy:move:place', { pressId, moves: [{ id, from, x: rx, y: ry }] });
      if (constrained && snapped) _emit('toy:move:snap', { pressId, moves: [{ id, x: rx, y: ry }] });
    }
  },

  /** Abandon the pointer gesture in flight; false if there was none. */
  cancelGesture: () => Canvas.cancelGesture(),

  /** pointer: the drag's pointer path for toy:move:cancel, or null. */
  cancelMove: (pointer = null) => {
    if (!_dragState) return;
    const { id, pressId } = _dragState;
    Overlay.endDragPlaceholder(id);
    Overlay.setDropTargetHover(null);
    _awareness.setLocalStateField('drag', null);
    _dragState = null;
    if (pressId != null) _emit('toy:move:cancel', { pressId, pointer });
  },

  // The generic "further click" gesture: asks id's own owning LayerAPI
  // what mode comes next and hands the answer to Selection.enterMode.
  nextSelectionMode: (id) => {
    if (Selection.shape(SelectionLocal.state()) !== 'single' || !SelectionLocal.isHeld(id)) return;
    const { domEl, layer } = _layerFor(id);
    const mode = layer?.nextSelectMode?.(domEl, SelectionLocal.activeMode()?.mode ?? null) ?? null;
    if (_rummage?.id === id) _commitRummage();
    SelectionLocal.apply(Selection.enterMode(SelectionLocal.state(), id, mode));
  },

  /**
   * Leave rummage mode without keeping anything done in it. False when not
   * rummaging.
   */
  cancelRummage: () => {
    if (!_rummage) return false;
    const { id } = _rummage;
    Canvas.cancelGesture();
    _endRummage();
    if (SelectionLocal.activeMode()?.id === id) {
      SelectionLocal.apply(Selection.enterMode(SelectionLocal.state(), id, _defaultModeFor(id)));
    }
    return true;
  },

  // A press on contained toy id's ghost; false if it can't be dragged.
  rummagePress: (id, cx, cy) => !!_rummage && Rummage.press(_rummage.state, id, cx, cy),

  // The dragged ghost follows the pointer; the hatch lights up while its
  // centre is past the border.
  rummageDrag: (cx, cy) => {
    if (!_rummage) return;
    Rummage.drag(_rummage.state, cx, cy);
    Overlay.setRummageHot(_rummageOutside());
  },

  rummageRelease: (cancel = false) => {
    if (!_rummage) return;
    Rummage.release(_rummage.state, { outside: !cancel && _rummageOutside(), cancel });
    Overlay.setRummageHot(false);
  },

  // The id of the sole selection while it is in rummage mode, else null.
  getRummageModeId: () => (SelectionLocal.activeMode()?.mode === 'sel-rummage') ? SelectionLocal.activeMode().id : null,

  // True only once id has been cycled into a mode with actual drag
  // handles -- sel-move/sel-action have none, so this isn't just "is
  // there an active mode".
  getResizeModeId: () => (SelectionLocal.activeMode() && RESIZE_HANDLE_MODES.has(SelectionLocal.activeMode().mode)) ? SelectionLocal.activeMode().id : null,

  // ── Bowstring handle (layer_delight.js) ───────────────────────────────────
  // The SE action square is a drag-to-fire control: click for the toy's
  // first menu action now, or pull it back and release for the same action
  // as a "charged" gesture. canvas.js calls startBowstring for a press on
  // the square ahead of ordinary hit-testing; if it takes, the pointer
  // belongs to the bowstring for the rest of the gesture.

  /**
   * Try to begin a bowstring gesture on the sole selection. Returns true if
   * it started, false to let canvas.js fall through to normal hit-testing.
   */
  startBowstring: (e) => {
    const id = _singleSelectedId();
    if (!id) return false;
    const { domEl, layer } = _layerFor(id);
    if (!domEl) return false;
    const defaultMode = layer?.nextSelectMode?.(domEl, null) ?? null;
    // Only shows for a type whose own default mode is 'sel-action', and
    // only while the current mode still is that default -- declining
    // otherwise avoids intercepting a corner that no longer shows it.
    if (defaultMode !== 'sel-action' || SelectionLocal.activeMode()?.mode !== defaultMode) return false;
    if (!App.hasToyActions(id)) return false;
    if (!Delight.startBowstring(id, e, _svgEl)) return false;
    const action = Toys.getMenuActions(domEl)[0];
    _bowstringPressId = action ? ++_pressSeq : null;
    if (action) _emit('toy:action:press', {
      pressId: _bowstringPressId, id, namespace: action.namespace, key: action.key,
      pull: () => {
        const bs = Delight.getBowstringState();
        return bs && { direction: bs.direction, intensity: bs.pull, t: bs.t, pick: bs.pick };
      },
    });
    return true;
  },

  /**
   * The shared default action of a multi-selection, as
   * { ids, namespace, key, origin } -- origin being the south-east-most of
   * the members' own bowstring corners -- or null unless two or more toys
   * are held and every one's first menu action is the same (namespace, key).
   */
  getGroupAction: () => {
    const ids = SelectionLocal.heldIds();
    if (ids.length < 2) return null;
    let shared = null, origin = null;
    for (const id of ids) {
      const svgEl = _svgEl?.querySelector(`[data-id="${id}"]`);
      if (!svgEl || moduleForElement(svgEl) !== 'toys') return null;
      const first = Toys.getMenuActions(svgEl)[0];
      if (!first) return null;
      if (shared && (shared.namespace !== first.namespace || shared.key !== first.key)) return null;
      shared = first;
      const geo = App.getBBox(id);
      if (!geo) return null;
      const o = Delight.bowstringOrigin(geo, _rotationOf(id));
      if (!origin || o.x + o.y > origin.x + origin.y) origin = o;
    }
    return { ids, namespace: shared.namespace, key: shared.key, origin };
  },

  /**
   * Fire the group action, if the selection has one. canvas.js calls this
   * for a press on its square; true means it fired and the press is spent.
   */
  fireGroupAction: () => {
    const group = App.getGroupAction();
    if (!group) return false;
    App.invokeToyMenuActions(group.ids, group.namespace, group.key, { how: 'group' });
    App.addLog(`group ${group.key} × ${group.ids.length}`, 'local');
    return true;
  },

  /**
   * Repaint the overlay. Called by layer_delight.js as a bowstring gesture
   * starts; #selection_local then repaints the charge itself until it ends.
   */
  requestOverlayRender: () => Overlay.render(),

  hasToyActions: (id) => {
    const svgEl = _svgEl?.querySelector(`[data-id="${id}"]`);
    return Toys.getMenuActions(svgEl).length > 0;
  },

  /**
   * The radial menu for id's bowstring, as { spokes, paint }, or null when
   * none of its menu actions declares `radial`.
   * Errors return null emit a warn message and a toast.
   */
  getRadialMenu: (id) => {
    const svgEl = _svgEl?.querySelector(`[data-id="${id}"]`);
    const items = Toys.getRadialItems(svgEl);
    if (!items.some(it => it.radial !== undefined && it.radial !== false)) return null;
    const built = Radial.buildSpokes(items);
    if (built.error) {
      console.warn(`[radial] ${svgEl.getAttribute('data-toy-type')}: ${built.error}`);
      UI.toast(`Radial menu error: ${built.error}`, 'warn');
      return null;
    }
    const paint = { grad: `url(#grad-${App.user.id})`, stop: App.user.gradient?.c1 ?? App.user.color };
    return { spokes: built.spokes, paint };
  },

  /**
   * Broadcast (or clear) the local bowstring charge so peers can see someone
   * winding up. Pass null on release.
   */
  broadcastBowstring: (payload) => {
    _awareness.setLocalStateField('bowstring', payload);
  },

  /**
   * Show peers a marker at canvas (x, y) where this player double-clicked.
   * Peers drop it after Overlay.PING_MS; the field is cleared then too, and
   * a new double-click restarts the clock.
   */
  broadcastPing: (x, y) => {
    _awareness.setLocalStateField('ping', { x: Math.round(x), y: Math.round(y) });
    clearTimeout(_pingTimer);
    _pingTimer = setTimeout(() => _awareness.setLocalStateField('ping', null), Overlay.PING_MS);
  },

  moveBowstring: (e, canvasPoint) => Delight.moveBowstring(e, canvasPoint),
  endBowstring:  (e) => {
    const bs = Delight.getBowstringState();
    if (!Delight.endBowstring(e) || _bowstringPressId == null) return;
    _emit('toy:action:release', { pressId: _bowstringPressId, direction: bs?.direction ?? NO_PULL_DIRECTION, intensity: bs?.pull ?? 0 });
    _bowstringPressId = null;
  },

  standingRadialActive: ()     => Radial.standingActive(),
  standingRadialMove:   (x, y) => Radial.moveStanding({ x, y }),
  standingRadialPress:  (x, y) => Radial.pressStanding({ x, y }),
  closeRadialMenu:      ()     => Radial.closeStanding(),

  /**
   * Open id's radial menu around its action square, and fire whichever spoke the
   * next press lands on. False when it has none.
   */
  openRadialMenu: (id) => {
    const geo = App.getBBox(id);
    const menu = geo && App.getRadialMenu(id);
    if (!menu) return false;
    Radial.openStanding(_svgEl.querySelector('#delight-layer'), {
      spokes: menu.spokes,
      origin: Delight.bowstringOrigin(geo, _rotationOf(id)),
      scale:  App.getViewScale(),
      paint:  menu.paint,
      onPick: (pick) => App.fireBowstring(id, { namespace: pick.spoke.namespace, key: pick.spoke.key, params: pick.params }),
    });
    return true;
  },

  /**
   * A double-click on layer object id: its layer's double-click action if
   * it offers one, else its radial menu, else centre the view on it.
   */
  objectDoubleClick: (id) => {
    const { domEl, layer } = _layerFor(id);
    if (!domEl) return;
    const action = layer?.doubleClickAction?.(domEl);
    if (action) {
      App.invokeToyMenuAction(id, action.namespace, action.key, undefined, { how: 'dblclick' });
      App.addLog(`double-click → ${action.key}`, 'local');
      UI.toast(`Double click - ${action.label ?? action.key}`, 'info');
      return;
    }
    if (App.openRadialMenu(id)) return;
    const geo = App.getBBox(id);
    if (!geo) return;
    Canvas.centerOn(geo.x + geo.width / 2, geo.y + geo.height / 2);
    UI.toast(`Double click - center view on ${_objectNoun(domEl)}`, 'info');
  },

  /**
   * Called by layer_delight.js when a bowstring resolves — on click, or as
   * a pull is released, while its handle snaps back. A release on a radial
   * spoke names its action and params; otherwise the default action (the
   * first applicable one) runs with its radial defaults. direction is the
   * pull's angle at release.
   */
  fireBowstring: (id, { charged = false, pull = 0, direction = NO_PULL_DIRECTION, namespace, key, params } = {}) => {
    const svgEl = _svgEl?.querySelector(`[data-id="${id}"]`);
    if (!svgEl) return;
    if (!key) {
      const first = Toys.getMenuActions(svgEl)[0];
      if (!first) return;
      ({ namespace, key } = first);
    }
    const how = params ? 'radial' : charged ? 'charged' : 'tap';
    const pulled = how !== 'tap' && pull > 0;
    App.invokeToyMenuAction(id, namespace, key, params, {
      how, charged, direction: pulled ? direction : NO_PULL_DIRECTION, intensity: pulled ? pull : 0,
    });
    App.addLog(`bowstring ${how} → ${key}${params ? ` ${JSON.stringify(params)}` : ''}`, 'local');
  },


  startResize: (id, corner) => {
    if (SelectionLocal.activeMode()?.id !== id || !RESIZE_HANDLE_MODES.has(SelectionLocal.activeMode().mode) || App.isHeldByOther(id)) return;
    const bbox = App.getBBox(id);
    if (!bbox) return;
    const domEl = _svgEl.querySelector(`[data-id="${id}"]`);
    const mtype = moduleForElement(domEl);
    // The rotation is captured once: a resize never changes it, and every
    // pointer sample has to be un-rotated about the SAME point the handles
    // were drawn at.
    _resizeState = {
      id, corner, mtype, mode: SelectionLocal.activeMode().mode, rotation: _rotationOf(id),
      startRect: { ...bbox }, lastRect: { ...bbox }, el: domEl,
    };
    Overlay.startResizeGhost(id);
  },

  // Called on every pointermove during a resize drag; (px, py) is the
  // raw canvas-space pointer position. Which geometry the mode needs
  // is id's own owning LayerAPI's call, via computeResize(mode, ...).
  resize: (id, corner, px, py) => {
    if (!_resizeState || _resizeState.id !== id) return;
    const p = _toLocalPoint(id, px, py, _resizeState.rotation);
    const local = _Layers[_resizeState.mtype].computeResize(_resizeState.mode, _resizeState.startRect, corner, p.x, p.y, _resizeState.el);
    const rect = _reanchorRotated(id, local, _resizeState.rotation);
    _resizeState.lastRect = rect;
    Overlay.updateResizeGhost(id, rect.x, rect.y, rect.width, rect.height);
  },

  commitResize: (id, corner, px, py) => {
    if (!_resizeState || _resizeState.id !== id) return;
    const p = _toLocalPoint(id, px, py, _resizeState.rotation);
    const local = _Layers[_resizeState.mtype].computeResize(_resizeState.mode, _resizeState.startRect, corner, p.x, p.y, _resizeState.el);
    const toRect = _reanchorRotated(id, local, _resizeState.rotation);
    const mtype    = _resizeState.mtype;
    _resizeState = null;

    const el = _Layers[mtype]?.find(id);
    _Layers[mtype]?.applyResize(el, toRect.x, toRect.y, toRect.width, toRect.height);
    // Ghost ends after the commit — same reasoning as commitMove:
    // endResizeGhost's own render() paints the selection ring from
    // whatever the DOM currently shows, so it has to run after the real
    // size lands, not before.
    Overlay.endResizeGhost(id);
  },

  cancelResize: () => {
    if (!_resizeState) return;
    Overlay.endResizeGhost(_resizeState.id);
    _resizeState = null;
  },

  // ── Rotate lifecycle ──────────────────────────────────────────────────────
  // Parallel to the resize lifecycle above. It's basically the same gesture
  // (corner-handle hit test, ghost on overlay, start/move/commit/cancel
  // shape) with different arithmetic. The point stays on CANVAS space and
  // the commit writes one degree count rather than a bbox.

  getRotateModeId: () => (SelectionLocal.activeMode() && ROTATE_HANDLE_MODES.has(SelectionLocal.activeMode().mode)) ? SelectionLocal.activeMode().id : null,

  getRotateSnapDeg: (mtype) => _rotateSnapDegByLayer[mtype],
  setRotateSnapDeg: (mtype, deg) => { _rotateSnapDegByLayer[mtype] = Number(deg) || 0; },
  getPivotSnapFraction: () => _pivotSnapFraction,
  setPivotSnapFraction: (f) => { _pivotSnapFraction = Number(f) || 0; },


  startRotate: (id, corner) => {
    if (SelectionLocal.activeMode()?.id !== id || !ROTATE_HANDLE_MODES.has(SelectionLocal.activeMode().mode) || App.isHeldByOther(id)) return;
    const bbox = App.getBBox(id);
    if (!bbox) return;
    // The pivot is captured once, like the resize gesture captures rotation:
    // every sample of the drag has to measure from the same point.
    const centre = _rotationCenterOf(id, bbox);
    if (!centre) return;
    const domEl = _svgEl.querySelector(`[data-id="${id}"]`);
    _rotateState = { id, corner, mtype: moduleForElement(domEl), startRect: { ...bbox }, centre };
    Overlay.startResizeGhost(id);
  },

  // Called on every pointermove during a rotate drag; (px, py) is the raw
  // canvas-space pointer position, NOT un-rotated — computeRotate measures
  // the absolute angle from the shape's centre out to the pointer.
  rotate: (id, corner, px, py) => {
    if (!_rotateState || _rotateState.id !== id) return;
    const layer = _Layers[_rotateState.mtype];
    const snapDeg = _rotateSnapDegByLayer[_rotateState.mtype];
    const deg = layer.computeRotate(_rotateState.startRect, _rotateState.centre, corner, px, py, snapDeg);
    Overlay.updateRotateGhost(id, deg, _rotateState.startRect);
  },

  commitRotate: (id, corner, px, py) => {
    if (!_rotateState || _rotateState.id !== id) return;
    const mtype = _rotateState.mtype;
    const snapDeg = _rotateSnapDegByLayer[mtype];
    const deg = _Layers[mtype].computeRotate(_rotateState.startRect, _rotateState.centre, corner, px, py, snapDeg);
    _rotateState = null;

    const el = _Layers[mtype]?.find(id);
    _Layers[mtype]?.applyRotate(el, deg);
    // Ghost ends after the commit — same reasoning as commitResize.
    Overlay.endResizeGhost(id);
  },

  cancelRotate: () => {
    if (!_rotateState) return;
    Overlay.endResizeGhost(_rotateState.id);
    _rotateState = null;
  },

  // ── Pivot lifecycle ───────────────────────────────────────────────────────
  // Similar to resize and rotate. No ghost needed though.

  startPivotDrag: (id) => {
    if (SelectionLocal.activeMode()?.id !== id || SelectionLocal.activeMode().mode !== 'sel-rotate-pivot' || App.isHeldByOther(id)) return;
    const bbox = App.getBBox(id);
    if (!bbox) return;
    const { domEl, layer } = _layerFor(id);
    if (!layer?.getPivot) return;
    _pivotState = {
      id,
      mtype:     moduleForElement(domEl),
      startRect: { ...bbox },
      fromPivot: layer.getPivot(domEl),
      deg:       layer.getRotation?.(domEl) ?? 0,
    };
  },

  // (px, py) is the raw canvas-space pointer, un-rotated into the shape's own
  // frame first: the handle is drawn inside the rotated furniture, so the
  // fractions have to be measured there too.
  movePivot: (id, px, py) => {
    if (!_pivotState || _pivotState.id !== id) return;
    const p = _toLocalPoint(id, px, py, _rotationOf(id));
    const pivot = _Layers[_pivotState.mtype].computePivot(_pivotState.startRect, p.x, p.y, _pivotSnapFraction);
    _pivotState.toPivot = pivot;
    Overlay.setPivotPreview(id, pivot);
  },

  commitPivot: (id, px, py) => {
    if (!_pivotState || _pivotState.id !== id) return;
    const { mtype, startRect, fromPivot, deg } = _pivotState;
    const p     = _toLocalPoint(id, px, py, _rotationOf(id));
    const pivot = _Layers[mtype].computePivot(startRect, p.x, p.y, _pivotSnapFraction);
    _pivotState = null;
    _writePivot(id, mtype, startRect, fromPivot, pivot, deg);
    // After the write, same reasoning as commitResize: clearing the preview
    // redraws the handle where the DOM now has the pivot.
    Overlay.setPivotPreview(id, null);
  },

  cancelPivot: () => {
    if (!_pivotState) return;
    Overlay.setPivotPreview(_pivotState.id, null);
    _pivotState = null;
  },

  // ── Multi-element drag lifecycle ──────────────────────────────────────────
  // startMultiDrag  — called once on pointerdown with the canvas-space origin
  // moveMulti       — called on every pointermove with (ddx, ddy) offset from start
  // commitMultiMove — called on pointerup; commits all positions as one gesture
  // cancelMultiMove — called on pointercancel; reverts all ghosts, no gesture

  startMultiDrag: (originCanvas) => {
    const elements = SelectionLocal.heldIds().map(id => {
      const domEl = _svgEl.querySelector(`[data-id="${id}"]`);
      if (!domEl) return null;
      const anchor = App.getAnchor(domEl);
      const bbox   = App.getBBox(id);
      const mtype  = moduleForElement(domEl);
      return { id, mtype, anchorX: anchor.x, anchorY: anchor.y, bboxX: bbox.x, bboxY: bbox.y };
    }).filter(Boolean);

    // The anchor element is the one the pointer is over — its center drives
    // boundary / snap constraints. The group translates by the same (dx, dy)
    // that keeps the anchor element valid.
    // originCanvas.leaderId is set by canvas.js from the hitId at pointerdown.
    const leaderId  = originCanvas.leaderId;
    const leaderEl  = elements.find(e => e.id === leaderId) ?? elements[0];
    const anchorDom = _svgEl.querySelector(`[data-id="${leaderEl.id}"]`);
    const isToy     = leaderEl.mtype === 'toys';
    const bounPosEl    = layerElOf('boun_pos');
    const boundsRects  = isToy ? BounPos.computeBoundaryRects(bounPosEl, anchorDom, { x: leaderEl.anchorX, y: leaderEl.anchorY }) : null;
    const snapPoints   = BounPos.getSnapPoints(bounPosEl);

    _multiDragState = {
      elements,
      leaderEl,
      boundsRects,
      snapPoints,
      lastValidDx: 0,
      lastValidDy: 0,
      snapped: false,
      pressId: isToy ? ++_pressSeq : null,
    };

    for (const el of elements) Overlay.startDragPlaceholder(el.id);

    // Defend every element in the group, not just the one under the
    // pointer.  All of them are being "used".
    SelectionLocal.reassertClaims(elements.map(el => el.id));

    _awareness.setLocalStateField('multidrag', {
      elIds:   elements.map(e => e.id),
      offsets: elements.map(e => ({ bboxX: e.bboxX, bboxY: e.bboxY })),
    });
    if (isToy) _emit('toy:move:press', { pressId: _multiDragState.pressId, moves: elements.map(_moveFrom) });
  },

  moveMulti: (ddx, ddy) => {
    if (!_multiDragState) return;
    const { elements, leaderEl, boundsRects, snapPoints } = _multiDragState;

    // Throttled claim refresh for the whole group
    // A drag long enough to outlast the 3s request window should keep
    // defending itself, without broadcasting on every pointermove.
    const now = Date.now();
    if (now - (_multiDragState.lastClaimRefresh ?? 0) >= CLAIM_REFRESH_THROTTLE_MS) {
      _multiDragState.lastClaimRefresh = now;
      SelectionLocal.reassertClaims(elements.map(el => el.id), { now });
    }

    // Compute the candidate anchor position and apply constraints
    let rx = Math.round(leaderEl.anchorX + ddx);
    let ry = Math.round(leaderEl.anchorY + ddy);

    if (boundsRects !== null) {
      const inBounds = boundsRects.some(
        r => rx >= r.x && rx <= r.x + r.w && ry >= r.y && ry <= r.y + r.h
      );
      if (!inBounds) return;
    }

    const snapped = findNearestSnap(rx, ry, snapPoints);
    if (snapped) {
      const snapOk = !boundsRects || boundsRects.some(
        r => snapped.cx >= r.x && snapped.cx <= r.x + r.w &&
             snapped.cy >= r.y && snapped.cy <= r.y + r.h
      );
      if (snapOk) { rx = snapped.cx; ry = snapped.cy; }
    }

    // Derive actual (dx, dy) from the constrained anchor position
    const cdx = rx - leaderEl.anchorX;
    const cdy = ry - leaderEl.anchorY;
    _multiDragState.snapped = !!snapped && rx === snapped.cx && ry === snapped.cy;
    _multiDragState.lastValidDx = cdx;
    _multiDragState.lastValidDy = cdy;

    for (const el of elements) {
      Overlay.updateLocalDragGhost(el.id, cdx, cdy);
    }
    _awareness.setLocalStateField('multidrag', {
      elIds:   elements.map(e => e.id),
      offsets: elements.map(e => ({ bboxX: e.bboxX + cdx, bboxY: e.bboxY + cdy })),
    });
  },

  commitMultiMove: (ddx, ddy) => {
    if (!_multiDragState) return;
    const { elements, boundsRects, snapPoints, lastValidDx, lastValidDy, snapped, pressId, leaderEl } = _multiDragState;

    _awareness.setLocalStateField('multidrag', null);
    if (pressId != null) _emit('toy:move:release', { pressId });

    // Use the last constrained (dx, dy) from moveMulti, falling back to
    // the raw offset only if no pointermove fired (immediate pointerup).
    const constrained = boundsRects !== null || snapPoints.length > 0;
    const fdx = constrained ? lastValidDx : Math.round(ddx);
    const fdy = constrained ? lastValidDy : Math.round(ddy);

    // A selection can never span layers (App.setLayer clears claims on
    // switch), so every element here shares one mtype.
    const mtype = elements[0]?.mtype;

    const moves = elements.map(el => ({
      id: el.id, x: Math.round(el.anchorX + fdx), y: Math.round(el.anchorY + fdy),
    }));
    _Layers[mtype]?.moveMany(moves);

    // Ghosts end after the commit
    for (const el of elements) Overlay.endDragPlaceholder(el.id);

    App.addLog(`moved ${elements.length} objects`, 'local');
    _multiDragState = null;
    if (pressId != null) {
      _emit('toy:move:place', { pressId, moves: moves.map((m, i) => ({ ..._moveFrom(elements[i]), ...m })) });
      const lead = moves.find(m => m.id === leaderEl.id);
      if (constrained && snapped && lead) _emit('toy:move:snap', { pressId, moves: [lead] });
    }
  },

  /** pointer: the drag's pointer path for toy:move:cancel, or null. */
  cancelMultiMove: (pointer = null) => {
    if (!_multiDragState) return;
    const { elements, pressId } = _multiDragState;
    for (const el of elements) Overlay.endDragPlaceholder(el.id);
    _awareness.setLocalStateField('multidrag', null);
    _multiDragState = null;
    if (pressId != null) _emit('toy:move:cancel', { pressId, pointer });
  },

  setTool: (name) => {
    // Switching to a placement/drawing tool drops any held claims, so a
    // selection never survives underneath a stuck placement cursor (see
    // the toy-tool-placement bug). Switching to 'select' does NOT clear
    // claims here -- select()/toggleSelection() already own that decision
    // (e.g. a redundant setTool('select') while a multi-selection is being
    // built via shift-click must not wipe it out).
    if (name !== 'select') { SelectionLocal.clearClaims(); Radial.closeStanding(); }
    _activeTool = name;
    Canvas.setTool(name, _toolParams[name] ?? {});
    UI.onToolChanged(name);
    if (name === 'select') App.clearAddCursor();
  },

  setToolParam: (toolName, key, value) => {
    const p = _toolParams[toolName] ?? (_toolParams[toolName] = {});
    p[key] = (typeof value === 'string' && value !== '' && !isNaN(value)) ? +value : value;
    if (toolName === _activeTool) {
      Canvas.setParams(p);
    }
    UI.refreshToolPreview?.();
  },

  // ── Misc ─────────────────────────────────────────────────────────────────
  setLayer: (id) => {
    // Abandon any claims on the layer being left.
    // this makes it impossible to hold a mixed toys+drawing selection
    // That in turn is what lets undo stay one mechanism per action
    if (id !== _activeLayer) SelectionLocal.clearClaims();
    _activeLayer = id;
    UI.saveLayerState();
    // Default to Select when changing layers (tools differ per layer)
    App.setTool('select');
  },
  setOffline: (v)   => {
    _offline = v;
    if (v) {
      _provider?.disconnect();
      return;
    }
    _provider?.connect();
    // y-webrtc's Room.disconnect() calls removeAwarenessStates on this
    // client's OWN clientID — not just a "mark as gone" broadcast, but an
    // actual delete from awareness.states, so awareness.getLocalState()
    // returns null afterward. Awareness.setLocalStateField's own
    // implementation is `if (getLocalState() !== null) { ... }` — a
    // silent no-op otherwise. Every SelectionLocal broadcast
    // after this point would do nothing, this client's own soft-lock
    // requests never reach anyone, making a peer's hold look unbreakable
    // from here.
    // A full setLocalState re-establishes the entry, restoring whatever
    // this client's current state actually is rather than the boot-time
    // blank one index.html set originally.
    _awareness?.setLocalState({
      user:    App.user,
      cursor:  null,
      ...SelectionLocal.awarenessFields(),
      ...Attention.awarenessFields(),
    });
  },
  undo: () => App.undoFor(App.user.id),
  // Undo ownerId's newest live action (this peer's, when ownerId is me),
  // whichever layer it is in, by the owner's own clock. Best effort: if that
  // one cannot go cleanly the toast says why, and nothing older is tried.
  undoFor: (ownerId) => {
    // A moved/resized/deleted shape's selRing is meaningless once the
    // gesture that put it there is undone
    SelectionLocal.clearClaims();
    const row = newestAcrossLayers(layer => OpLayer.newestLiveRow(_ydoc, layer, _tableId, App.user.id,
      { owner: ownerId, joinSequence: tablesAPI.getJoinSequenceArray(_ydoc) }), row => row.ts);
    if (!row) return UI.toast('Nothing to undo', 'warn');
    stepOp('undo', row.layer, row.id);
  },
  // Redo the newest thing this peer undid, by when it was undone.
  redo: () => {
    SelectionLocal.clearClaims();
    const row = newestAcrossLayers(layer => OpLayer.newestUndoneRow(_ydoc, layer, _tableId, App.user.id,
      { joinSequence: tablesAPI.getJoinSequenceArray(_ydoc) }), row => row.undoneAt);
    if (!row) return UI.toast('Nothing to redo', 'warn');
    stepOp('redo', row.layer, row.id);
  },
  // The history panel's rows, every layer's newest first. Authors are full
  // profiles so ui.js can draw their avatar without reaching into awareness.
  getOpHistory: () => {
    const joinSequence = tablesAPI.getJoinSequenceArray(_ydoc);
    return opLayers()
      .flatMap(layer => {
        const layerEl = layerElOf(layer);
        if (!layerEl) return [];
        return OpLayer.historyOf(_ydoc, layer, _tableId, App.user.id, { joinSequence, limit: MAX_HISTORY_ROWS })
          .map(row => ({
            opId:     row.id,
            layer:    layer.name,
            gesture:  row.gesture,
            subject:  OpHistory.subjectOf(row.op, layerEl),
            ts:       row.ts,
            author:   authorProfile(row.authorId),
            undoneBy: row.undoneBy == null ? null : authorProfile(row.undoneBy),
            active:   row.active,
            // What the row is held back by: later live work, or earlier undone work.
            blocked:  row.blockedBy.length ? 'later' : row.waitingOn.length ? 'earlier' : null,
            canUndo:  row.canUndo,
            canRedo:  row.canRedo,
          }));
      })
      .sort((a, b) => (b.ts - a.ts) || (a.opId < b.opId ? 1 : -1))
      .slice(0, MAX_HISTORY_ROWS);
  },
  // The row's subject as the layer had it before and after the op, as
  // detached elements (null where it did not exist), or null if the op no
  // longer applies. The panel re-renders on every change while a row is
  // open, so the last result is kept: it depends only on the op and its
  // ancestry, which never change. Each call gets its own copies, since the
  // panel takes them apart.
  getOpPreview: (layerName, opId) => {
    const key = `${layerName}:${opId}`;
    if (_previewCache.key !== key) {
      const layer   = getOpLayer(layerName);
      const layerEl = layerElOf(layer);
      const ops     = OpDag.getOps(_ydoc, layer);
      const op      = OpDag.getOp(ops, opId);
      if (!op || !layerEl) return null;
      const states = OpHistory.previewStates(op, layerEl, {
        ops, content: OpDag.getContent(_ydoc, layer), joinSequence: tablesAPI.getJoinSequenceArray(_ydoc),
      });
      // A miss is not kept: an op can arrive before the parents it needs.
      if (!states) return null;
      _previewCache = { key, states };
    }
    const { before, after } = _previewCache.states;
    return { before: before?.cloneNode(true) ?? null, after: after?.cloneNode(true) ?? null };
  },
  undoOp: (layerName, opId) => stepOp('undo', layerName, opId),
  redoOp: (layerName, opId) => stepOp('redo', layerName, opId),
  exportSVG: () => {
    const clone = Storage.buildExportSvg(_svgEl, _ydoc);
    const dateStr = new Date().toISOString().slice(2, 10).replace(/-/g, '');
    const blob = new Blob([clone.outerHTML], { type: 'image/svg+xml' });
    const url  = URL.createObjectURL(blob);
    const a    = document.createElement('a');
    a.href     = url;
    a.download = `${_tableId}-${dateStr}.svg`;
    a.click();
    URL.revokeObjectURL(url);
    UI.toast('SVG exported');
  },
  importSVG: () => {
    const input  = document.createElement('input');
    input.type   = 'file';
    input.accept = '.svg,image/svg+xml';
    input.onchange = async () => {
      const file = input.files[0];
      if (!file) return;
      const text   = await file.text();
      const parser = new DOMParser();
      const svgDoc = parser.parseFromString(text, 'image/svg+xml');
      if (svgDoc.querySelector('parsererror')) {
        UI.toast('Could not parse SVG', 'warn');
        return;
      }

      let result;
      _ydoc.transact(() => {
        result = Storage.populateFromSvgDoc(svgDoc.documentElement, _ydoc);
      });
      const { toyCount, drawCount, bounPosCount, invalidToyEls, importedToyEls, importedDrawEls, importedBounPosEls } = result;

      const imported = { toys: importedToyEls, drawing: importedDrawEls, boun_pos: importedBounPosEls };
      for (const [name, els] of Object.entries(imported)) _Layers[name].importMany(els);
      if (drawCount || bounPosCount) UI.refreshFromDoc();

      if (invalidToyEls.length) {
        let errLayer = _svgEl.querySelector('#errors-layer');
        if (!errLayer) {
          errLayer = document.createElementNS('http://www.w3.org/2000/svg', 'g');
          errLayer.setAttribute('id', 'errors-layer');
          _svgEl.appendChild(errLayer);
        }
        invalidToyEls.forEach(el => errLayer.appendChild(document.importNode(el, true)));
      }

      const parts = [];
      if (toyCount)  parts.push(`${toyCount} toy${toyCount === 1 ? '' : 's'}`);
      if (drawCount) parts.push(`${drawCount} shape${drawCount === 1 ? '' : 's'}`);
      if (bounPosCount) parts.push(`${bounPosCount} boundary/position${bounPosCount === 1 ? '' : 's'}`);
      if (invalidToyEls.length) parts.push(`${invalidToyEls.length} invalid → errors layer`);
      if (!parts.length) UI.toast('Nothing importable found', 'warn');
      else UI.toast(`Imported: ${parts.join(', ')}`);
    };
    input.click();
  },

  // Application narration. `type` is one of 'local' | 'remote' | 'del' | ''.
  // Recorded rather than rendered: #eventLog no longer exists, and a ring
  // buffer the Debug panel reads outlives a DOM node that only existed while
  // one particular panel was open.
  addLog: (msg, type='') => {
    Trace.app(type || 'log', msg, { type }, type === 'del' ? 'warn' : 'info');
  },

  /**
   * Everything the Debug panel shows that is state rather than history.
   * app.js is the only module holding the ydoc, provider and awareness, so
   * it is the only place this can be assembled; ui.js keeps its App-bus-only
   * contract by asking for it here.
   *
   * MAX_DEBUG_OPS caps what gets ordered and returned — totalOrder is a
   * topological sort over the whole log, and a long-lived table should not
   * pay for it on every panel refresh.
   */
  getDebugState: () => {
    const joinSeq = tablesAPI.getJoinSequenceArray(_ydoc);

    const layers = opLayers().map(layer => {
      const ops     = OpDag.getOps(_ydoc, layer);
      const content = OpDag.getContent(_ydoc, layer);
      const allIds  = [...ops.keys()];
      const head    = OpHead.getHead(_tableId, layer);
      const shown   = allIds.length > MAX_DEBUG_OPS ? allIds.slice(-MAX_DEBUG_OPS) : allIds;

      const ordered = OpDag.totalOrder(ops, shown, joinSeq).map((id, i) => {
        const op = ops.get(id);
        const isCk = OpCheckpoint.isCheckpoint(op);
        const mutations = isCk ? (content.get(id) ?? null) : (op?.mutations ?? []);
        return {
          i, id,
          layer:      layer.name,
          gesture:    op?.gesture ?? null,
          authorId:   op?.authorId ?? null,
          parents:    op?.parents ?? [],
          ts:         op?.ts ?? null,
          mine:       op?.authorId === App.user.id,
          checkpoint: isCk,
          entries:    mutations?.length ?? 0,
          mutations,
        };
      });

      const projected = OpLayer.projectedAt(layerElOf(layer));
      const mergeTips = OpHead.getMergeTips(_tableId, layer);
      return {
        name: layer.name,
        head: {
          head:      head,
          mergeTips,
          projected,
          // A projection marker that disagrees with the stored tips means the
          // DOM is showing something other than what this peer thinks it is —
          // the single most useful red light this panel can offer. The marker
          // names every tip, so it is compared against head plus merge tips.
          agrees:    projected === OpLayer.tipsMarker([head, ...mergeTips]),
        },
        ops: {
          total:       allIds.length,
          shown:       ordered.length,
          truncated:   allIds.length > ordered.length,
          tips:        OpDag.heads(ops),
          checkpoints: ordered.filter(o => o.checkpoint).length,
          mine:        ordered.filter(o => o.mine).length,
          ordered,
        },
      };
    });

    const peers = [];
    _awareness.getStates().forEach((state, clientId) => {
      peers.push({
        clientId,
        peerId: state?.user?.id ?? null,
        self:   clientId === _awareness.clientID,
        color:  state?.user?.color ?? null,
      });
    });

    return {
      table: {
        tableId:  _tableId,
        isCreator: _isCreator,
        docId:    _yMeta.get('docId') ?? null,
        created:  _yMeta.get('created') ?? null,
        schema:   _yMeta.get('schemaVersion') ?? null,
      },
      identity: { myId: App.user.id, clientId: _ydoc.clientID },
      // Per layer: its stored head and its operation log.
      layers,
      // Every layer's operations together, each row tagged with its layer.
      ops: {
        total:       layers.reduce((n, l) => n + l.ops.total, 0),
        shown:       layers.reduce((n, l) => n + l.ops.shown, 0),
        truncated:   layers.some(l => l.ops.truncated),
        tips:        layers.flatMap(l => l.ops.tips),
        checkpoints: layers.reduce((n, l) => n + l.ops.checkpoints, 0),
        mine:        layers.reduce((n, l) => n + l.ops.mine, 0),
        ordered:     layers.flatMap(l => l.ops.ordered),
      },
      net: {
        ..._netStatus,
        offline: _offline,
        ice:      ExternalServices.describeIceServers(),
        peersIce: ExternalServices.getIcePeers(),
        peers,
      },
      joinSequence: joinSeq,
      myAuthorityIndex: joinSeq.indexOf(App.user.id),
    };
  },

  getNetStatus: () => ({
    ..._netStatus,
    offline:  _offline,
    ice:      ExternalServices.describeIceServers(),
    peersIce: ExternalServices.getIcePeers(),
  }),

  getDefaultBackgrounds: () => Background.DEFAULT_BACKGROUNDS,
  getBackground:   () => Background.read(_yMeta),
  setBackground:   (attrs) => Background.write(_ydoc, _yMeta, attrs),
};

// ── History log ───────────────────────────────────────────────────────────────

// A display name for a user id: the Peers panel's name for a connected
// peer, else a short id.
function peerName(id) {
  if (id === App.user.id) return App.user.name;
  return App.getPeers().find(p => p.id === id)?.name ?? String(id).slice(0, 6);
}

const escapeHtml = (str) => String(str).replace(/[&<>"]/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

// History text for an undo/redo op whose target is someone else's action:
// { line, owner }. null for a plain op, or when the actor reverted their own.
function revertLine(layer, op) {
  if (op.reverts == null) return null;
  const root = OpDag.revertRoot(OpDag.getOps(_ydoc, layer), op);
  if (!root || root.authorId === op.authorId) return null;
  const verb = op.gesture.startsWith('redo:') ? 'redid' : 'undid';
  const line = `${escapeHtml(peerName(op.authorId))} ${verb} ${escapeHtml(peerName(root.authorId))}'s ${describeGesture(op.gesture)}`;
  return { line, owner: root.authorId };
}

// Who an op's author is, for drawing their avatar: this peer, a connected
// peer, or a placeholder for someone who has left.
function authorProfile(id) {
  if (id === App.user.id) return App.user;
  return App.getPeers().find(p => p.id === id)
    ?? { id, name: String(id).slice(0, 6), color: '#6b6b6b', gradient: null };
}

// Undo or redo the chosen op from a history row, or say why not.
function stepOp(kind, layerName, opId) {
  SelectionLocal.clearClaims();
  const layer   = getOpLayer(layerName);
  const layerEl = layerElOf(layer);
  const run     = kind === 'undo' ? OpLayer.undoOp : OpLayer.redoOp;
  const done    = layerEl && run(_ydoc, layer, layerEl, _tableId, App.user.id, opId,
    { joinSequence: tablesAPI.getJoinSequenceArray(_ydoc) });
  if (done) UI.toast(kind === 'undo' ? 'Undone' : 'Redone');
  else UI.toast(whyNot(layer, opId), 'warn');
  return !!done;
}

function whyNot(layer, opId) {
  const row = OpLayer.historyOf(_ydoc, layer, _tableId, App.user.id, { only: opId })[0];
  if (row?.blockedBy.length) return 'Undo recent work on this element first.';
  if (row?.waitingOn.length) return 'Redo earlier work on this element first.';
  return 'That change can no longer be applied.';
}

// The row with the highest key among what each layer offers, with its layer's
// name on it. Ties fall to the op id so peers agree.
function newestAcrossLayers(rowOf, keyOf) {
  const rows = opLayers().flatMap(layer => {
    const row = rowOf(layer);
    return row ? [{ ...row, layer: layer.name }] : [];
  });
  return rows.sort((a, b) => (keyOf(b) - keyOf(a)) || (a.id < b.id ? 1 : -1))[0] ?? null;
}

// A human-readable label for an operation's gesture, for undo/redo
// history + toast text, shared by every op layer.
function describeGesture(gesture) {
  if (gesture.startsWith('undo:')) return describeGesture(gesture.slice('undo:'.length));
  if (gesture.startsWith('redo:')) return describeGesture(gesture.slice('redo:'.length));
  if (gesture.startsWith('menu:')) return gesture.slice('menu:'.length);
  if (gesture === 'delete-batch') return 'delete';
  if (gesture === 'move-batch')   return 'move';
  return gesture; // move, resize, place, delete, reparent, edit, ...
}

function onMetaChanged() {
  renderBackgroundLayer();
  UI.refreshFromDoc();
}

function renderBackgroundLayer() {
  Background.render(_svgEl, _yMeta);
  // The pattern was just rebuilt from scratch, so it has no patternTransform
  // yet — re-sync it to the current view so the tile doesn't jump to the
  // origin if the table is panned/zoomed when the background changes.
  Canvas.syncBackgroundTransform();
}

export { App };
