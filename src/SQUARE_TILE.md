# Square Tile — design spec (draft)

A flat square tile that other toys sit on. Hexagon tiles come later and
should reuse everything here except the outline and the coordinates.

![Position layouts](img/square_tile_positions.svg)

## Init args

| key         | kind        | range   | default   | shown in                 |
|-------------|-------------|---------|-----------|--------------------------|
| `fill`      | `color-hsl` | —       | `#e8d9b5` | `add`, `edit`, `addQuick`|
| `positions` | `number`    | 0–9     | `1`       | `add`                    |

`positions` is set once, at placement, and never edited afterwards (as
polyhedron's `numFaces`): no `editableFields`, no `applyEdit` for it.

## Look

- One `<rect>` filling the tile, `fill` = bg colour, thin darker stroke.
- `width="300" height="300" viewBox="0 0 100 100"`: 1 unit = 3 px. All
  coordinates below are in viewBox units.
- Each position also gets a faint visible mark, a ring of radius r = 9, so
  players can see where pieces go. This is artwork, a sibling of
  `tt_positions`, not the snap circles themselves.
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
- **Snap radius ≈ 11 units (33 px).** Nearest neighbours are at least 25
  units apart (layout 4; 29.5 in 6–9), so it never reaches halfway to one.
- **Triangle is centred on its bounding box**, not its centroid; the
  centroid leaves it visibly top-heavy on a square.
- **Order** is reading order (top-to-bottom, then left-to-right), as
  numbered in the illustration. Circle ids are `pos0`…`posN-1` in that order.

## Behaviour

- **All ten layouts are authored in the file**, the way `polyhedron.svg`
  authors every die. Each is a `<g data-layout="N" display="none">` holding
  its own `tt_positions` group and its marks, all plain SVG.
- `initialize(elem, { fill, positions })` sets the rect's fill, keeps the
  `data-layout` group matching `positions` (removing its `display`), and
  deletes the other nine. Anything outside 0–9 falls back to 1. A clone has
  only one layout group left, so the second call does nothing; no extra
  guard attribute is needed.
- Nothing is computed at runtime: the file opens in Inkscape with every
  layout present (hidden), and a placed tile carries only its own.
- `data-tt-matches` accepts any toy except tiles (`:not(.square_tile)`), so
  meeples, chips and tokens snap, but tiles don't stack on tiles.
- No position hooks in v1. Occupancy is geometry, read when needed.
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
4. **Hex tiles:** same 0–9 counts with layouts adapted to a hex outline,
   or a hex-native set (1, 3, 6, 7, 19…)?
