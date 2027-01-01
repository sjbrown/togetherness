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


}
