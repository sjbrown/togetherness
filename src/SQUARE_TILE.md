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
  stroke. Rendered size 200×200 px, so the layout pitch (25 units) is 50 px.
- Each position also gets a faint visible mark (a low-opacity ring) so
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
| 5 | die five      | quadrants + (50,50) |
| 6 | hexagon       | radius 25, points at 0°/60°…: (75,50) (62.5,71.65) (37.5,71.65) (25,50) (37.5,28.35) (62.5,28.35) |
| 7 | hex + center  | hexagon + (50,50) |
| 8 | ring of 8     | 3×3 minus centre |
| 9 | 3×3           | x, y ∈ {25, 50, 75} |

Choices worth flagging:

- **One pitch, 25 units.** The 3×3 grid, quadrant centres, die pips, pair and
  hexagon radius all use it, so the nearest-neighbour distance is 25 in every
  layout (43 for the triangle, 50 for the pair). One `data-snap-radius`
  (≈11) works everywhere without neighbouring positions competing.
- **Layouts nest.** 1 ⊂ 5 ⊂ 9, 4 ⊂ 5, 8 ⊂ 9, 2 ⊂ 6 ⊂ 7. The hexagon is
  flat-sided top and bottom (vertices left/right) so it shares the pair's
  points.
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
