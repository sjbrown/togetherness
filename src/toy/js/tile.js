/**
 * tile.js
 *
 * See hex_tile.svg and square_tile.svg.  A tile looks like this:
 
<svg>
  ...
  <g class="tt_rotor">
    <g class="card_back">
      <... class="face" ...>
      ...
    </g>
    <g class="card_front">
      <... class="face">
      ...
    </g>
    <g class="tt_positions">
      <g class="layout layout_0" display="none"></g>
      <g class="layout layout_1">
        <circle ...>
      </g>
      ...
    </g>
  </g>
</svg>

 *
 * initialize keeps the layout asked for, unwrapping the circles from
 * the inner <g>.
 *
 */
var tile = {
  _own: function(elem, selector) {
    return elem.querySelector(`:scope > svg > .tt_rotor ${selector}`)
  },

  _layouts: function(elem) {
    return [...elem.querySelectorAll(
      ':scope > svg > .tt_rotor > .tt_positions > .layout'
    )]
  },

  // A count the tile has a layout for; anything else is the fallback.
  _count: function(positions, layouts) {
    const fallback = 1
    const n = positions === '' || positions == null ? NaN : Number(positions)
    const offered = (
      Number.isInteger(n)
      &&
      layouts.some(g => g.classList.contains('layout_' + n))
    )
    return offered ? n : fallback
  },

  colors_of: function(elem) {
    return {
      front: tile._own(elem, '.card_front > .face')?.getAttribute('fill'),
      back:  tile._own(elem, '.card_back > .face')?.getAttribute('fill'),
    }
  },

  set_colors: function(elem, { front, back } = {}) {
    if (front) {
      tile._own(elem, '.card_front > .face').setAttribute('fill', front)
    }
    if (back) {
      tile._own(elem, '.card_back > .face').setAttribute('fill', back)
    }
  },

  initialize: function(elem, options = {}) {
    const layouts = tile._layouts(elem)
    if (layouts.length <= 1) return

    const keep = 'layout_' + tile._count(options.positions, layouts)
    layouts.forEach((g) => {
      if (g.classList.contains(keep)) {
        g.parentNode.append(...g.childNodes)
      }
      g.remove()
    })

    tile.set_colors(elem, {
      front: options.fill ?? options.color,
      back: options.back_fill
    })
  },

  editableFields: function(elem) {
    const { front, back } = tile.colors_of(elem)
    return {
      values: { front_color: front, back_color: back },
      types: {
        front_color: {
          type: 'string',
          format: 'color',
          title: 'Front color',
          'x-show': ['edit']
        },
        back_color: {
          type: 'string',
          format: 'color',
          title: 'Back color',
          'x-show': ['edit']
        },
      },
    }
  },

  applyEdit: function(elem, editData) {
    tile.set_colors(elem, {
      front: editData.front_color,
      back: editData.back_color,
    })
  },

  menu: {
    'Flip': {
      doubleClick: true,
      eventName: 'tile_flip',
      applicable: (elem) => true,
      handler: function(evt) {
        card.flip_card(this)
      },
    },
  },
}
