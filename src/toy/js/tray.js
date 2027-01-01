/**
 * tray.js — shared helper namespace for tray toy types (archive2025 port).
 *
 */
var tray = {

  /**
   * Call visitFn(childToyEl) for every toy currently placed in elem's
   * tt_contents — the direct `.toy` children (each a <g class="toy">
   * wrapper, matching the shape of a top-level placed toy).
   */
  visit_contents: function(elem, visitFn) {
    const group = elem.querySelector('.tt_contents')
    if (!group) return
    group.querySelectorAll(':scope > .toy').forEach(visitFn)
  },

  /**
   * A contained toy's numeric contribution to a sum/tally: the platform's
   * reading of its value (see TOYS.md, "How a toy's value is determined").
   * Unrecognized/non-numeric content contributes 0, never NaN.
   */
  get_numeric_value: function(elem) {
    return globalThis.getToyValue(elem) ?? 0
  },

  getUnderstoodNumber: function(val) {
    const num = parseFloat(val)
    if (!isNaN(num)) {
      return num
    }
    //FATE / FUDGE dice have "-" and "+" which mean -1 and +1
    if (val === '+') return 1
    if (val === '-') return -1
    return null
  },

  /**
   * Find the nearest descendant of elem matching `selector`, without
   * crossing into a nested toy's own subtree
   *
   * Note: a plain `elem.querySelector('.result_container * .tspan_result')`
   * would happily fall through to a sub-tray's result -- bad.
   *
   * Note 2: A CSS-only equivalent (`:not(:scope .toy .tspan_result)`)
   * was tried, but turned out unreliable - maybe a browser bug? TODO: Revisit
   * in the future.
   */
  _findOwn: function(elem, selector) {
    for (const child of elem.children) {
      if (child.matches(selector)) return child
      if (child.classList.contains('toy')) continue // a nested toy's own subtree — not elem's
      const found = tray._findOwn(child, selector)
      if (found) return found
    }
    return null
  },

  // null for a toy that shares this namespace but shows no result, such as a
  // bag.
  getValue: function(elem) {
    const container = tray._findOwn(elem, '.result_container')
    const tspan = container && container.querySelector('.tspan_result')
    return tspan ? tspan.textContent.trim() : null
  },

  /**
   * Roll every contained toy that has 'die_roll'
   *
   * Called directly so it's *inside* the tray's own menu-action envelope
   * so each die's own DOM mutation is captured by that same envelope
   */
  roll_all: function(elem) {
    tray.visit_contents(elem, (child) => {
      const toyType = child.getAttribute && child.getAttribute('data-toy-type')
      if (!toyType || typeof globalThis.getNamespacesForType !== 'function') return
      globalThis.getNamespacesForType(toyType).forEach((name) => {
        const ns = globalThis[name]
        if (!ns || !ns.menu) return
        for (const entry of Object.values(ns.menu)) {
          if (entry.eventName !== 'die_roll' || typeof entry.handler !== 'function') continue
          if (typeof entry.applicable === 'function' && !entry.applicable(child)) continue
          entry.handler.call(child)
        }
      })
    })
  },

  /**
   * Nudge every contained toy that reaches past the edge back inside: of
   * elem's own .contents_bounds <rect> if it has one, else of its viewBox.
   * A toy too big to fit is centred. A rotated toy counts as the upright
   * box around it.
   */
  keep_inside: function(elem) {
    const svg = elem.querySelector(':scope > svg')
    const bounds = tray._contentsBounds(elem)
    if (!svg || !bounds) return
    const inside = (v, size, lo, span) =>
      size > span ? lo + (span - size) / 2 : Math.min(Math.max(v, lo), lo + span - size)

    tray.visit_contents(elem, (child) => {
      const childSvg = child.querySelector(':scope > svg')
      if (!childSvg) return
      const [x, y, w, h] = ['x', 'y', 'width', 'height'].map(a => parseFloat(childSvg.getAttribute(a)) || 0)
      const turn = (parseFloat(child.getAttribute('data-rotate')) || 0) * Math.PI / 180
      const cos = Math.abs(Math.cos(turn)), sin = Math.abs(Math.sin(turn))
      const boxW = w * cos + h * sin, boxH = w * sin + h * cos
      const padX = (boxW - w) / 2, padY = (boxH - h) / 2

      const move = (attr, from, to) => {
        if (Math.abs(to - from) > 0.01) childSvg.setAttribute(attr, String(Math.round(to * 100) / 100))
      }
      move('x', x, inside(x - padX, boxW, bounds.x, bounds.width) + padX)
      move('y', y, inside(y - padY, boxH, bounds.y, bounds.height) + padY)
    })
  },

  // { x, y, width, height } in the units of elem's viewBox. The rect may be
  // sized in percentages, so that it follows a resize.
  _contentsBounds: function(elem) {
    const svg = elem.querySelector(':scope > svg')
    const [x, y, width, height] = (svg?.getAttribute('viewBox') ?? '').trim().split(/[\s,]+/).map(Number)
    if (!(width > 0) || !(height > 0)) return null
    const rect = tray._findOwn(elem, '.contents_bounds')
    if (!rect) return { x, y, width, height }
    const read = (attr, full) => {
      const v = rect.getAttribute(attr) ?? ''
      return (parseFloat(v) || 0) * (v.trim().endsWith('%') ? full / 100 : 1)
    }
    return { x: read('x', width), y: read('y', height), width: read('width', width), height: read('height', height) }
  },


}
