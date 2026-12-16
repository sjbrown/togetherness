# Square Tile — design spec (draft)

A flat square tile that other toys sit on. Hexagon tiles come later and
should reuse everything here except the outline and the coordinates.

![Position layouts](img/square_tile_positions.svg)

## Init args

| key         | kind        | range   | default   | shown in                 |
|-------------|-------------|---------|-----------|--------------------------|
| `fill`      | `color-hsl` | —       | `#e8d9b5` | `add`, `edit`, `addQuick`|
| `back_fill` | `color-hsl` | —       | `#8a7445` | `add`, `edit`            |
| `positions` | `number`    | 0–9     | `1`       | `add`                    |

`fill` is the front. `back_fill` is edited through `editableFields` /
`applyEdit`, the way `note_card` edits its own fields.

`positions` is set once, at placement, and never edited afterwards (as
polyhedron's `numFaces`): no `editableFields`, no `applyEdit` for it.

## Look

- Two faces, as a card has: `<g class="card_back">` and
  `<g class="card_front">`, each one `<rect>` filling the tile with a thin
  darker stroke. The front carries the position marks; the back is plain
  colour.
- `width="300" height="300" viewBox="0 0 100 100"`: 1 unit = 3 px. All
  coordinates below are in viewBox units.
- Each position also gets a faint visible mark, a ring of radius r = 9, so
  players can see where pieces go. These marks are artwork inside
  `card_front`, not the snap circles themselves.
- No text, no menu, no value. A tile is inert terrain.

## Positions

Each position is a `<circle>` in its layout's
`<g class="tt_positions" data-bounpos-type="pos-set">`. Centre is (50, 50):

| n | layout        | points |
|---|---------------|--------|
| 0 | blank         | — (no `tt_positions` circles) |
| 1 | center        | (50,50) |
| 2 | pair          | (25,50) (75,50) |
| 3 | triangle      | (50,31.25) (28.35,68.75) (71.65,68.75) |
| 4 | quadrants     | (25,25) (75,25) (25,75) (75,75) |
| 5 | die five      | corners at 25.56 / 74.44, + (50,50) |
| 6 | hexagon       | radius 29.5, points at 0°/60°…: (79.5,50) (64.75,75.55) (35.25,75.55) (20.5,50) (35.25,24.45) (64.75,24.45) |
| 7 | hex + center  | hexagon + (50,50) |
| 8 | ring of 8     | 3×3 minus centre |
| 9 | 3×3           | x, y ∈ {20.5, 50, 79.5} |

Choices worth flagging:

- **5–9 have even padding.** In each of these layouts, the gap between
  neighbouring rings equals the gap from the outermost rings to the tile's
  edge (11.5 units for 6–9, 16.56 for 5). With r = 9:
  - 3×3 and ring of 8: 4 gaps + 3 diameters span 100, so gap = (100 − 6r)/4
    and pitch = 29.5.
  - Hexagon (± centre): side = radius R, and R − 2r = 50 − R − r gives
    R = (50 + r)/2 = 29.5. Its left/right points coincide with the 3×3's
    middle row ends.
  - Die five: the diagonal gap to the centre equals the edge gap:
    c = (50√2 − r)/(1 + √2).
  The coordinates depend on r: change the ring size and recompute.
- **Layouts 1–4 are on a 25-unit pitch** and don't follow that rule.
- **Nesting** that survives: 1 ⊂ 5, 8 ⊂ 9, 6 ⊂ 7, and 9 shares the hex's
  left/right points. 4 (25) and 5 (25.56) nearly share corners, but not
  exactly.
- **Snap radius 11 units (33 px).** For toys, the snap distance is each
  `tt_positions` circle's own `r` (`getSnapPoints` ignores
  `data-snap-radius`), so the snap circles have `r="11"`, separate from the
  r = 9 marks. Nearest neighbours are at least 25 units apart (layout 4;
  29.5 in 6–9), so a snap circle never reaches halfway to one.
- **Triangle is centred on its bounding box**, not its centroid; the
  centroid leaves it visibly top-heavy on a square.
- **Order** is reading order (top-to-bottom, then left-to-right), as
  numbered in the illustration. Circle ids are `pos0`…`posN-1` in that order.

## Behaviour

- **All ten layouts are authored in the file**, the way `polyhedron.svg`
  authors every die. Each layout appears twice, as
  `<g data-layout="N" display="none">`: once inside `card_front` holding
  its marks, and once on top of both faces holding its `tt_positions` group.
  All plain SVG.
- `initialize(elem, { fill, positions })` sets the rect's fill, keeps the
  `data-layout` groups matching `positions` (removing their `display`), and
  deletes the others. Anything outside 0–9 falls back to 1. A clone has
  only its own layout left, so the second call does nothing; no extra
  guard attribute is needed.
- Nothing is computed at runtime: the file opens in Inkscape with every
  layout present (hidden), and a placed tile carries only its own.
- `data-tt-matches=".toy"`: any toy snaps, tiles included. An empty
  `data-tt-matches` accepts nothing, so it must be set.
- No position hooks in v1. Occupancy is geometry, read when needed.

### Flipping

- Same mechanism as cards: both faces always exist, and flipping only
  reorders them (`card.flip_card` in `js/card.js`, loaded with `src=`). Using
  the `card_front`/`card_back` class names lets the tile reuse that code
  as is. A `Flip` menu action, `doubleClick: true`, `radial: true`.
- New tiles always start face up. No init arg.
- **The snap positions sit on top of both faces**, as a card's do, and
  flipping leaves them alone. A face-down tile still accepts pieces at
  the same points, and pieces on a tile stay put when it flips. Only
  the marks flip away with the front.
- `tt_able_rotate` with the artwork in a `tt_rotor`: rotation is free since
  the positions rotate with it, and matters more for hexes.
- Not resizable in v1.

## Open questions

1. **Tile-to-tile snapping.** Laying tiles edge to edge is the obvious next
   want. That's a different mechanism from `tt_positions` (edges, not
   points) and probably the hexagon's real design problem. Out of scope here.
2. **Scale vs. pieces.** Positions on 6–9 are 88.5 px apart (75 px on
   layout 4) and a meeple is 100 px wide, so neighbours slightly overlap.
   Acceptable, since they're anchors?
3. **Position marks:** always shown, or a `show_positions` bool?
4. **Positions on a face-down tile.** They stay active, though unmarked.
   Turning them off needs either the flip handler to clear and restore
   `data-tt-matches`, or the platform to skip a `tt_positions` group whose
   `card_front` is under its `card_back` (a change to `layer_toys.js`,
   since `getPositionsMeta` ignores face order).
5. **Hex tiles:** same 0–9 counts with layouts adapted to a hex outline,
   or a hex-native set (1, 3, 6, 7, 19…)?
