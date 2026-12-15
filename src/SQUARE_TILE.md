# Square Tile — design spec (draft)

A flat square tile that other toys sit on. Hexagon tiles come later and
should reuse everything here except the outline and the coordinates.

![Position layouts](img/square_tile_positions.svg)

## Init args

| key         | kind        | range   | default   | shown in                 |
|-------------|-------------|---------|-----------|--------------------------|
| `fill`      | `color-hsl` | —       | `#e8d9b5` | `add`, `edit`, `addQuick`|
| `positions` | `number`    | 0–9     | `1`       | `add`                    |

`positions` is add-only: changing it with pieces sitting on the tile raises
questions (see below) that aren't worth answering for v1.

## Look

- One `<rect>` filling a 100×100 viewBox, `fill` = bg colour, thin darker
  stroke. Rendered size 200×200 px.
- Each position also gets a faint visible mark, a ring of radius r = 9, so
  players can see where pieces go. This is artwork, a sibling of
  `tt_positions`, not the snap circles themselves.
- No text, no menu, no value. A tile is inert terrain.

## Positions

Every position is a `<circle>` in a single
`<g class="tt_positions" data-bounpos-type="pos-set">`. Coordinates are in
the 100×100 viewBox, centre (50, 50):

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
- **Snap radius ≈ 11.** Nearest neighbours are 25 apart (layouts 4, 2 is 50)
  or 29.5 (6–9), so it never reaches halfway to a neighbour.
- **Triangle is centred on its bounding box**, not its centroid; the
  centroid leaves it visibly top-heavy on a square.
- **Order** is reading order (top-to-bottom, then left-to-right), as
  numbered in the illustration. Circle ids are `pos0`…`posN-1` in that order.

## Behaviour

- `initialize(elem, { fill, positions })` sets the rect's fill and writes the
  circles and their visible marks from a coordinate table. A clone already
  has its circles, so the second call does nothing.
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
2. **Editing `positions` after placement.** If allowed: pieces on removed
   positions stay where they are (unsnapped), or the edit is refused while
   any position is occupied?
3. **Scale vs. pieces.** A 100-px meeple on a 9-position 200-px tile
   overlaps its neighbours. Acceptable (they're anchors), or should tile size
   be an init arg too?
4. **Position marks:** always shown, or a `show_positions` bool?
5. **Hex tiles:** same 0–9 counts with layouts adapted to a hex outline,
   or a hex-native set (1, 3, 6, 7, 19…)?
