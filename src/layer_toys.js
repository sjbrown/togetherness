/**
 * layer_toys.js — the toys layer: tool registry, DOM operations, and the toy
 * behaviour contract (script activation, menu actions, lifecycle hooks).
 *
 * Data model — the live #toys-layer is the document. Gestures mutate it in
 * place and the op log records each one (op_layer.js), so internal toy
 * edits (recolor, flip, contents) travel as attribute/child mutations.
 *
 * #toys-layer
 *  └─ <g class="toy" data-id data-toy-type data-color>  ← placement + state
 *      └─ <svg x y width height viewBox>                    ← the live toy sub-document
 *          └─ ...toy content (defs, paths, tspans, <script>, ...)
 *      (optional)
 *          └─ ...class="tt_contents"
 *            └─ ...toy content (dragged in sub-toys)
 *
 * A toy's <script> nodes are part of that canonical tree (preserved through
 * import/export) but are never part of the live DOM. Activating them
 * (running the code, wiring up menu actions and lifecycle hooks) is a
 * separate step, in the "Toy behaviour contract" section
 *
 * ID format: tt-t-v1-XXXXX
 */
import * as Y from 'yjs';

const SVG_NS   = 'http://www.w3.org/2000/svg'
const XLINK_NS = 'http://www.w3.org/1999/xlink'
const ID_CHARS = 'abcdefghijkmnopqrstuvwxyzABCDEFGHLMNPQRTUV2346789'

import { runInEnvelope, isInsideEnvelope } from './envelope.js';
export { isInsideEnvelope };
import { defineOpLayer } from './op_layers.js';
import * as OpLayer from './op_layer.js';
// geometry.js is shape-agnostic geometry, shared with layer_drawing.js and
// layer_boun_pos.js.
import * as Geometry from './geometry.js';
import { ROTATE_ATTR, CENTER_PIVOT, getRotation, rotationCenter } from './geometry.js';
import { defaultParams } from './ui_radial.js';

// ── ID helpers ────────────────────────────────────────────────────────────────

function randomSlug(len = 5) {
  return Array.from({ length: len }, () =>
    ID_CHARS[Math.floor(Math.random() * ID_CHARS.length)]
  ).join('')
}

export function newToyId() {
  // tt (Togetherness Table) - t (toy) - v1 (version) - random slug
  return `tt-t-v1-${randomSlug()}`
}

const MIN_TOY_SIZE      = 30
const MAX_TOY_SIZE      = 420
const FALLBACK_TOY_SIZE = 64  // used when a dimension is missing/unparseable

function clampToySize(value) {
  const num = parseFloat(value)
  if (!Number.isFinite(num) || num < MIN_TOY_SIZE || num > MAX_TOY_SIZE) return FALLBACK_TOY_SIZE
  return num
}

// ── Color matrix ──────────────────────────────────────────────────────────────
// Recolorizes the toy's feColorMatrix filter to tint it with a new color
//
// The feColorMatrix "values" attribute is a 4×5 matrix applied to each pixel:
//   [R']   [r 0 0 0 0] [R]
//   [G'] = [g 0 0 0 0] [G]
//   [B']   [b 0 0 0 0] [B]
//   [A']   [0 0 0 1 0] [A]
//
// A white source pixel (1,1,1) becomes (r,g,b). Grey pixels scale linearly.
//
// If the color would be too dark (sum of RGB < 0.9), we boost it to 50%
// lightness so the black text stays visible.

/**
 * Convert HSL (degrees, percent, percent) to RGB in [0, 1].
 */
export function hslToRgb(h, s, l) {
  s /= 100; l /= 100
  const k = n => (n + h / 30) % 12
  const a = s * Math.min(l, 1 - l)
  const f = n => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)))
  return [f(0), f(8), f(4)]
}

/**
 * Build the 20-value feColorMatrix string that tints any grays SVG to `color`.
 * `color` must be a CSS color string. Accepts hsl(…), #rrggbb, or rgb(…).
 */
