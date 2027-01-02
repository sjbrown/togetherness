/**
 * tests/helpers/toys.js
 *
 * toyState: a rendered toy's id, type, color and centre, read off its DOM.
 *
 * addToy: place a toy straight onto a layer's DOM, outside any gesture, so
 * nothing is committed to the op log. For seeding a scratch layer (or a
 * table before its checkpoint) in tests; a live table places toys with
 * layer_toys.js's placeToy. Fetches the toy's SVG template on first use and
 * caches it. attrs: { id, toyType, x, y, color } (x, y is the centre point).
 */

import { fetchToySvgText, addToyEl } from '../../src/layer_toys.js'

export async function addToy(ydoc, layerEl, attrs) {
  return addToyEl(ydoc, layerEl, attrs, await fetchToySvgText(attrs.toyType))
}

export function toyState(toyEl) {
  const svgEl = toyEl.querySelector(':scope > svg')
  const num = (name) => Number(svgEl.getAttribute(name))
  return {
    id:      toyEl.getAttribute('data-id'),
    toyType: toyEl.getAttribute('data-toy-type'),
    color:   toyEl.getAttribute('data-color'),
    cx:      num('x') + num('width') / 2,
    cy:      num('y') + num('height') / 2,
  }
}
