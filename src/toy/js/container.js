/**
 * container.js — shared helper namespace for container toy types
 *
 */
var container = {

  /**
   * Call visitFn(childToyEl) for every toy currently placed in elem's
   * tt_contents — the direct `.toy` children (each <g class="toy">)
   */
  visit_contents: function(elem, visitFn) {
    const group = elem.querySelector('.tt_contents')
    if (!group) {
      throw new Error('[container] visit_contents: no .tt_contents')
    }
    group.querySelectorAll(':scope > .toy').forEach(visitFn)
  },

  count: function(elem) {
    const group = elem.querySelector('.tt_contents')
    return group ? group.querySelectorAll(':scope > .toy').length : 0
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
   * would happily fall through to a sub-container's result -- bad.
   *
   * Note 2: A CSS-only equivalent (`:not(:scope .toy .tspan_result)`)
   * was tried, but turned out unreliable - maybe a browser bug? TODO: Revisit
   * in the future.
   */
  _findOwn: function(elem, selector) {
    for (const child of elem.children) {
      if (child.matches(selector)) return child
      if (child.classList.contains('toy')) continue // a nested toy's own subtree — not elem's
      const found = container._findOwn(child, selector)
      if (found) return found
    }
    return null
  },

  getValue: function(elem) {
    const ownSvg = elem.tagName?.toLowerCase() === 'svg' ? elem : elem.querySelector('svg')
    // Find the topmost .tspan_result that's not buried under a sub-svg
    let tspan = null;
    elem.querySelectorAll('.tspan_result').forEach((t) => {
      if (t.closest('svg') !== ownSvg) {
        // it's buried multiple levels deep in sub-SVGs, so skip it
        return
      }
      tspan = t;
    })
    // only return null if toy shares this namespace but shows no result.
    return tspan ? tspan.textContent.trim() : null
  },

}