export function colorMatrixValues(color) {
  // Parse hsl(H, S%, L%) — our entityGradient always produces this format.
  const hslMatch = color.match(/hsl\(\s*([\d.]+)[,\s]+([\d.]+)%[,\s]+([\d.]+)%/)
  let r, g, b
  if (hslMatch) {
    ;[r, g, b] = hslToRgb(parseFloat(hslMatch[1]), parseFloat(hslMatch[2]), parseFloat(hslMatch[3]))
  } else {
    // Fallback: parse hex #rrggbb or #rgb
    const hex = color.replace('#', '')
    const full = hex.length === 3
      ? hex.split('').map(c => c + c).join('')
      : hex
    r = parseInt(full.slice(0,2), 16) / 255
    g = parseInt(full.slice(2,4), 16) / 255
    b = parseInt(full.slice(4,6), 16) / 255
  }
  // Boost very dark colors to 50% lightness so the marker stays visible
  if (r + g + b < 0.9) {
    const max = Math.max(r, g, b), min = Math.min(r, g, b)
    const hue = max === min ? 0
      : max === r ? ((g - b) / (max - min) + (g < b ? 6 : 0)) / 6
      : max === g ? ((b - r) / (max - min) + 2) / 6
      :             ((r - g) / (max - min) + 4) / 6
    ;[r, g, b] = hslToRgb(hue * 360, 50, 50)
  }
  const f = v => v.toFixed(4)
  return `${f(r)} 0 0 0 0  ${f(g)} 0 0 0 0  ${f(b)} 0 0 0 0  0 0 0 1 0`
}

// Rewrite url(#id) references in an attribute value using the id map.
function rewriteUrlRefs(value, idMap) {
  return value.replace(/url\(#([^)\s]+)\)/g, (m, id) =>
    idMap.has(id) ? `url(#${idMap.get(id)})` : m)
}

const EMPTY_MAP = new Map()

/**
 * Normalise one element arriving from outside the document (a toy template,
 * an imported .svg) into the attribute list it should carry inside it.
 *
 * ctx.idMap namespaces ids and the internal references that point at them;
 * ctx.classAddMap adds prefixed aliases alongside the tt_* classes;
 * ctx.prefix + ctx.accum.sequenceNumber mints identifiers for elements that
 * arrive without one. Returns [name, value] pairs, id first, so a caller can
 * apply them to a Y.XmlElement or a DOM node.
 *
 * Every element leaves here with a data-id. It is seeded from the element's
 * own id on first import and never rewritten afterwards, so later edits to
 * id (which belongs to the user) leave identity alone.
 */
export function parseForeignNode(node, ctx = {}) {
  const {
    prefix      = '',
    idMap       = EMPTY_MAP,
    classAddMap = EMPTY_MAP,
    accum,
    mintId      = true,
    keepForeign = false,
  } = ctx

  const mint = () => prefix + (accum ? accum.sequenceNumber++ : '')

  let elementId = node.getAttribute('id')
  if (elementId) elementId = idMap.get(elementId) ?? elementId
  else if (mintId) elementId = mint()

  let dataId = node.getAttribute('data-id')
  if (dataId) dataId = idMap.get(dataId) ?? dataId
  dataId = dataId || elementId || mint()

  const attrs = []
  if (elementId) attrs.push(['id', elementId])

  for (const attr of Array.from(node.attributes)) {
    if (!keepForeign && attr.namespaceURI && attr.namespaceURI !== XLINK_NS) continue

    const name = attr.localName
    if (name === 'id' || name === 'data-id') continue

    let value = attr.value
    if (name === 'href' && value.startsWith('#')) {
      const ref = value.slice(1)
      if (idMap.has(ref)) value = '#' + idMap.get(ref)
    } else if (name === 'class') {
      const classes = value.split(/\s+/).filter(Boolean)
      const allClasses = [...classes]
      for (const cls of classes) {
        if (classAddMap.has(cls)) allClasses.push(classAddMap.get(cls))
      }
      value = allClasses.join(' ')
    } else {
      value = rewriteUrlRefs(value, idMap)
    }
    attrs.push([attr.name, value])
  }

  attrs.push(['data-id', dataId])
  return attrs
}

/**
 * Recursively normalise an already-placed toy <g> arriving from outside
 * the document — loaded back in from a previously exported .svg — into a
 * fresh DOM subtree that satisfies the data-id invariant. Never mutates
 * el; the caller is free to read scripts off the original afterwards.
 *
 * Unlike svgTextToYXml (which places a *fresh* toy from its template and
 * namespaces every id against a fresh instance prefix), a reimported toy
 * already carries whatever namespacing it was placed with — so this
 * leaves idMap/classAddMap empty by default and mintId off.
 * parseForeignNode's data-id fallback still fires per element, which only
 * matters for a hand-crafted or pre-B1 file that never carried one.
 *
 * <script> children are always dropped — never part of a toy's own Yjs
 * subtree, live or at rest (see "Script hoisting"). Hoisting them into the
 * document is the caller's job, via extractScripts + hoistInlineScripts,
 * before or after calling this; order doesn't matter since el is untouched.
 */
export function normalizeForeignToySubtree(el, ctx) {
  // A fresh accum per top-level call keeps minted data-ids unique within
  // one import without the caller having to thread a counter through.
  // Recursive calls pass ctx explicitly and reuse it, so the counter is
  // shared across the whole subtree rather than reset at every node.
  const cx = ctx ?? {
    prefix:      `tt-t-${Math.random().toString(36).slice(2, 7)}__`,
    accum:       { sequenceNumber: 0 },
    mintId:      false,
    keepForeign: true,
  }

  const out = document.createElementNS(SVG_NS, el.localName)
  for (const [name, value] of parseForeignNode(el, cx)) {
    if (name === 'xlink:href') out.setAttributeNS(XLINK_NS, 'href', value)
    else                       out.setAttribute(name, value)
  }
  for (const child of Array.from(el.childNodes)) {
    if (child.nodeType === 1) {
      if (child.namespaceURI && child.namespaceURI !== SVG_NS) continue
      if (child.localName === 'script') continue
      out.appendChild(normalizeForeignToySubtree(child, cx))
    } else if (child.nodeType === 3 || child.nodeType === 4) {
      if (child.textContent.trim() !== '') out.appendChild(document.createTextNode(child.textContent))
    }
  }
  return out
}

/**
 * Toy contract for a DOM element arriving from outside the document (an
 * imported .svg's toys-layer child): <g class="toy" data-toy-type> with
 * ≥1 <svg> child. Anything else found directly inside #toys-layer is
 * invalid.
 *
 * data-id, id=, data-module, and .$() are never checked here and never
 * required — they're rendering/dispatch conveniences recomputed fresh by
 * the renderer at every depth, every time, not part of the on-disk
 * contract.
 */
export function isForeignToyG(el) {
  return el.localName === 'g' &&
         el.classList.contains('toy') &&
         el.getAttribute('data-toy-type') &&
         el.querySelector(':scope > svg')
}

/**
 * The whole toy-import contract for one #toys-layer child, in one call —
 * this is the only thing a caller outside layer_toys.js needs to know about a
 * reimported toy.
 *
 * Returns { parsedNode, scripts }. parsedNode is null when el doesn't
 * satisfy the toy contract (isForeignToyG) — the caller's only signal for
 * "not a toy", nothing else about the contract leaks out. On success,
 * parsedNode is el's subtree normalised for the data-id invariant
 * (normalizeForeignToySubtree) with any embedded <script>s already
 * stripped, and those scripts have already been hoisted into ydoc's own
 * scripts fragment — same as at placement time (addToyEl) — since
 * hoisting needs data-toy-type, which is exactly the kind of toy-contract
 * detail a caller storing/exporting documents shouldn't have to read.
 * scripts is returned too, for a caller that wants to know what was found
 * without re-deriving it.
 */
export function parseForeignToy(ydoc, el) {
  if (!isForeignToyG(el)) return { parsedNode: null, scripts: [] }

  const innerSvg = el.querySelector(':scope > svg')
  const scripts  = innerSvg ? extractScripts(innerSvg) : []
  if (scripts.length) hoistInlineScripts(ydoc, el.getAttribute('data-toy-type'), scripts)

  return { parsedNode: normalizeForeignToySubtree(el), scripts }
}

// ── Script hoisting ──────────────────────────────────────────────────────
//
// A toy's <script> tags never become part of its own DOM subtree.
// Two kinds, two different fates:
//   - src= (e.g. dice_utils.js) — never persisted at all. Fetched fresh off
//     the network every session (activateToyScripts, below), so whatever's
//     currently on disk is always what runs — freshness by construction,
//     no document involvement needed.
//   - inline (code lives nowhere but this one .svg template, e.g. d6's own
//     roll logic) — hoisted once into the document's own `scripts`
//     fragment, keyed by namespace, so a placed instance's behavior
//     survives even if this deployment's copy of the template is later
//     unreachable (a different deployment, a renamed/removed toyType, a
//     custom user-authored toy with no file on disk at all). One shared
//     copy per namespace, not one embedded copy per instance.
//
// Written once per document: if a namespace is already present, a later
// placement doesn't overwrite it. Two peers placing the very first-ever
// instance of a brand new toy type at the same moment could race and
// technically write different content for the same key (LWW) — accepted
// as an extremely rare edge case, not worth building conflict machinery
// for (an identical script from two provenances is the overwhelmingly
// common case, and isn't a conflict at all).

const SCRIPTS_KEY = 'scripts'

function getScriptsFragment(ydoc) {
  return ydoc.getXmlFragment(SCRIPTS_KEY)
}

/** Test-only: the document's hoisted-scripts fragment. */
export function _getScriptsFragment(ydoc) {
  return getScriptsFragment(ydoc)
}

/**
 * A toy SVG template's own <script> tags (direct children of the root
 * <svg> only — a template never has another toy's subtree nested inside
 * it the way a live, played-with document does), as plain data:
 * { namespace, src, code }[]. code is '' for a src-referenced script.
 */
export function extractScripts(root) {
  return Array.from(root.querySelectorAll(':scope > script')).map(el => ({
    namespace: el.getAttribute('data-namespace'),
    src:       el.getAttribute('src'),
    code:      el.getAttribute('src') ? '' : el.textContent,
  }))
}

/**
 * Hoist a template's inline scripts (src-referenced ones are skipped —
 * nothing to persist) into the document's scripts fragment, one per
 * namespace, only if that namespace isn't already present. Call from
 * inside the same transaction that places the toy.
 *
 * Records data-toy-type alongside data-namespace, so a foreign toyType —
 * one with no local TOY_TYPES entry, and therefore no file to fetch —
 * can still recover its own scripts later (see scriptsForType) by
 * filtering this fragment on toyType instead of activating by namespace
 * directly. Assumes inline namespace ↔ toyType is 1:1, true of every real
 * toy today (d6 only ever means dice_d6, tray_sum only ever means
 * tray_sum) — a future namespace shared inline across multiple toyTypes
 * would only be recoverable this way for whichever toyType hoisted it
 * first, same accepted-rare-edge-case tradeoff as the LWW collision itself.
 */
export function hoistInlineScripts(ydoc, toyType, scripts) {
  const yScripts = getScriptsFragment(ydoc)
  for (const { namespace, src, code } of scripts) {
    if (src || !namespace) continue
    if (yScripts.toArray().some(el => el.getAttribute('data-namespace') === namespace)) continue
    const yScript = new Y.XmlElement('script')
    yScript.setAttribute('data-namespace', namespace)
    yScript.setAttribute('data-toy-type', toyType)
    yScript.insert(0, [new Y.XmlText(code)])
    yScripts.insert(yScripts.length, [yScript])
  }
}

// ── Toy operations ────────────────────────────────────────────────────────────

// Cache of raw SVG text keyed by toy type. Populated on first fetch; subsequent
// placements of the same toy type skip the network round-trip and re-parse
// locally (cheap) instead of re-fetching (potentially slow / rate-limited).
const _svgTextCache = new Map()  // toyType → svgText string

/** Clear the SVG template cache. Intended for tests only. */
export function _clearSvgTextCache() { _svgTextCache.clear(); _candidateToyEls.clear() }

/**
 * Parse a toy SVG template into a detached DOM <svg>, namespaced per
 * instance the same way svgTextToYXml does.
 *
 * Returns { svgEl, colorMatrices, width, height, scripts }.
 */
export function svgTextToDom(svgText, prefix) {
  const dom  = new DOMParser().parseFromString(svgText, 'image/svg+xml')
  const root = dom.documentElement

  const idMap = new Map()
  for (const el of [root, ...root.querySelectorAll('[id]')]) {
    const id = el.getAttribute('id')
    if (id) idMap.set(id, prefix + id)
  }

  const classAddMap = new Map([
    ['tt_contents',          prefix + 'tt_contents'],
    ['tt_positions',         prefix + 'tt_positions'],
    ['tt_wh_follow_resize',  prefix + 'tt_wh_follow_resize'],
    ['tt_colored',           prefix + 'tt_colored'],
    ['tt_color_filter',      prefix + 'tt_color_filter'],
    ['tt_name',              prefix + 'tt_name'],
    ['tt_hit_plate',         prefix + 'tt_hit_plate'],
  ])

  const scripts = extractScripts(root)
  const ctx = { prefix, idMap, classAddMap, accum: { sequenceNumber: 0 } }
  const svgEl = normalizeForeignToySubtree(root, ctx)

  const width  = parseFloat(root.getAttribute('width'))  || 100
  const height = parseFloat(root.getAttribute('height')) || 100
  if (!svgEl.getAttribute('viewBox')) svgEl.setAttribute('viewBox', `0 0 ${width} ${height}`)

  const colorMatrices = [...svgEl.querySelectorAll('feColorMatrix')]
  return { svgEl, colorMatrices, width, height, scripts }
}

/**
 * Build a toy's rendered <g> wrapper, ready to insert into the layer.
 * attrs: { id, toyType, x, y, color } — x,y is the centre point.
 */
export function buildToyEl(attrs, svgText) {
  const { id, toyType, x, y, color } = attrs
  const { svgEl, colorMatrices, width: nativeWidth, height: nativeHeight, scripts } =
    svgTextToDom(svgText, `${id}__`)

  if (color) {
    const values = colorMatrixValues(color)
    for (const m of colorMatrices) m.setAttribute('values', values)
  }

  const width  = clampToySize(nativeWidth)
  const height = clampToySize(nativeHeight)
  svgEl.setAttribute('x',      String(x - width / 2))
  svgEl.setAttribute('y',      String(y - height / 2))
  svgEl.setAttribute('width',  String(width))
  svgEl.setAttribute('height', String(height))

  const g = document.createElementNS(SVG_NS, 'g')
  g.setAttribute('class',         'toy')
  g.setAttribute('data-toy-type', toyType)
  g.setAttribute('data-color',    color ?? '#888')
  g.setAttribute('data-id',       id)
  g.setAttribute('id',            id)
  g.setAttribute('data-module',   'toys')
  g.appendChild(svgEl)
  attachScopedLookup(g, id)

  return { toyEl: g, scripts }
}

/**
 * The options a tool's toy is initialized with: its colour plus every
 * declared tool option's current value.
 */
export function toolInitArgs(def, params, fallbackColor) {
  return {
    color: params.fill ?? fallbackColor,
    ...Object.fromEntries((def.options ?? []).map(o => [o.key, params[o.key]])),
  }
}

/**
 * A toy as it would be placed at (x, y): built from svgText and run through
 * the toy's initialize() hook with initArgs, but inert. It has no id,
 * data-id, data-module, data-toy-type or toy class (stripped after
 * initialize, which may read them), its scripts are dropped, and its
 * internal ids are scoped by a fresh prefix, so any number of copies can sit
 * in the canvas without being mistaken for a toy or colliding with each
 * other.
 */
let _previewSeq = 0
export function buildToyPreview(toyType, svgText, initArgs, { x = 0, y = 0 } = {}) {
  const { toyEl } = buildToyEl({ id: `preview-${++_previewSeq}`, toyType, x, y, color: initArgs.color }, svgText)
  try { runInitializers(toyEl, toyType, initArgs) } catch (err) { console.warn('[toys] preview initialize failed', err) }
  for (const attr of ['id', 'data-id', 'data-module', 'data-toy-type', 'class']) toyEl.removeAttribute(attr)
  return toyEl
}

/**
 * Place a toy into the live layer. Hoists the template's inline scripts
 * into ydoc, then appends the wrapper. Call from inside runInEnvelope.
 */
export function addToyEl(ydoc, layerEl, attrs, svgText) {
  const { toyEl, scripts } = buildToyEl(attrs, svgText)
  hoistInlineScripts(ydoc, attrs.toyType, scripts)
  layerEl.appendChild(toyEl)
  return toyEl
}

/**
 * Fetch a toyType's SVG template text, using/warming _svgTextCache.
 * Throws if toyType isn't registered in TOY_TYPES or the fetch fails.
 */
export async function fetchToySvgText(toyType) {
  let svgText = _svgTextCache.get(toyType)
  if (svgText) return svgText
  const def = TOY_TYPES[toyType]
  if (!def) throw new Error(`unknown toy type: ${toyType}`)
  const res = await fetch(`toy/${def.file}`)
  if (!res.ok) throw new Error(`failed to load ${def.file}: ${res.status}`)
  svgText = await res.text()
  _svgTextCache.set(toyType, svgText)
  return svgText
}

/**
 * <g class="toy" data-toy-type="...">,
 */
function isToyBoundaryEl(el) {
  return !!el?.hasAttribute?.('data-toy-type') &&
         (el.tagName === 'g' || el.classList?.contains('toy'))
}

/**
 * Clone toy's DOM, recursing into any nested toy instances
 * found inside it.
 * Every id — and every url(#...)/href referencing one — is rewritten
 *
 * <script> children are dropped, since every toyType involved is already
 * activated
 *
 * cloned accumulates { id, toyType, el } for every toy instance created,
 * root and nested alike, post-order (a nested toy is pushed before its
 * container).
 */
function cloneToyBoundary(sourceEl, newId, cloned) {
  const sourceId  = sourceEl.getAttribute('data-id')
  const oldPrefix = `${sourceId}__`
  const newPrefix = `${newId}__`
  const toyType   = sourceEl.getAttribute('data-toy-type')
  const color     = sourceEl.getAttribute('data-color')

  // Both id and data-id go through the same map: every source element
  // already carries a data-id (stamped at its own original placement),
  // and parseForeignNode's default behaviour is to copy that verbatim.
  // That would cause problems, the source subtree staying live in the document
  // right alongside its clone.
  const idMap = new Map()
  const mapId = (id) => {
    const suffix = id.startsWith(oldPrefix) ? id.slice(oldPrefix.length) : id
    idMap.set(id, newPrefix + suffix)
  }
  const sourceSvg = sourceEl.querySelector(':scope > svg')
  if (sourceSvg.getAttribute('id')) mapId(sourceSvg.getAttribute('id'))
  if (sourceSvg.getAttribute('data-id')) mapId(sourceSvg.getAttribute('data-id'))
  ;(function collectOwnIds(el) {
    // idMap covers only ids in THIS instance's own scope. The walk
    // stops at any nested toy boundary -- that gets its own scope via the
    // recursive cloneToyBoundary call in cloneNode, not this one.
    for (const child of el.children) {
      if (isToyBoundaryEl(child)) continue
      if (child.getAttribute('id')) mapId(child.getAttribute('id'))
      if (child.getAttribute('data-id')) mapId(child.getAttribute('data-id'))
      collectOwnIds(child)
    }
  })(sourceSvg)

  const ctx = {
    prefix: newPrefix, idMap, classAddMap: EMPTY_MAP,
    accum: { sequenceNumber: 0 }, mintId: false, keepForeign: true,
  }
  const cloneNode = (node) => {
    if (node !== sourceSvg && isToyBoundaryEl(node)) {
      return cloneToyBoundary(node, newToyId(), cloned)
    }
    const out = document.createElementNS(SVG_NS, node.localName)
    for (const [name, value] of parseForeignNode(node, ctx)) {
      if (name === 'xlink:href') out.setAttributeNS(XLINK_NS, 'href', value)
      else                       out.setAttribute(name, value)
    }
    for (const child of Array.from(node.childNodes)) {
      if (child.nodeType === 1) {
        if (child.namespaceURI && child.namespaceURI !== SVG_NS) continue
        if (child.localName === 'script') continue
        out.appendChild(cloneNode(child))
      } else if (child.nodeType === 3 || child.nodeType === 4) {
        if (child.textContent.trim() !== '') out.appendChild(document.createTextNode(child.textContent))
      }
    }
    return out
  }
  const svgEl = cloneNode(sourceSvg)

  // swap out a *stale* prefixed class left over from the source's
  // own placement.
  // Sweep those separately so the clone doesn't carry classes pointing back
  // at its source's namespace.
  for (const el of [svgEl, ...svgEl.querySelectorAll('[class]')]) {
    const classes = el.getAttribute('class')
    if (!classes?.includes(oldPrefix)) continue
    el.setAttribute('class', classes.split(/\s+/)
      .map(c => c.startsWith(oldPrefix) ? newPrefix + c.slice(oldPrefix.length) : c)
      .join(' '))
  }

  const g = document.createElementNS(SVG_NS, 'g')
  g.setAttribute('class',         'toy')
  g.setAttribute('data-toy-type', toyType)
  if (color) g.setAttribute('data-color', color)
  g.setAttribute('data-id',       newId)
  g.setAttribute('id',            newId)
  g.setAttribute('data-module',   'toys')

  // id/data-id/data-module above always get the NEW values. Any other
  // data-* the source's <g> carried (data-rotate, bespoke toy state) rides
  // along too, so a clone starts as a faithful copy, not a blank instance.
  for (const attr of Array.from(sourceEl.attributes)) {
    if (!attr.name.startsWith('data-')) continue
    if (g.hasAttribute(attr.name)) continue
    g.setAttribute(attr.name, attr.value)
  }

  g.appendChild(svgEl)
  attachScopedLookup(g, newId)

  cloned.push({ id: newId, toyType, el: g })
  return g
}

/**
 * Clone cloneeEl under a fresh id, placed at clonerEl: on its own
 * .tt_target marker if it has one, else its anchor. Then re-run
 * initialize() on every cloned instance.
 */
export function cloneToyAt(ydoc, layerEl, clonerEl, cloneeEl, opts = {}) {
  const target = clonerEl?.querySelector?.('.tt_target')
  const { x, y } = target ? getInnerAnchor(clonerEl, target) : getAnchor(clonerEl)
  const newId = newToyId()

  const { result } = ensureEnvelope(ydoc, layerEl, () => {
    const built = addClonedToyEl(layerEl, cloneeEl, newId, x, y)
    for (const { toyType, el } of built.cloned) runInitializers(el, toyType)
    return built
  }, { gesture: 'clone', ...opts })

  return { id: newId, cloned: result.cloned }
}

/**
 * Deep-clone an already-placed toy under a fresh id, nested toys and
 * all — the "duplicate this specific instance, live state and all"
 * counterpart to buildToyEl's "instantiate a fresh one from its
 * template". Used by supply-style toys (see src/toy/supply.svg) that
 * hand back a copy of whatever they're holding rather than conjuring a
 * blank instance.
 *
 * (x, y) is the new root instance's centre point in canvas space;
 * width/height carry over unchanged from the source
 *
 * Returns { toyEl, cloned }, where cloned lists every toy instance this
 * produced ({ id, toyType, el })
 */
export function cloneToyEl(sourceEl, newId, x, y) {
  const cloned = []
  const toyEl  = cloneToyBoundary(sourceEl, newId, cloned)
  const svgEl  = toyEl.querySelector(':scope > svg')
  const width  = parseFloat(svgEl.getAttribute('width'))  || FALLBACK_TOY_SIZE
  const height = parseFloat(svgEl.getAttribute('height')) || FALLBACK_TOY_SIZE
  svgEl.setAttribute('x', String(x - width / 2))
  svgEl.setAttribute('y', String(y - height / 2))
  return { toyEl, cloned }
}

/** Clone + append, mirroring addToyEl's relationship to buildToyEl. */
export function addClonedToyEl(layerEl, sourceEl, newId, x, y) {
  const result = cloneToyEl(sourceEl, newId, x, y)
  layerEl.appendChild(result.toyEl)
  return result
}


/**
 * Remove a toy element from the DOM by id — searches the whole toys tree,
 * including nested. Call from inside runInEnvelope; this function doesn't
 * open its own envelope, so it composes with whatever else the caller
 * folds into the same gesture (a batch delete, see OpLayer.makeOpLayerAPI).
 * Returns true if found and removed, false otherwise.
 *
 * Does not run the contents_change_handler cascade itself; the layer's
 * afterCapture hook runs it for whatever container the toy left.
 */
export function deleteEl(layerEl, id) {
  const el = layerEl.querySelector(`[data-id="${id}"]`)
  if (!el) return false
  el.remove()
  return true
}

/**
 * Move a toy to a new position in the containment tree: either into a
 * .tt_contents, or back to the top level of the toys layer
 *
 * Returns the moved DOM element
 *
 * Throws if:
 *  - id's own element isn't found in layerEl
 *  - containerElId is given but not found in layerEl
 *  - containerElId's own element has no .tt_contents
 *  - containerElId's .tt_contents has a data-tt-matches that id doesn't
 *    match (see acceptsToy)
 *  - containerElId is id itself, or one of id's own contained toys
 *
 * Also directly (synchronously) runs contents_change_handler for the
 * container being entered and, if el was already sitting inside one, the
 * container being left
 * Note, there's also an end-of-gesture scan (runContentsChangeCascadeInto)
 * called by runGesture as a backstop
 */
export function reparentEl(layerEl, id, containerElId) {
  const el = layerEl.querySelector(`[data-id="${id}"]`)
  if (!el) throw new Error(`[toys] reparentToy: toy not found: ${id}`)
  const elSvg = el.tagName === 'svg' ? el : el.querySelector('svg')
  if (!elSvg) throw new Error(`[toys] reparentToy: toy > svg not found: ${id}`)

  const previousContainerId = immediateContainingId(el)
  const previousContainerEl = previousContainerId && layerEl.querySelector(`[data-id="${previousContainerId}"]`)
  const previousContainerGeom = previousContainerEl && getGeom(previousContainerEl)
  const priorLocalX = parseFloat(elSvg.getAttribute('x')) || 0
  const priorLocalY = parseFloat(elSvg.getAttribute('y')) || 0

  let targetGroup
  let landingPosition = null
  let newContainerId = null
  if (containerElId == null) {
    targetGroup = layerEl
  } else {
    if (containerElId === id || el.querySelector(`[data-id="${containerElId}"]`)) {
      throw new Error(`[toys] reparentToy: cannot move ${id} into itself or one of its own contained toys (${containerElId})`)
    }
    const targetEl = layerEl.querySelector(`[data-id="${containerElId}"]`)
    if (!targetEl) {
      throw new Error(`[toys] reparentToy: target not found: ${containerElId}`)
    }
    const contentsGroup = getContentsGroup(targetEl)
    if (!contentsGroup) {
      throw new Error(`[toys] reparentToy: target ${containerElId} has no .tt_contents`)
    }
    if (!acceptsToy(contentsGroup, el)) {
      throw new Error(`[toys] reparentToy: ${containerElId} does not accept ${id} (see its data-tt-matches)`)
    }
    targetGroup = contentsGroup

    // If the target container exposes its own tt_positions circle
    // (getLandingPosition), el's own x/y are set so its centre lands there
    landingPosition = getLandingPosition(targetEl)
    newContainerId = containerElId
  }

  targetGroup.appendChild(el) // also removes el from its old parent — native DOM behavior

  if (landingPosition) {
    const w = parseFloat(elSvg.getAttribute('width'))  || 0
    const h = parseFloat(elSvg.getAttribute('height')) || 0
    elSvg.setAttribute('x', String(landingPosition.x - w / 2))
    elSvg.setAttribute('y', String(landingPosition.y - h / 2))
  } else if (containerElId == null && previousContainerGeom) {
    elSvg.setAttribute('x', String(previousContainerGeom.x + priorLocalX))
    elSvg.setAttribute('y', String(previousContainerGeom.y + priorLocalY))
  }

  if (newContainerId && newContainerId !== previousContainerId) {
    runContentsChangeHandlersFor(layerEl.querySelector(`[data-id="${newContainerId}"]`))
  }
  if (previousContainerId && previousContainerId !== newContainerId) {
    runContentsChangeHandlersFor(layerEl.querySelector(`[data-id="${previousContainerId}"]`))
  }

  return el
}


/**
 * Bounding box for a rendered toy svgEl, read from its embedded <svg> child's
 * x/y/width/height. Returns { x, y, width, height } or null.
 */
export function getGeom(svgEl) {
  const svg = svgEl?.tagName === 'svg' ? svgEl : svgEl?.querySelector?.('svg')
  if (!svg) return null
  const x = parseFloat(svg.getAttribute('x'))
  const y = parseFloat(svg.getAttribute('y'))
  const w = parseFloat(svg.getAttribute('width'))
  const h = parseFloat(svg.getAttribute('height'))
  if ([x, y, w, h].some(Number.isNaN)) return null
  return { x, y, width: w, height: h }
}

/**
 * The drag anchor for a toy is its centre point — matching how addToyEl places
 * it: x = center - width/2, y = center - height/2 (the toy's own native size).
 * Returns { x, y } in canvas-space, or { x: 0, y: 0 } if geom is unavailable.
 */
export function getAnchor(svgEl) {
  const geom = getGeom(svgEl)
  if (!geom) return { x: 0, y: 0 }
  return { x: geom.x + geom.width / 2, y: geom.y + geom.height / 2 }
}

/**
 * Canvas-space centre of innerEl, an element living somewhere inside
 * toyRootEl's embedded <svg>
 * Replicates the browser's default 'xMidYMid meet' viewBox scaling.
 *
 * innerEl must carry cx/cy (circle/ellipse) or x/y(+width/height)
 * anything else — or a missing/malformed viewBox — falls back to the
 * toy's own overall anchor via getAnchor().
 */
export function getInnerAnchor(toyRootEl, innerEl) {
  const outerSvg = toyRootEl?.tagName === 'svg' ? toyRootEl : toyRootEl?.querySelector?.('svg')
  if (!outerSvg || !innerEl) return getAnchor(toyRootEl)

  const outX = parseFloat(outerSvg.getAttribute('x'))      || 0
  const outY = parseFloat(outerSvg.getAttribute('y'))      || 0
  const outW = parseFloat(outerSvg.getAttribute('width'))  || 0
  const outH = parseFloat(outerSvg.getAttribute('height')) || 0
  const vb = (outerSvg.getAttribute('viewBox') || `0 0 ${outW} ${outH}`).trim().split(/[\s,]+/).map(Number)
  const [vbX, vbY, vbW, vbH] = vb
  if (!outW || !outH || !vbW || !vbH) return getAnchor(toyRootEl)

  const scale   = Math.min(outW / vbW, outH / vbH)
  const offsetX = (outW - vbW * scale) / 2
  const offsetY = (outH - vbH * scale) / 2

  let cx, cy
  if (innerEl.hasAttribute('cx')) {
    cx = parseFloat(innerEl.getAttribute('cx')) || 0
    cy = parseFloat(innerEl.getAttribute('cy')) || 0
  } else if (innerEl.hasAttribute('x')) {
    cx = (parseFloat(innerEl.getAttribute('x')) || 0) + (parseFloat(innerEl.getAttribute('width'))  || 0) / 2
    cy = (parseFloat(innerEl.getAttribute('y')) || 0) + (parseFloat(innerEl.getAttribute('height')) || 0) / 2
  } else {
    return getAnchor(toyRootEl)
  }

  return { x: outX + offsetX + (cx - vbX) * scale, y: outY + offsetY + (cy - vbY) * scale }
}

function pointInRect(x, y, rect) {
  return x >= rect.x && x <= rect.x + rect.width &&
         y >= rect.y && y <= rect.y + rect.height
}

/**
 * Hit-test a toy's drop position against every top-level
 * .tt_contents-having element.
 * 
 * Returns the id of the first such element whose bounds contain the
 * dragged toy's centre point — or null if none does.
 *
 *  - (rx, ry) is the drop centre point
 *
 * Only top-level toys are considered — nested toys (e.g. a tray inside a
 * bag) are deliberately out of scope.
 *
 */
export function findDropTarget(layerEl, draggedId, rx, ry) {
  if (!layerEl) return null
  const draggedEl = layerEl.querySelector(`:scope > [data-id="${draggedId}"]`)
  if (!draggedEl) return null
  return containerAt(layerEl, rx, ry, draggedId, group => acceptsToy(group, draggedEl))
}

/**
 * findDropTarget for a toy not yet on the table: the container a new
 * toyType toy placed centred on (rx, ry) would land in, or null. A
 * container with a data-tt-matches is tested against the toyType's
 * template, so it only matches once that template is cached
 * (fetchToySvgText).
 */
export function findDropTargetForType(layerEl, toyType, rx, ry) {
  if (!layerEl) return null
  return containerAt(layerEl, rx, ry, null, group => {
    if (!group.getAttribute('data-tt-matches')) return true
    const candidate = candidateToyEl(toyType)
    return !!candidate && acceptsToy(group, candidate)
  })
}

// First top-level toy other than skipId whose bounds contain (rx, ry) and
// whose tt_contents group passes accepts(group).
function containerAt(layerEl, rx, ry, skipId, accepts) {
  for (const el of layerEl.querySelectorAll(':scope > [data-id]')) {
    const targetId = el.getAttribute('data-id')
    if (targetId === skipId) continue
    const contentsGroup = getContentsGroup(el)
    if (!contentsGroup || !accepts(contentsGroup)) continue

    const targetGeom = getGeom(el)
    if (targetGeom && pointInRect(rx, ry, targetGeom)) return targetId
  }
  return null
}

// A detached wrapper built from toyType's cached template, for matching
// selectors against. Never inserted anywhere.
const _candidateToyEls = new Map()
function candidateToyEl(toyType) {
  const cached = _candidateToyEls.get(toyType)
  if (cached) return cached
  const svgText = _svgTextCache.get(toyType)
  if (!svgText) return null
  const { toyEl } = buildToyEl({ id: `candidate-${toyType}`, toyType, x: 0, y: 0 }, svgText)
  _candidateToyEls.set(toyType, toyEl)
  return toyEl
}

/**
 * Reparent id into containerElId and, unless the container has its own
 * landing position, centre it on canvas-space (x, y). Call from inside a
 * gesture. Throws as reparentEl does.
 */
export function moveIntoContainer(layerEl, id, containerElId, x, y) {
  const containerEl = layerEl.querySelector(`[data-id="${containerElId}"]`)
  const hasLandingPosition = !!containerEl && !!getLandingPosition(containerEl)
  reparentEl(layerEl, id, containerElId)
  if (hasLandingPosition) return
  const movedEl = layerEl.querySelector(`[data-id="${id}"]`)
  const containerGeom = containerEl && getGeom(containerEl)
  if (movedEl && containerGeom) applyMove(movedEl, x - containerGeom.x, y - containerGeom.y)
}

/**
 * Whether a container's tt_contents group accepts toyEl. The group may carry
 * a `data-tt-matches` attribute: a CSS selector (`.card`) that toyEl's wrapper or
 * its own inner <svg> must match, the same two elements a tt_positions
 * group's own `data-tt-matches` is compared against when snapping. No
 * `data-tt-matches` on a container accepts anything.
 *
 * A selector that doesn't parse accepts nothing, and says so.
 */
export function acceptsToy(contentsGroup, toyEl) {
  const selector = contentsGroup.getAttribute('data-tt-matches')
  if (!selector) return true
  return selectorMatchesToy(selector, toyEl)
}

/**
 * Whether a CSS selector matches toyEl's wrapper or its own inner <svg>. An
 * empty selector matches nothing, so callers decide what "no selector" means.
 * A selector that doesn't parse matches nothing, and says so.
 */
export function selectorMatchesToy(selector, toyEl) {
  if (!selector) return false
  try {
    return toyEl.matches(selector) || !!toyEl.querySelector(':scope > svg')?.matches(selector)
  } catch (err) {
    console.warn(`[toys] data-tt-matches="${selector}" is not a valid selector`)
    return false
  }
}

export function getContentsGroup(domEl) {
  return domEl.querySelector(`.${domEl.id}__tt_contents`)
}

export function getLandingPosition(containerEl) {
  const containerId = containerEl?.getAttribute('data-id')
  const circle = containerId && containerEl.querySelector(`.${containerId}__tt_positions circle`)
  if (!circle) return null
  return {
    x: parseFloat(circle.getAttribute('cx')) || 0,
    y: parseFloat(circle.getAttribute('cy')) || 0,
  }
}

/**
 * Matrix mapping points in localEl's own coordinate space into layerEl's
 * coordinate space: layerEl^-1 * localEl, via getScreenCTM().
 *
 * getScreenCTM() is the one SVG API that correctly folds in a toy's
 * viewBox-to-width/height scaling (e.g. a supply toy whose width/height
 * were bumped up while its viewBox stayed put) plus any nested <g>
 * transforms, at any depth — no hand-rolled 'xMidYMid meet' math needed.
 * "Screen space" here is just the one coordinate frame every SVG element
 * is guaranteed to share; the whole conversion collapses to a single
 * matrix multiply, not a real round trip through pixels.
 *
 * Returns null if either element isn't attached to a rendered SVG
 * (getScreenCTM() returns null in that case).
 */
function localToLayerMatrix(localEl, layerEl) {
  const layerCtm = layerEl?.getScreenCTM?.()
  const localCtm = localEl?.getScreenCTM?.()
  if (!layerCtm || !localCtm) return null
  return layerCtm.inverse().multiply(localCtm)
}

/**
 * domEl's tt_positions circles, converted into layerEl's coordinate space.
 *
 * layerInv is layerEl's inverted screen CTM, precomputed once by the
 * caller and passed in — getScreenCTM() forces layout, so callers that
 * loop over many owners (getSnapPoints, ownersAtPoint, directOccupantIds)
 * should look it up once per call rather than once per owner.
 */
function getPositionsMeta(domEl, layerInv) {
  const NULL = { g: null, matches: null, snapRadius: null, circles: null, canvasCircles: null }
  const g = domEl?.querySelector?.(`.${domEl.id}__tt_positions`) ?? null
  if (!g) return NULL

  const circles = g.querySelectorAll(`circle`)
  if (!circles.length) return NULL
  const c0 = circles[0]
  const snapRadius = Number(g.getAttribute('data-snap-radius') ?? c0.getAttribute('r'))
  const matches = g.getAttribute('data-tt-matches') || '';

  const groupCtm = g.getScreenCTM?.()
  const m = layerInv && groupCtm ? layerInv.multiply(groupCtm) : null
  if (!m) return NULL
  const scale = Math.hypot(m.a, m.b)

  const canvasCircles = []
  circles.forEach((c) => {
    const cx = Number(c.getAttribute('cx') ?? 0)
    const cy = Number(c.getAttribute('cy') ?? 0)
    canvasCircles.push({
      id: c.getAttribute('id') ?? '',
      r: Number(c.getAttribute('r') ?? 0) * scale,
      cx: cx * m.a + cy * m.c + m.e,
      cy: cx * m.b + cy * m.d + m.f,
    })
  })
  return { g, matches, snapRadius, circles, canvasCircles }
}

/**
 * Scan the toys layer for top-level toys offering a tt_positions pos-set
 */
export function getSnapPoints(layerEl) {
  const points = []
  const layerInv = layerEl?.getScreenCTM?.()?.inverse?.() ?? null

  for (const ownerEl of layerEl.querySelectorAll(':scope > [data-id]')) {
    const ownerId = ownerEl.getAttribute('data-id')
    const { g, canvasCircles, matches } = getPositionsMeta(ownerEl, layerInv)
    if (!g) continue

    for (const c of canvasCircles) {
      points.push({ cx: c.cx, cy: c.cy, snapRadius: c.r, circleId: c.id, ownerId, matches })
    }
  }

  return points
}

// ── positions bookkeeping (self-contained — no caller-supplied ownership) ──



/**
 * { ownerId, positionId } for every OTHER toy's tt_positions point that
 * sits exactly on (cx, cy)
 * A single owner can appear more than once if it happens to have more than
 * one circle at the same coordinate.
 */
function ownersAtPoint(layerEl, cx, cy, excludeId) {
  const matches = []
  const layerInv = layerEl?.getScreenCTM?.()?.inverse?.() ?? null

  for (const el of layerEl.querySelectorAll(':scope > [data-id]')) {
    const ownerId = el.getAttribute('data-id')
    if (ownerId === excludeId) continue

    const { g, canvasCircles } = getPositionsMeta(el, layerInv)
    if (!g) continue

    for (const c of canvasCircles ) {
      if (c.cx === cx && c.cy === cy) {
        matches.push({ ownerId, positionId: c.id })
      }
    }
  }
  return matches
}

/** Ids of every top-level toy currently sitting exactly on one of el's OWN tt_positions points. */
function directOccupantIds(layerEl, hostEl) {
  const toyIdsAt = function(circle) {
    const excludeId = hostEl.getAttribute('data-id')
    const ids = []
    for (const el of layerEl.querySelectorAll(':scope > [data-id]')) {
      const id = el.getAttribute('data-id')
      if (id === excludeId || !getGeom(el)) continue
      const anchor = getAnchor(el)
      if (anchor.x === circle.cx && anchor.y === circle.cy) ids.push(id)
    }
    return ids
  }

  const layerInv = layerEl?.getScreenCTM?.()?.inverse?.() ?? null
  const { g, canvasCircles } = getPositionsMeta(hostEl, layerInv)
  if (!g) return []

  const ids = new Set()
  for (const c of canvasCircles) {
    for (const id of toyIdsAt(c)) ids.add(id)
  }
  return [...ids]
}

export function departingPositionEvents(layerEl, el) {
  if (!layerEl || !el || !getGeom(el)) return []
  const selfId = el.getAttribute('data-id')
  const anchor = getAnchor(el)
  const events = []
  for (const { ownerId, positionId } of ownersAtPoint(layerEl, anchor.x, anchor.y, selfId)) {
    events.push({ fnName: 'on_position_vacated', elemId: ownerId, positionId, ownerId, movingId: selfId })
    events.push({ fnName: 'on_depart_position', elemId: selfId,  positionId, ownerId, movingId: selfId })
  }
  return events
}

export function arrivingPositionEvents(layerEl, el, x, y) {
  if (!layerEl || !el) return []
  const selfId = el.getAttribute('data-id')
  const events = []
  for (const { ownerId, positionId } of ownersAtPoint(layerEl, x, y, selfId)) {
    events.push({ fnName: 'on_position_occupied', elemId: ownerId, positionId, ownerId, movingId: selfId })
    events.push({ fnName: 'on_arrive_position', elemId: selfId,  positionId, ownerId, movingId: selfId })
  }
  return events
}

/**
 * Bring el to the topmost z-order among top-level toys, then recursively
 * do the same for whatever's currently stacked on el's OWN tt_positions —
 * and for whatever's stacked on THEIR positions, and so on down the whole
 * stack. Each level is promoted in its existing relative order to the
 * others at that level, so siblings never swap places, only rise as a
 * group above whatever they're stacked on.
 *
 * A DOM-only reorder: appendChild within the same parent changes paint
 * order without touching any attributes, so this doesn't disturb anything
 * else about the promoted elements. `seen` guards against a malformed/
 * cyclic stacking relationship recursing forever.
 */
export function promoteZOrder(layerEl, el, seen = new Set()) {
  if (!layerEl || !el) return
  const toyId = el.getAttribute('data-id')
  if (seen.has(toyId)) return
  seen.add(toyId)

  const occupantIds = new Set(directOccupantIds(layerEl, el))
  OpLayer.bringToFront(layerEl, el) // el itself → topmost (so far)

  if (!occupantIds.size) return
  // Promote occupants in their existing relative order (not occupantIds'
  // discovery order, which follows circle/DOM-scan order, not z-order).
  const inOrder = [...layerEl.querySelectorAll(':scope > [data-id]')]
    .filter(o => occupantIds.has(o.getAttribute('data-id')))
  for (const occupant of inOrder) promoteZOrder(layerEl, occupant, seen)
}

/**
 * Move el to new centre (x, y), carrying its whole stack along with it —
 * whatever's sitting on el's tt_positions, and whatever's sitting on
 * THEIR positions, recursively — so a stack moves as one rigid body
 * rather than the base sliding out from under everything on top of it.
 *
 * Every member's offset is computed from a single upfront traversal (el's
 * own geometry, unchanged at this point) before anything is actually
 * moved, so later members in the walk never read another member's
 * already-updated position.
 */
export function moveToyAndStack(layerEl, el, x, y) {
  if (!el) return
  if (!getGeom(el)) { applyMove(el, x, y); return }
  const anchor = getAnchor(el)
  const dx = x - anchor.x
  const dy = y - anchor.y

  const stack = []
  const seen = new Set()
  const collect = (member) => {
    const id = member.getAttribute('data-id')
    if (seen.has(id)) return
    seen.add(id)
    stack.push(member)
    if (!layerEl) return
    for (const occId of directOccupantIds(layerEl, member)) {
      const occEl = layerEl.querySelector(`:scope > [data-id="${occId}"]`)
      if (occEl) collect(occEl)
    }
  }
  collect(el)

  const targets = stack.map(member => {
    const hasGeom = !!getGeom(member)
    const a = hasGeom ? getAnchor(member) : null
    return { member, cx: a ? a.x + dx : x, cy: a ? a.y + dy : y }
  })
  for (const { member, cx, cy } of targets) applyMove(member, cx, cy)
}

// ── Rotation ─────────────────────────────────────────────────────────────────
// The model is geometry.js's. Offered when a toy's embedded <svg> declares
// class="tt_able_rotate", always about the toy's own centre. data-rotate
// lives on the outer <g>; the transform is drawn on the <svg>'s .tt_rotor,
// in viewBox units, so it depends only on the toy's size.

// Chips/cards' own rotation step, in degrees -- a fixed grain, not user-adjustable.
export const ROTATE_SNAP_DEG = 45

/** A toy's rotation resolved against geometry: { deg, cx, cy } about its centre, or null when unrotated. */
export function resolveRotation(domEl, geom = getGeom(domEl)) {
  return Geometry.resolveRotation(domEl, geom, CENTER_PIVOT)
}

// The <svg>'s viewBox as { x, y, width, height }, else 0 0 width height.
function viewBoxGeom(svg) {
  const vb = (svg.getAttribute('viewBox') ?? '').trim().split(/[\s,]+/).map(Number)
  if (vb.length === 4 && vb.every(Number.isFinite)) {
    return { x: vb[0], y: vb[1], width: vb[2], height: vb[3] }
  }
  return {
    x: 0, y: 0,
    width:  parseFloat(svg.getAttribute('width'))  || 0,
    height: parseFloat(svg.getAttribute('height')) || 0,
  }
}

/**
 * Project a toy's stored rotation onto its .tt_rotor as a transform about
 * the centre of its own viewBox. Called after a rotate or a resize.
 */
export function syncRotation(domEl) {
  if (!domEl?.hasAttribute?.(ROTATE_ATTR)) return
  const svg   = domEl.querySelector(':scope > svg')
  const rotor = svg?.querySelector(':scope > .tt_rotor')
  if (!rotor) return
  const rot = Geometry.resolveRotation(domEl, viewBoxGeom(svg), CENTER_PIVOT)
  const transform = Geometry.rotationTransform(rot)
  if (transform) rotor.setAttribute('transform', transform)
  else           rotor.removeAttribute('transform')
}

// No tt_able_rotate guard: selectModes already gates the whole rotate
// gesture behind offering 'sel-rotate' in the first place.
export function applyRotate(domEl, deg) {
  if (!domEl) return
  domEl.setAttribute(ROTATE_ATTR, String(Geometry.normalizeAngle(deg)))
  syncRotation(domEl)
}

export function selectModes(domEl) {
  const ownSvg = domEl?.querySelector?.(':scope > svg')
  let modes = ['sel-action']
  if (!!ownSvg?.classList.contains('tt-mode-resize')) {
    modes.push('sel-resize')
  }
  if (!!ownSvg?.classList.contains('tt_able_rotate')) {
    modes.push('sel-rotate')
  }
  if (!!ownSvg?.classList.contains('tt-mode-rummage')) {
    modes.push('sel-rummage')
  }
  return modes
}

function selectModeCycle(domEl) {
  return selectModes(domEl)
}

export function nextSelectMode(domEl, currentMode) {
  const cycle = selectModeCycle(domEl)
  const i = cycle.indexOf(currentMode)
  return cycle[(i + 1) % cycle.length]
}


/**
 * Apply a toy move to a live DOM element. Call inside a gesture.
 * domEl is the rendered <g> wrapper; updates the embedded <svg> x/y directly.
 * (cx, cy) is the centre anchor point.
 */
export function applyMove(domEl, cx, cy) {
  if (!domEl) return
  const domSvg = domEl.querySelector?.('svg')
  if (!domSvg) return
  const halfW = Math.round(parseFloat(domSvg.getAttribute('width')  ?? String(FALLBACK_TOY_SIZE)) / 2)
  const halfH = Math.round(parseFloat(domSvg.getAttribute('height') ?? String(FALLBACK_TOY_SIZE)) / 2)
  domSvg.setAttribute('x', cx - halfW)
  domSvg.setAttribute('y', cy - halfH)
}

// Resize corner indices — shared with overlay.js's corner-handle geometry
// (Overlay.resizeCorners returns points in this same order) so the corner
// canvas.js reads off a pressed handle can be passed straight through to
// computeResize without any translation. The order is NW, NE, SE, SW.
export const RESIZE_CORNER_NW = 0
export const RESIZE_CORNER_SE = 2

const MIN_RESIZE_SIZE = MIN_TOY_SIZE // never let a drag shrink a toy below this
const MAX_RESIZE_SIZE = 4000         // generous sanity cap

function clampResizeDim(value, lo = MIN_RESIZE_SIZE, hi = MAX_RESIZE_SIZE) {
  return Math.min(hi, Math.max(lo, Math.round(value)))
}

function parseWH(attr, fallback) {
  const [w, h] = String(attr ?? '').trim().split(/\s+/).map(parseFloat)
  return {
    w: Number.isFinite(w) ? w : fallback,
    h: Number.isFinite(h) ? h : fallback,
  }
}

/**
 * A toy's resize limits, from data-tt-resize-min / data-tt-resize-max
 * ("width height") on its own root <svg>; the layer defaults otherwise.
 */
export function resizeLimits(domEl) {
  const svg = domEl?.querySelector?.(':scope > svg')
  return {
    min: parseWH(svg?.getAttribute('data-tt-resize-min'), MIN_RESIZE_SIZE),
    max: parseWH(svg?.getAttribute('data-tt-resize-max'), MAX_RESIZE_SIZE),
  }
}

/**
 * A toy's own corner-drag resize, within the toy's resize limits. The
 * shared corner-opposite-fixed algorithm lives in geometry.js. Toys have one
 * resize flavor (corner-drag), so `mode` is unused -- it is there so every
 * layer's computeResize takes the same arguments.
 */
export function computeResize(mode, startRect, corner, px, py, domEl) {
  const { min, max } = resizeLimits(domEl)
  return Geometry.computeResizeCornerRect(startRect, corner, px, py, min, max)
}

/**
 * Apply a resize to a live DOM element. Call inside a gesture.
 * domEl is the rendered <g> wrapper.
 */
export function applyResize(domEl, x, y, width, height) {
  if (!domEl) return
  const domSvg = domEl.querySelector?.('svg')
  if (!domSvg) return
  const toyId = domEl.getAttribute('data-id')
  const { min, max } = resizeLimits(domEl)
  const w = clampResizeDim(width,  min.w, max.w)
  const h = clampResizeDim(height, min.h, max.h)

  domSvg.setAttribute('x', String(Math.round(x)))
  domSvg.setAttribute('y', String(Math.round(y)))
  domSvg.setAttribute('width',  String(w))
  domSvg.setAttribute('height', String(h))
  domSvg.setAttribute('viewBox', `0 0 ${w} ${h}`)
  // Keeps a resized toy's rotation pivot centred on its new size.
  syncRotation(domEl)

  if (!toyId) return
  for (const el of domSvg.querySelectorAll(`.${toyId}__tt_wh_follow_resize`)) {
    el.setAttribute('width',  String(w))
    el.setAttribute('height', String(h))
  }
}

// ── scoped id lookup for toy handler code ($) ───────────────────────────────
//
// Ids are namespaced per instance (see elementToYXml) so placed toys never
// collide, but that means a bare selector like '#pie4', the natural way
// to write toy handler code, won't match. rootEl.$(selector) rewrites
// every #token in the selector to the instance's namespaced id first, then
// queries from the toy's root <g>. A handler holding a nested element can
// reach it via elem.closest('g.toy').$(...)
const ID_TOKEN_RE = /#([\w-]+)/g

function rewriteSelector(selector, toyId) {
  const prefix = `${toyId}__`
  return selector.replace(ID_TOKEN_RE, (_, token) => `#${prefix}${token}`)
}

function attachScopedLookup(rootEl, toyId) {
  rootEl.$ = selector => rootEl.querySelector(rewriteSelector(selector, toyId))
  return rootEl
}

/**
 * Summarise a rendered toy svgEl as a plain layer-object descriptor.
 */
function toyData(svgEl) {
  const id      = svgEl.getAttribute('data-id')
  const toyType = svgEl.getAttribute('data-toy-type') ?? 'toy'
  const color   = svgEl.getAttribute('data-color') ?? '#888'
  return {
    id,
    label: toyType.replace(/_/g, ' '),
    fill:  color,
    kind:  toyType,
  }
}

/** A toy's rendered <g> wrapper, by toy id. Top level only. */
export function findEl(layerEl, id) {
  return layerEl?.querySelector(`:scope > [data-id="${id}"]`) ?? null
}

/** Every top-level toy wrapper in z-order. */
export function listEls(layerEl) {
  return layerEl ? [...layerEl.querySelectorAll(':scope > g.toy')] : []
}

export function layerData(layerEl) {
  return listEls(layerEl).map(toyData)
}

/** Snapshot a rendered toy's state: id, type, color and centre. */
export function getTtState(toyEl) {
  if (!toyEl) return null
  const id      = toyEl.getAttribute('data-id')
  const toyType = toyEl.getAttribute('data-toy-type')
  const color   = toyEl.getAttribute('data-color') ?? '#888'
  const svgEl   = toyEl.querySelector(':scope > svg')
  const x       = svgEl ? Number(svgEl.getAttribute('x') ?? 0) : 0
  const y       = svgEl ? Number(svgEl.getAttribute('y') ?? 0) : 0
  const width   = svgEl ? Number(svgEl.getAttribute('width')  ?? FALLBACK_TOY_SIZE) : FALLBACK_TOY_SIZE
  const height  = svgEl ? Number(svgEl.getAttribute('height') ?? FALLBACK_TOY_SIZE) : FALLBACK_TOY_SIZE
  return { id, toyType, color, cx: x + width / 2, cy: y + height / 2 }
}

export const TOOLS = [
  {
    name:    'd6',
    toyType: 'dice_d6',
    file: 'dice_d6.svg',
    label: 'D6',
    iconUrl: 'toy/dice_d6.svg',
    layer:   'toys',
    defaults: { fill: '#f8f8e5' },
    options: [
      { kind: 'color-hsl', key: 'fill', label: 'Die color', show: ['add', 'edit', 'addQuick'] },
    ],
  },
  {
    name:    'polyhedron',
    toyType: 'polyhedron',
    file: 'polyhedron.svg',
    label: 'Polyhedron',
    iconUrl: 'toy/polyhedron.svg',
    layer:   'toys',
    defaults: { fill: '#f8f8e5', numFaces: 20, showNumFaces: true },
    options: [
      { kind: 'color-hsl', key: 'fill', label: 'Die color', show: ['add', 'edit', 'addQuick'] },
      { kind: 'number', key: 'numFaces', label: 'Faces', min: 2, max: 100, step: 1, show: ['add'] },
      { kind: 'bool', key: 'showNumFaces', label: 'Show face count', show: ['add'] },
    ],
  },
  {
    name:    'meeple',
    toyType: 'meeple',
    file: 'meeple.svg',
    label: 'Meeple',
    iconUrl: 'toy/meeple.svg',
    layer:   'toys',
    defaults: { fill: '#e8d800', size: 1, orientation: 1 },
    options: [
      { kind: 'color-hsl', key: 'fill', label: 'Meeple color', show: ['add', 'edit', 'addQuick'] },
      { kind: 'number', key: 'size', label: 'Size', min: 1, max: 2, step: 1, show: ['add'] },
      { kind: 'number', key: 'orientation', label: 'Orientation', min: 1, max: 2, step: 1, show: ['add'] },
    ],
  },
  {
    name:    'chip',
    toyType: 'chip',
    file: 'chip.svg',
    label: 'Chip',
    iconUrl: 'toy/chip.svg',
    layer:   'toys',
    defaults: { fill: '#0808e5', value: 5 },
    options: [
      { kind: 'color-hsl', key: 'fill', label: 'Chip color', show: ['add', 'edit', 'addQuick'] },
      { kind: 'number', key: 'value', label: 'Chip value', min: 1, max: 25, step: 1, show: ['add'] },
    ],
  },
  {
    name:    'bag',
    toyType: 'bag',
    file: 'bag.svg',
    label: 'Bag',
    iconUrl: 'toy/bag.svg',
    layer:   'toys',
    defaults: { fill: '#311' },
    options: [
      { kind: 'color-hsl', key: 'fill', label: 'Bag color', show: ['add', 'edit', 'addQuick'] },
    ],
  },
  {
    name:    'supply',
    toyType: 'supply',
    file: 'supply.svg',
    label: 'Supply',
    iconUrl: 'toy/supply.svg',
    layer:   'toys',
    defaults: { fill: '#fafafa' },
    options: [],
  },
  {
    name:    'tray_sum',
    toyType: 'tray_sum',
    file: 'tray_sum.svg',
    label: 'Sum Tray',
    iconUrl: 'toy/tray_sum.svg',
    layer:   'toys',
    defaults: { fill: '#fefed8' },
    options: [
      { kind: 'color-hsl', key: 'fill', label: 'Tray color', show: ['add', 'edit', 'addQuick'] },
    ],
  },
  {
    name:    'token_glass',
    toyType: 'token_glass',
    file: 'token_glass.svg',
    label: 'Token',
    iconUrl: 'toy/token_glass.svg',
    layer:   'toys',
    defaults: { fill: '#fa2020', value: 0 },
    options: [
      { kind: 'color-hsl', key: 'fill', label: 'Token color', show: ['add', 'edit', 'addQuick'] },
      { kind: 'number', key: 'value', label: 'Token style', min: 0, max: 30, step: 1, show: ['add'] },
    ],
  },
  {
    name:    'single_poker_card',
    toyType: 'single_poker_card',
    file: 'single_poker_card.svg',
    label: 'Poker Card',
    iconUrl: 'toy/single_poker_card.svg',
    layer:   'toys',
    defaults: { fill: '#fa2020', suit: 1, rank: 1 },
    options: [
      { kind: 'color-hsl', key: 'fill', label: 'Back color', show: ['add', 'edit', 'addQuick'] },
      { kind: 'number', key: 'suit', label: 'Suit', min: 1, max: 4, step: 1, show: ['add'] },
      { kind: 'number', key: 'rank', label: 'Rank', min: 1, max: 13, step: 1, show: ['add'] },
    ],
  },
  {
    name:    'poker_deck',
    toyType: 'poker_deck',
    file: 'poker_deck.svg',
    label: 'Poker Deck',
    iconUrl: 'toy/poker_deck.svg',
    layer:   'toys',
    defaults: { fill: '#fa2020', deck_name: '', show_count: true, show_deck_name: true, start_shuffled: true },
    options: [
      { kind: 'color-hsl', key: 'fill', label: 'Back color', show: ['add', 'edit', 'addQuick'] },
      { kind: 'string', key: 'deck_name', label: 'Deck name', show: ['add'] },
      { kind: 'bool', key: 'show_count', label: 'Show card count', show: ['add'] },
      { kind: 'bool', key: 'show_deck_name', label: 'Show deck name', show: ['add'] },
      { kind: 'bool', key: 'start_shuffled', label: 'Start shuffled', show: ['add'] },
    ],
  },
  {
    name:    'note_card',
    toyType: 'note_card',
    file: 'note_card.svg',
    label: 'Note Card',
    iconUrl: 'toy/note_card.svg',
    layer:   'toys',
    defaults: { fill: '#f4ffb3', front_text: '', back_text: '' },
    options: [
      { kind: 'color-hsl', key: 'fill', label: 'Card color', show: ['add', 'edit', 'addQuick'] },
      { kind: 'string', key: 'front_text', label: 'Front text', show: ['add'] },
      { kind: 'string', key: 'back_text', label: 'Back text', show: ['add'] },
    ],
  },
  {
    name:    'progress_bar',
    toyType: 'progress_bar',
    file: 'progress_bar.svg',
    label: 'Progress Bar',
    iconUrl: 'toy/progress_bar.svg',
    layer:   'toys',
    defaults: {
      fill: '#3b7dd8', empty_color: '#d9dee7', bg_color: '#f5f6f8', max: 10,
      style: 0, corners: 0, name: '', show_name: true, show_value: true,
    },
    options: [
      { kind: 'color-hsl', key: 'fill', label: 'Full color', show: ['add', 'addQuick'] },
      { kind: 'color-hsl', key: 'empty_color', label: 'Empty color', show: ['add'] },
      { kind: 'color-hsl', key: 'bg_color', label: 'Background color', show: ['add'] },
      { kind: 'number', key: 'max', label: 'Max value', min: 1, max: 100, step: 1, show: ['add'] },
      // Indices: blocks, chips, beads, dot rail, notched, rail, channel, capsule.
      { kind: 'number', key: 'style', label: 'Style', min: 0, max: 7, step: 1, show: ['add'] },
      // Indices: rounded, sharp.
      { kind: 'number', key: 'corners', label: 'Corners', min: 0, max: 1, step: 1, show: ['add'] },
      { kind: 'string', key: 'name', label: 'Name', show: ['add'] },
      { kind: 'bool', key: 'show_name', label: 'Show name', show: ['add'] },
      { kind: 'bool', key: 'show_value', label: 'Show value', show: ['add'] },
    ],
  },
];
export const TOY_TYPES = {
  dice_d6: TOOLS[0],
  polyhedron: TOOLS[1],
  meeple: TOOLS[2],
  chip: TOOLS[3],
  bag: TOOLS[4],
  supply: TOOLS[5],
  tray_sum: TOOLS[6],
  token_glass: TOOLS[7],
  single_poker_card: TOOLS[8],
  poker_deck: TOOLS[9],
  note_card: TOOLS[10],
  progress_bar: TOOLS[11],
  poker_card_pile: {
    name:    'poker_card_pile',
    toyType: 'poker_card_pile',
    file: 'poker_card_pile.svg',
    label: 'Card Pile',
    iconUrl: 'toy/poker_card_pile.svg',
    layer:   'toys',
    defaults: {},
    options: [],
  },
  created_deck: {
    name:    'created_deck',
    toyType: 'created_deck',
    file: 'created_deck.svg',
    label: 'Deck',
    iconUrl: 'toy/created_deck.svg',
    layer:   'toys',
    defaults: {},
    options: [],
  },
  stack: {
    name:    'stack',
    toyType: 'stack',
    file: 'stack.svg',
    label: 'Stack',
    iconUrl: 'toy/stack.svg',
    layer:   'toys',
    defaults: {},
    options: [],
  },
}

// ── ttState / ttStateSchema ───────────────────────────────────────────────────

/**
 * A toy's own namespace(s) may define `editableFields(elem)`, returning
 * extra { values, types } beyond the generic color/name fields below — see
 * note_card's text fields. First namespace that defines it
 * wins; { values: {}, types: {} } if none do.
 */
function toyEditableFields(svgEl, toyType) {
  const ns = getNamespacesForType(toyType)
    .map(name => globalThis[name])
    .find(ns => ns && typeof ns.editableFields === 'function')
  return ns ? ns.editableFields(svgEl) : { values: {}, types: {} }
}

/**
 * Return the ttStateSchema for a rendered toy element.
 * Color is read from the data-color attribute on the <g> wrapper.
 */
export function getTtStateSchema(svgEl) {
  const toyId = svgEl.getAttribute?.('data-id')
  if (!toyId) return null
  // Find elem's own '.tt_name' element — boundary-safe via id-prefix
  // matching, don't accidentally match a tt_contents-contained toy.
  const nameEl = svgEl.querySelector(`.${toyId}__tt_name`)
  function isColorable() {
    return svgEl.querySelector(`.${toyId}__tt_color_filter`) !== null
  }
  const { values: extraValues, types: extraTypes } =
    toyEditableFields(svgEl, svgEl.getAttribute('data-toy-type'))

  return {
    color: svgEl.getAttribute('data-color') ?? '#888',
    ...(nameEl ? { name: nameEl.textContent ?? '' } : {}),
    ...extraValues,
    types: {
      ...(isColorable(svgEl) ? { color: 'color-hsl' } : {}),   // hsl only — toy opacity is not user-editable
      ...(nameEl ? { name: { kind: 'string', show: ['edit'] } } : {}),
      ...extraTypes,
    },
  };
}

/**
 * Edit a toy's own color and/or name — a DOM operation, like every other
 * content-mutating toy operation now. Call from inside runInEnvelope;
 * this function doesn't open its own envelope.
 *   color — every one of the toy's own feColorMatrix nodes is updated and
 *           data-color on the toy's own wrapper is kept in sync.
 *   name  — the toy's own .tt_name text is overwritten (boundary-safe
 *           the same way — a container inside a container keeps its own name).
 */
export function editEl(toyEl, editData) {
  if (!toyEl) return
  const toyId = toyEl.getAttribute('data-id')
  if (!toyId) return
  const { color, name, ...rest } = editData

  if (color !== undefined) {
    const values = colorMatrixValues(color)
    toyEl.querySelectorAll(`.${toyId}__tt_color_filter`).forEach(filterEl => {
      filterEl.querySelectorAll(':scope > feColorMatrix').forEach(m => m.setAttribute('values', values))
    })
    toyEl.setAttribute('data-color', color)
  }
  if (name !== undefined) {
    const nameEl = toyEl.querySelector(`.${toyId}__tt_name`)
    if (nameEl) nameEl.textContent = String(name)
  }
  // Any remaining keys are a toy-defined editable field (see
  // toyEditableFields above) — hand them to whichever namespace declared
  // applyEdit, if any. name goes along too, after the write above, so a
  // toy can tidy it (trim, default, refit its label).
  const toyData = name !== undefined ? { name, ...rest } : rest
  if (Object.keys(toyData).length) {
    const toyType = toyEl.getAttribute('data-toy-type')
    const ns = getNamespacesForType(toyType)
      .map(nsName => globalThis[nsName])
      .find(ns => ns && typeof ns.applyEdit === 'function')
    ns?.applyEdit(toyEl, toyData)
  }
}

/**
 * Preview an edit on a detached ghost clone (see overlay.js's ghost
 * system, used via App.previewEdit) — mutates ghostEl's own attributes
 * directly, never the live layer. Unlike layer_drawing.js's shapes, toy
 * editData keys map straight onto DOM attributes with no aliasing, so this is a
 * plain attribute-per-key loop.
 */
export function previewEdit(ghostEl, editData) {
  for (const [key, value] of Object.entries(editData)) {
    ghostEl.setAttribute(key, value)
  }
  // A toy-defined applyEdit (see toyEditableFields) also gets a shot at the
  // ghost — its own clone of the real toy, attribute-per-key isn't enough
  // to preview e.g. note_card's text, which repaints several descendant
  // nodes together.
  const toyType = ghostEl.getAttribute?.('data-toy-type')
  const ns = getNamespacesForType(toyType)
    .map(nsName => globalThis[nsName])
    .find(ns => ns && typeof ns.applyEdit === 'function')
  ns?.applyEdit(ghostEl, editData)
}

// ── Toy behaviour contract ──────────────────────────────────────────────────
//
// A toy's <script> tags (hoisted out to the document's own `scripts`
// fragment, or fetched fresh off disk — see "Script hoisting" above; never
// part of the toy's own subtree) define behaviour: menu actions and
// lifecycle hooks, as a named object on globalThis. This section is that
// contract's three parts: activation (run the scripts), menu (surface +
// invoke actions), and lifecycle (run initialize() once per placed
// instance).
//
// Example, what a toy's own <script> looks like:
//
//   var d6 = {
//     menu: {
//       'Roll': {
//         eventName: 'die_roll',
//         applicable: (dieNode) => true,
//         handler: function (evt) { return dice.roll_handler(this, 6) },
//       },
//     },
//     initialize: function (elem, prototype) { ... },
//   }

// ── activation ───────────────────────────────────────────────────────────

// Module-level and page-lifetime: namespaces are a window-global side
// effect, so activating a toy type twice in one session is meaningless
// work, not a correctness issue to guard per Y.Doc.
const _activatedTypes     = new Set()   // toyType -> settled (activation finished)
const _activationPromises = new Map()   // toyType -> in-flight/settled activation Promise
const _seenScriptUrls     = new Set()   // resolved script URL -> already fetched+evaluated
const _namespacesByType   = new Map()   // toyType -> string[] (data-namespace values, in script order)

/** Test-only: reset all module-level activation state. */
export function _resetToyScriptState() {
  _activatedTypes.clear()
  _activationPromises.clear()
  _seenScriptUrls.clear()
  _namespacesByType.clear()
}

/** Namespaces registered by a toy type's scripts, or [] if not yet activated. */
export function getNamespacesForType(toyType) {
  return _namespacesByType.get(toyType) ?? []
}

// Bridged onto globalThis because toy behaviour scripts
// run via indirect eval into global scope (see evalGlobal below) and can't
// import this module's bindings.
// Generic containers use this to resolve a contained
// toy's own value: look up its declared namespaces by data-toy-type, then
// ask each for getValue().
// TODO: consider globalThis.getNamespacesForEl which takes a dom element
globalThis.getNamespacesForType = getNamespacesForType

/** Whether a toy type's scripts have already been evaluated this session. */
export function isToyTypeActivated(toyType) {
  return _activatedTypes.has(toyType)
}

function inlineScriptText(yScript) {
  return yScript.toArray()
    .filter(c => c instanceof Y.XmlText)
    .map(c => c.toString())
    .join('')
}

function recordNamespace(toyType, namespace) {
  if (!namespace) return
  const list = _namespacesByType.get(toyType) ?? []
  if (!list.includes(namespace)) list.push(namespace)
  _namespacesByType.set(toyType, list)
}

// Indirect eval, so top-level `var` lands on globalThis like a real
// <script> tag would — a direct eval() call runs in this module's scope.
function evalGlobal(code) {
  ;(0, eval)(code)
}

async function activateScript({ namespace, src, code }, toyType) {
  recordNamespace(toyType, namespace)

  if (src) {
    const url = `toy/${src}`
    if (_seenScriptUrls.has(url)) return
    _seenScriptUrls.add(url)
    const res = await fetch(url)
    if (!res.ok) throw new Error(`failed to load toy script ${url}: ${res.status}`)
    evalGlobal(await res.text())
  } else if (code.trim()) {
    evalGlobal(code)
  }
}

/**
 * The scripts a toyType needs to activate, as plain data: { namespace,
 * src, code }[]. Prefers the current template on disk — a
 * TOY_TYPES-registered toyType re-fetches (or reads from _svgTextCache,
 * warmed once per session) and re-parses it fresh every session, which is
 * also exactly what gives an inline script its freshness: there's no
 * separate "check for updates" step, re-parsing the current file every
 * session already picks up whatever's currently on disk. Falls back to
 * the document's own `scripts` fragment only for a toyType with no local
 * file to fetch at all (a foreign/unregistered toyType — a different
 * deployment's custom toy, or one since removed/renamed here).
 */
async function scriptsForType(ydoc, toyType) {
  if (TOY_TYPES[toyType]) {
    const svgText = await fetchToySvgText(toyType)
    const root = new DOMParser().parseFromString(svgText, 'image/svg+xml').documentElement
    return extractScripts(root)
  }
  return getScriptsFragment(ydoc).toArray()
    .filter(el => el.getAttribute('data-toy-type') === toyType)
    .map(el => ({
      namespace: el.getAttribute('data-namespace'),
      src:       null,
      code:      inlineScriptText(el),
    }))
}

export function init(ydoc) {
  for (const toyType of Object.keys(TOY_TYPES)) {
    activateToyScripts(ydoc, toyType).catch(err => {
      console.error(`[toys] warm activation failed for toy type "${toyType}"`, err)
    })
  }
}

/**
 * Activate every script a toy type needs, once per toy type per session.
 * Safe to call for every rendered instance and concurrently — every
 * caller for the same toyType shares one Promise, so a caller that needs
 * real completion (not just "started") can await this return value
 * rather than trusting isToyTypeActivated(), which only reflects a
 * settled Promise.
 */
export function activateToyScripts(ydoc, toyType) {
  if (!toyType) return Promise.resolve()
  const existing = _activationPromises.get(toyType)
  if (existing) return existing

  const promise = (async () => {
    const scripts = await scriptsForType(ydoc, toyType)
    for (const script of scripts) {
      await activateScript(script, toyType)
    }
    _activatedTypes.add(toyType)
  })()
  _activationPromises.set(toyType, promise)
  return promise
}

// ── menu ─────────────────────────────────────────────────────────────────

function namespacesFor(toyType) {
  return getNamespacesForType(toyType)
    .map(name => ({ name, ns: globalThis[name] }))
    .filter(({ ns }) => ns && typeof ns === 'object' && ns.menu)
}

/**
 * A toy's currently-applicable menu actions, as plain data:
 *   { namespace, key, eventName, label }[]
 * applicable(svgEl) is evaluated now — entries that fail it are omitted
 * entirely. label resolves uiLabel (string or function(svgEl)), falling
 * back to the menu key. With forPill, entries declaring `pill: false` are
 * omitted: they live on the radial menu only.
 */
export function getMenuActions(svgEl, { forPill } = {}) {
  const toyType = svgEl?.getAttribute?.('data-toy-type')
  if (!toyType) return []
  const actions = []
  for (const { name, ns } of namespacesFor(toyType)) {
    for (const [key, entry] of Object.entries(ns.menu)) {
      if (forPill && entry.pill === false) continue
      if (typeof entry.applicable === 'function' && !entry.applicable(svgEl)) continue
      const label = typeof entry.uiLabel === 'function' ? entry.uiLabel(svgEl)
                  : (entry.uiLabel ?? key)
      actions.push({ namespace: name, key, eventName: entry.eventName, label })
    }
  }
  return actions
}

/**
 * Every menu entry, applicable or not, in declaration order, for laying
 * out the bowstring's radial menu:
 *   { namespace, key, label, enabled, radial }[]
 * Unlike getMenuActions, nothing is filtered out: a non-applicable action
 * still holds its spoke, greyed.
 */
export function getRadialItems(svgEl) {
  const toyType = svgEl?.getAttribute?.('data-toy-type')
  if (!toyType) return []
  const items = []
  for (const { name, ns } of namespacesFor(toyType)) {
    for (const [key, entry] of Object.entries(ns.menu)) {
      const enabled = typeof entry.applicable !== 'function' || !!entry.applicable(svgEl)
      const label = typeof entry.uiLabel === 'function' ? entry.uiLabel(svgEl)
                  : (entry.uiLabel ?? key)
      items.push({ namespace: name, key, label, enabled, radial: resolveRadial(entry, svgEl) })
    }
  }
  return items
}

/**
 * The first applicable menu action declaring 'dblclick' in otherEvents, as
 * { namespace, key, label }, or null; label resolves uiLabel like
 * getMenuActions does.
 */
export function getDoubleClickAction(svgEl) {
  const toyType = svgEl?.getAttribute?.('data-toy-type')
  if (!toyType) return null
  for (const { name, ns } of namespacesFor(toyType)) {
    for (const [key, entry] of Object.entries(ns.menu)) {
      if (!entry.otherEvents?.includes('dblclick')) continue
      if (typeof entry.applicable === 'function' && !entry.applicable(svgEl)) continue
      const label = typeof entry.uiLabel === 'function' ? entry.uiLabel(svgEl)
                  : (entry.uiLabel ?? key)
      return { namespace: name, key, label }
    }
  }
  return null
}

function resolveRadial(entry, svgEl) {
  return typeof entry.radial === 'function' ? entry.radial(svgEl) : entry.radial
}

// ── animations ───────────────────────────────────────────────────────────

export const ANIMATION_PHASES = ['init', 'hold', 'down']
const _checkedAnimations = new WeakSet()

/**
 * The delight animations svgEl's toy type declares for menu action key, as
 * { init, hold, down }, each { fn, ctx, ns } or absent. Each phase resolves
 * on its own: a 'menu:<key>' context in any namespace beats '*' in any;
 * between namespaces, ownerNs (the action's own) comes first, then script
 * order. See TOY_ANIMATIONS.md.
 */
export function getAnimations(svgEl, key, ownerNs) {
  const toyType = svgEl?.getAttribute?.('data-toy-type')
  if (!toyType) return {}
  const names = getNamespacesForType(toyType)
  const order = names.includes(ownerNs) ? [ownerNs, ...names.filter(n => n !== ownerNs)] : names
  for (const name of order) checkAnimations(toyType, name, globalThis[name]?.animations)
  const out = {}
  for (const phase of ANIMATION_PHASES) {
    for (const ctx of [`menu:${key}`, '*']) {
      const ns = order.find(n => typeof globalThis[n]?.animations?.[ctx]?.[phase] === 'function')
      if (ns) { out[phase] = { fn: globalThis[ns].animations[ctx][phase], ctx, ns }; break }
    }
  }
  return out
}

// Warns once per animations object about contexts and phases nothing reads.
function checkAnimations(toyType, ns, animations) {
  if (!animations || typeof animations !== 'object' || _checkedAnimations.has(animations)) return
  _checkedAnimations.add(animations)
  for (const [ctx, phases] of Object.entries(animations)) {
    if (ctx !== '*' && !ctx.startsWith('menu:')) console.warn(`[toys] ${toyType} ${ns}.animations: unknown context '${ctx}'`)
    for (const phase of Object.keys(phases ?? {})) {
      if (!ANIMATION_PHASES.includes(phase)) console.warn(`[toys] ${toyType} ${ns}.animations['${ctx}']: unknown phase '${phase}'`)
    }
  }
}

// ── gesture-triggered cascade ─────────────────────────────────────────────
//
// TOYS_LAYER's afterCapture hook runs these for every gesture.
//
// These walk the live DOM directly and never re-render, because a gesture's
// handler and everything it cascades into mutate the same live DOM in place,
// and the whole lot commits as one op at the end.

/**
 * The IMMEDIATE (innermost) tt_contents-owning toy id for a DOM node —
 * or the node itself, if it IS a .tt_contents — or null.
 *
 * Deliberately
 * stops at the first match rather than walking the whole ancestor chain.
 * so that first match can react to any changes and then further ancestors
 * will get a chance to react to THOSE changes.
 */
function immediateContainingId(node) {
  let el = node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement
  while (el) {
    if (el.classList?.contains('tt_contents')) {
      // tt_contents -> container's own <svg> -> container's <g data-id>
      const containerG = el.parentElement?.parentElement
      return containerG?.getAttribute?.('data-id') ?? null
    }
    el = el.parentElement
  }
  return null
}

/**
 * Every container immediately affected by a MutationRecord[], in
 * first-seen order, deduplicated.
 */
function affectedContainerIdsFromRecords(records) {
  const ids = []
  const seenThisRound = new Set()
  for (const record of records) {
    const id = immediateContainingId(record.target)
    if (id && !seenThisRound.has(id)) { seenThisRound.add(id); ids.push(id) }
  }
  return ids
}

/**
 * Run containerEl's own contents_change_handler(s), if its toy type has
 * any registered — a plain, direct, synchronous call, not tied to any
 * mutation-record scanning. Used both by the generic end-of-gesture
 * cascade below and directly by reparentEl, so a reparent's own
 * container reaction doesn't have to wait for that scan to discover it.
 */
function runContentsChangeHandlersFor(containerEl) {
  if (!containerEl) return
  const handlers = getNamespacesForType(containerEl.getAttribute('data-toy-type'))
    .map(name => globalThis[name])
    .filter(ns => ns && typeof ns.contents_change_handler === 'function')
  handlers.forEach(ns => ns.contents_change_handler(containerEl))
}

/**
 * Run the contents_change_handler cascade against the live DOM,
 * appending every record it produces into allRecords.
 *
 * (allRecords is mutated in place —
 * the caller feeds this to ONE final commitGesture call, so the gesture
 * and its whole cascade land as a single op, a single undo step).
 *
 * Each round resolves only the IMMEDIATE containing container for whatever
 * changed in the round before it
 *
 * If a cycle is detected, we log loudly (console.error) and skip
 */
function runContentsChangeCascadeInto(allRecords, layerEl) {
  const seen = new Set()
  let toCheck = allRecords
  while (toCheck.length) {
    const candidateIds = affectedContainerIdsFromRecords(toCheck)
    const freshIds  = candidateIds.filter(id => !seen.has(id))
    const repeatIds = candidateIds.filter(id => seen.has(id))
    if (repeatIds.length) {
      console.error(`[toys] contents_change_handler would need to re-run this gesture for: ${repeatIds.join(', ')} — skipped (runs at most once per gesture)`)
    }
    if (!freshIds.length) break

    const stepRecords = []
    for (const containerId of freshIds) {
      seen.add(containerId)
      const containerEl = layerEl.querySelector(`[data-id="${containerId}"]`)
      if (!containerEl) continue // e.g. the container itself was deleted mid-cascade
      const records = runInEnvelope(containerEl, () => {
        runContentsChangeHandlersFor(containerEl)
      })
      stepRecords.push(...records)
    }
    allRecords.push(...stepRecords)
    toCheck = stepRecords
  }
}

/**
 * Run the relevant handler for each event in this gesture's
 * position events, invoked when a toy is placed onto (or
 * moves off of) another toy's position.
 */
function runPositionsChangeCascadeInto(allRecords, layerEl, events) {
  if (!events || !events.length) return
  const seen = new Set()
  const stepRecords = []
  for (const { fnName, elemId, positionId, ownerId, movingId } of events) {
    if (!fnName) continue

    // De-duplicate - run a handler AT MOST ONCE
    // A single element can legitimately receive more than one distinct
    // position event in one gesture (e.g. an occupant departing one
    // position and arriving at another).
    const dedupeKey = `${elemId}|${fnName}|${positionId}|${movingId}`
    if (seen.has(dedupeKey)) continue
    seen.add(dedupeKey)

    const elem = layerEl.querySelector(`[data-id="${elemId}"]`)
    if (!elem) continue // e.g. deleted mid-gesture
    const handlers = getNamespacesForType(elem.getAttribute('data-toy-type'))
      .map(name => globalThis[name])
      .filter(ns => ns && typeof ns[fnName] === 'function')
    if (!handlers.length) continue
    const records = runInEnvelope(elem, () => {
      handlers.forEach(ns => ns[fnName](elem, positionId, ownerId, movingId))
    })
    stepRecords.push(...records)
  }
  if (!stepRecords.length) return
  allRecords.push(...stepRecords)
  // Let any DOM changes the position handlers made cascade into containers
  // the same way any other gesture mutation would.
  runContentsChangeCascadeInto(allRecords, layerEl)
}

/**
 * Run on_resized(elem, { width, height }) for each toy this gesture resized,
 * each in its own envelope, so whatever the toy redraws for its new size
 * lands in the resize's own op.
 */
function runResizedCascadeInto(allRecords, layerEl, resizedIds) {
  if (!resizedIds || !resizedIds.length) return
  const stepRecords = []
  for (const id of new Set(resizedIds)) {
    const elem = layerEl.querySelector(`[data-id="${id}"]`)
    if (!elem) continue
    const handlers = getNamespacesForType(elem.getAttribute('data-toy-type'))
      .map(name => globalThis[name])
      .filter(ns => ns && typeof ns.on_resized === 'function')
    if (!handlers.length) continue
    const svg = elem.querySelector(':scope > svg')
    const size = {
      width:  parseFloat(svg?.getAttribute('width'))  || 0,
      height: parseFloat(svg?.getAttribute('height')) || 0,
    }
    const records = runInEnvelope(elem, () => {
      handlers.forEach(ns => ns.on_resized(elem, size))
    })
    stepRecords.push(...records)
  }
  if (!stepRecords.length) return
  allRecords.push(...stepRecords)
  runContentsChangeCascadeInto(allRecords, layerEl)
}

export const TOYS_LAYER = defineOpLayer({
  name:     'toys',
  selector: '#toys-layer',
  hooks: {
    // The contents_change / positions_change / on_resized cascades run inside the
    // gesture's own op.
    afterCapture: (records, layerEl, opts) => {
      const all = [...records]
      runContentsChangeCascadeInto(all, layerEl)
      runPositionsChangeCascadeInto(all, layerEl, opts.positionEvents)
      runResizedCascadeInto(all, layerEl, opts.resizedIds)
      return all.slice(records.length)
    },
    afterProject: (ydoc, layerEl) => activateLayerToyScripts(ydoc, layerEl),
  },
})

export const runGesture = (ydoc, layerEl, fn, opts) =>
  OpLayer.runGesture(ydoc, TOYS_LAYER, layerEl, fn, opts)
export const ensureEnvelope = (ydoc, layerEl, fn, opts) =>
  OpLayer.ensureEnvelope(ydoc, TOYS_LAYER, layerEl, fn, opts)
export const projectLayer = (ydoc, layerEl, opts) =>
  OpLayer.projectLayer(ydoc, TOYS_LAYER, layerEl, opts)
export const undoToyGesture = (ydoc, layerEl, tableId, authorId) =>
  OpLayer.undoGesture(ydoc, TOYS_LAYER, layerEl, tableId, authorId)
export const redoToyGesture = (ydoc, layerEl, tableId, authorId) =>
  OpLayer.redoGesture(ydoc, TOYS_LAYER, layerEl, tableId, authorId)
export const canUndoToyGesture = (ydoc, tableId, authorId) =>
  OpLayer.canUndo(ydoc, TOYS_LAYER, tableId, authorId)
export const canRedoToyGesture = (ydoc, tableId, authorId) =>
  OpLayer.canRedo(ydoc, TOYS_LAYER, tableId, authorId)

/**
 * Invoke a toy's menu action by (namespace, key) — the identifiers
 * getMenuActions() handed back. Re-validates applicable() first (UI state
 * may be stale — another peer's move could land between render and click).
 * Runs the handler inside an envelope, on the current tick, with any
 * container reaction the handler triggers folded into the same op as the
 * handler's own mutations — one op, one undo step, no window where the
 * action landed but its reaction hadn't yet.
 *
 * The handler is called as handler(evt, params). params starts from the
 * entry's radial defaults, overlaid with whatever the
 * caller picked, so it is always an object.
 */
export function invokeMenuAction(ydoc, layerEl, svgEl, namespace, key, evt, authorId, tableId, params) {
  return invokeMenuActionOn(ydoc, layerEl, [svgEl], namespace, key, evt, authorId, tableId, params)
}

/**
 * invokeMenuAction across several toys: every handler runs inside the same
 * envelope, so the group commits as one operation. Every toy is validated
 * before any handler runs.
 */
export function invokeMenuActionOn(ydoc, layerEl, svgEls, namespace, key, evt, authorId, tableId, params) {
  const entry = globalThis[namespace]?.menu?.[key]
  if (!entry || typeof entry.handler !== 'function') {
    throw new Error(`[toys] no such menu action: ${namespace}.${key}`)
  }
  if (typeof entry.applicable === 'function' && !svgEls.every(svgEl => entry.applicable(svgEl))) {
    throw new Error(`[toys] menu action not applicable: ${namespace}.${key}`)
  }
  const argsFor = (svgEl) => ({ ...defaultParams(resolveRadial(entry, svgEl)), ...params })
  return runGesture(ydoc, layerEl, () => svgEls.forEach(svgEl => entry.handler.call(svgEl, evt, argsFor(svgEl))),
    { gesture: `menu:${namespace}.${key}`, authorId, tableId })
}

// ── lifecycle ────────────────────────────────────────────────────────────

/**
 * Run every activated namespace's initialize(elem), if present, for a
 * freshly placed/cloned toy instance
 */
export function runInitializers(svgEl, toyType, initArgs) {
  const initializers = getNamespacesForType(toyType)
    .map(name => globalThis[name])
    .filter(ns => ns && typeof ns.initialize === 'function')
  initializers.forEach(ns => ns.initialize(svgEl, initArgs))
}

export function initializeToy(ydoc, layerEl, svgEl, toyType, authorId, tableId, initArgs) {
  if (!getNamespacesForType(toyType).some(name => typeof globalThis[name]?.initialize === 'function')) return
  runGesture(ydoc, layerEl, () => {
    runInitializers(svgEl, toyType, initArgs)
  }, { gesture: 'initialize', authorId, tableId })
}

/**
 * Scans a rendered layer for every distinct data-toy-type present and
 * activates each once per session. A toy synced in rather than placed
 * locally would render its markup and attributes fine — the color widget
 * doesn't need a namespace — but its menu would stay permanently empty,
 * since getMenuActions reads globalThis[namespace].menu and nothing had
 * ever populated it.
 */
export function activateLayerToyScripts(ydoc, layerEl) {
  if (!layerEl) return
  const seen = new Set()
  for (const el of layerEl.querySelectorAll('[data-toy-type]')) {
    const toyType = el.getAttribute('data-toy-type')
    if (!toyType || seen.has(toyType) || isToyTypeActivated(toyType)) continue
    seen.add(toyType)
    activateToyScripts(ydoc, toyType).catch(err => {
      console.error(`[toys] script activation failed for toy type "${toyType}"`, err)
    })
  }
}

/**
 * Place a toy via the DOM, as a gesture.
 *
 * The template fetch is async and happens first, outside the envelope —
 * the gesture itself has to stay synchronous, and the fetch is not part
 * of what the gesture did.
 *
 * opts.containerId, if given, puts the new toy straight into that
 * container (moveIntoContainer) in the same gesture; the rest of opts goes
 * to runGesture.
 */
export async function placeToy(ydoc, layerEl, attrs, opts = {}) {
  const { containerId, ...gestureOpts } = opts
  const svgText = await fetchToySvgText(attrs.toyType)
  let toyEl = null
  runGesture(ydoc, layerEl, () => {
    toyEl = addToyEl(ydoc, layerEl, attrs, svgText)
    // The container may have gone while the template loaded
    if (containerId && layerEl.querySelector(`:scope > [data-id="${containerId}"]`)) {
      moveIntoContainer(layerEl, attrs.id, containerId, attrs.x, attrs.y)
      toyEl = layerEl.querySelector(`[data-id="${attrs.id}"]`)
    }
  }, { gesture: 'place', ...gestureOpts })
  activateToyScripts(ydoc, attrs.toyType)
  return toyEl
}

/**
 * Place a toy and run its initialize as part of the gesture already open,
 * so a menu action that spawns a toy is one operation. Nothing here may
 * await: the envelope closes at the first await. So it needs the template
 * and scripts already loaded, and returns null when they are not, leaving
 * the caller to fall back to placeToy.
 */
export function placeToyInGesture(ydoc, layerEl, attrs, initArgs) {
  if (!isInsideEnvelope()) throw new Error('[toys] placeToyInGesture needs an open gesture')
  const svgText = _svgTextCache.get(attrs.toyType)
  if (!svgText || !isToyTypeActivated(attrs.toyType)) return null
  const toyEl = addToyEl(ydoc, layerEl, attrs, svgText)
  runInitializers(toyEl, attrs.toyType, initArgs)
  return toyEl
}

/**
 * Write a ttState snapshot onto an existing toy: its color, and its centre
 * (cx, cy). A toy is only ever created from its template (placeToy), so a
 * state for a toy that isn't on the layer is an error.
 */
export function applyTtState(layerEl, state) {
  const el = state?.id && findEl(layerEl, state.id)
  if (!el) {
    console.error('toy state id not found')
    return
  }
  if (state.color !== undefined) editEl(el, { color: state.color })
  if (state.cx !== undefined) applyMove(el, state.cx, state.cy)
}

/**
 * makeLayerAPI — the toys layer's LayerAPI: OpLayer.makeOpLayerAPI over this
 * module's primitives, plus rotation and the toy-specific move, add and
 * import.
 *
 * Bringing a toy to the front also raises whatever is stacked on its own
 * tt_positions. Only a single move carries occupant stacks along and runs
 * the positions_change_handler cascade.
 */
export function makeLayerAPI(ydoc, getLayerEl, user, tableId, isCreator = false) {
  return OpLayer.makeOpLayerAPI(TOYS_LAYER, ydoc, getLayerEl, user, tableId, isCreator, {
    find:     findEl,
    delete:   deleteEl,
    move:     (_layerEl, el, x, y) => applyMove(el, x, y),
    toFront:  promoteZOrder,
    resize:   applyResize,
    rotate:   applyRotate,
    edit:     editEl,
    applyTtState,
    list:     layerData,
    importEl: (layerEl, el) => layerEl.appendChild(el),
  }, ({ gesture, layerEl, base }) => ({
    getGeom,
    getAnchor,
    getTtState,
    getTtStateSchema,
    selectModes,
    nextSelectMode,
    doubleClickAction: getDoubleClickAction,
    computeResize,
    getRotation,
    resolveRotation,
    rotationCenter:  (svgEl, geom = getGeom(svgEl)) => rotationCenter(geom),
    computeRotate: Geometry.computeRotate,
    previewEdit,
    /** A tool's toy as it would be placed; see buildToyPreview. */
    preview: (def, svgText, initArgs, at) => buildToyPreview(def.toyType, svgText, initArgs, at),
    /** Place a toy from its template. Resolves to the placed element. */
    add: (attrs, containerId = null) => placeToy(ydoc, layerEl(), attrs, { authorId: user.id, tableId, containerId }),
    applyMoveCommit: (el, x, y) => {
      const root = layerEl()
      const oldAnchor = getAnchor(el)
      const moved = oldAnchor.x !== x || oldAnchor.y !== y
      const positionEvents = moved
        ? [...departingPositionEvents(root, el), ...arrivingPositionEvents(root, el, x, y)]
        : []
      return gesture('move', () => {
        promoteZOrder(root, el)          // el + its whole stack, to the front
        moveToyAndStack(root, el, x, y)  // el + its whole stack, to the new spot
      }, { positionEvents }).op          // runGesture's own cascade
    },
    applyResize: (el, x, y, w, h) =>
      gesture('resize', () => applyResize(el, x, y, w, h),
              { resizedIds: [el?.getAttribute('data-id')].filter(Boolean) }).op,
    importMany: (els) => {
      const op = base.importMany(els)
      activateLayerToyScripts(ydoc, layerEl())
      return op
    },
  }))
}
