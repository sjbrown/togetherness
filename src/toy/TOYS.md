# Writing a toy

A toy is one SVG file: artwork and behaviour together, as ordinary SVG plus
a `<script>`. You need to know JavaScript and SVG. You don't need to know
anything about the Togetherness Table platform dependencies, no Yjs, CRDTs,
or WebRTC -- that's all handled for you.

## Principal 1: The SVG document is the state

A table is an SVG document. Players can export it, open it in Inkscape (or
any SVG editor), move things around, recolour them, fix a typo,
run it through your own custom scripts, send it over email and import it
to another Togetherness Table session.
Write every toy on the assumption that this is part of a user's normal
workflow.

So: **all toy state lives in the DOM.**
Not in a JavaScript variable, not in a closure.

Furthermore, resist *rendering* with javascript. For example, see poker
card example implementations. When the card is flipped, it doesn't destroy
the currently visible side, and render the opposite side.  Instead, it
keeps both sides alive in the SVG structure, and just changes their
z-order.  Imagine how the two approaches change the workflow for a user
loading a card into Inkscape to edit it.

Where rendering is unavoidable (eg, the card count indicator in a poker
deck), keep it minimal.

### Where state goes

| State | How to handle it |
|-------|----------------|
| Something visually present on the toy | Real SVG: text in `<tspan>`s, shapes, `fill`, `transform`. |
| A value you need back later | An attribute or text node on your toy (`<tspan class="count">`, `class="flipped"`). A face-up card is two `<g>`s in a different order, not a boolean in a variable. |
| Per-instance bookkeeping | A `data-*` attribute on the toy's root `<g>`. These ride along when the toy is cloned (a supply's copy, a duplicate), and survive export. |
| Which toy is inside which | **Nesting.** A card in a deck is the card's `<svg>` *inside* the deck's `.tt_contents`. Not an id list, not a `data-held-by`. If you can drag a die out of a tray in Inkscape, the tray has lost it. |
| Which toy is stacked on which | A `tt_positions` point where one toy's centre sits on the other's. `data-above`/`data-below` are a cache of that geometry, not the truth. |
| A reference to another toy | Its `data-id`, in a `data-*` attribute (a dealt card's `data-home-deck`). Always check the target still exists before using it. |

### What to avoid

- **Hidden state.** Anything held only in JS is lost on reload, absent for
  peers who join later, and invisible in an editor.
- **Derived state stored as truth.** If a total, a count or a label can be
  computed from the contents, compute it in `on_contents_changed` and
  write the *result* where a reader can see it.
- **Markup only your code can interpret.** Prefer ordinary SVG
  (`<text>`, `<rect>`, `transform`, `<use>`) that an editor renders correctly
  without running your script. Scripts are saved with the document, but an
  editor won't run them: a toy whose art is blank until `initialize` paints
  it is a blank rectangle in Inkscape.

### What the editor may do to your file

Expect these, and design for them:

- **Other toys' code mutate your toys.** You may not have authored all the
  code that edit your toy's attributes: position, size, colours, text.
  Read them fresh each time rather than caching.
- **Ids get changed.** `id` belongs to the editor's user (your own code must
  still never alter ids; see the end of this file). Your toy's identity
  is `data-id`, set once and never rewritten by the platform. Reference
  other toys by `data-id`, not `id`.
- **Foreign markup appears.** Editor-specific elements and attributes
  (`sodipodi:*`, `inkscape:*`) may be added. Don't depend on child counts or
  order beyond what you author.
- **Scripts that load from `src=` are not saved with the document.** A
  `src=` helper (`js/tray.js`) must ship in the app's own source tree.
- **Valid toy, minimum.** To be taken back in, a toy needs only
  `<g class="toy" data-toy-type="...">` containing one `<svg>`.
  Everything else the platform restores.

## A minimal toy example

```xml
<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"
     class="counter" viewBox="0 0 80 80">

  <script type="text/javascript" data-namespace="counter"><![CDATA[
    var counter = {
      menu: {
        'Increment': {
          eventName: 'counter_inc',
          applicable: (elem) => true,
          handler: function (evt) {
            const t = this.querySelector('.count')
            t.textContent = String(Number(t.textContent) + 1)
          },
        },
      },
    }
  ]]></script>

  <circle cx="40" cy="40" r="36" fill="#eee" stroke="#333" stroke-width="2"/>
  <text x="40" y="48" text-anchor="middle" font-size="24">
    <tspan class="count">0</tspan>
  </text>
</svg>
```

Drop this file in `src/toy/` and add an entry to `src/toy/registry.json`
under its type name, and it will be placeable from the palette:

```json
"counter": {
  "label": "Counter",
  "file": "counter.svg",
  "params": {
    "type": "object",
    "properties": {
      "fill": { "title": "Color", "type": "string", "format": "color", "default": "#eee", "x-show": ["add", "readyMenu:add"] }
    }
  }
}
```

Entry order is palette order. The keys:

| Key | Required | Meaning |
|---|---|---|
| `label` | yes | Display label in the palette. |
| `file` | yes | The toy's SVG, relative to the registry file. |
| `tool` | no | Tool id, if it differs from the type name. |
| `params` | no | The tool's options, as a JSON Schema object. Each property is one option, in order, and its value reaches `initialize` below. |
| `palette` | no | `false` registers a type that toys create but people don't place directly, like a card pile. |

A property in `params` uses these JSON Schema keywords:

| Keyword | Meaning |
|---|---|
| `type` | `"string"`, `"boolean"`, `"integer"` or `"number"`. |
| `format` | On a string: `"color"` for a color picker; its value is `#rrggbb` (or `#rgb`, or `hsl(h, s%, l%)`). `"color-alpha"` for one that also offers opacity and "none"; its value may also be `#rrggbbaa`, `hsla(h, s%, l%, a)` or `"none"`. |
| `title` | The option's label. Defaults to its key. |
| `default` | The option's initial value. |
| `minimum`, `maximum` | A number's range. |
| `multipleOf` | A `"number"`'s step. |
| `readOnly` | When true, the value is shown but not editable. |
| `x-show` | Where the option appears: `"add"` (Tools panel), `"edit"` (Edit panel), `"readyMenu:add"` (Ready Menu options popup). Without it, `"add"` and `"edit"`. Set this to `[]` to hide it. |

Two param names mean something to the platform:

- **`color`** — for a toy recoloured through a `<filter class="tt_color_filter">`
  holding an `feColorMatrix`. The platform sets the matrix at placement and
  when the color is edited.
- **`name`** — for a toy with a `tt_name` element. The Edit panel changes that
  element's text; at placement, `initialize` sets it. See "Labels", below.

Call a param `fill` when your own code paints an element with it directly. It
still counts as the toy's color to other toys. More than one gets a prefix,
like `back_fill`.

In the Edit panel, a toy with a color filter or a `tt_name` element gets a
color or name field. A `color` or `name` param titles that field, or hides it
if its `x-show` leaves out `"edit"`. The platform can't tell where your toy
keeps its other params, so an `"edit"` on one of those works only if your toy
has `editableFields` and `applyEdit` for it, below.

## What the platform adds around your file

When placed, your `<svg>` is wrapped:

```
<g class="toy" data-id="tt-t-v1-a8f3d2" data-toy-type="counter">
  <svg ...>...your file's content...</svg>
</g>
```

You never write the `<g>` wrapper — the platform adds it at placement and
manages its `data-*` attributes. Everything inside that `<g>` is yours:
the DOM you authored, using whatever internal classes you liked.

## The behaviour namespace

Your `<script>` declares a `data-namespace` and defines a plain object
under that name (`var counter = {...}` above). That object is your toy's
entire public contract. Recognized members:

- **`menu`** — the actions your toy offers, surfaced as buttons when the
  toy is selected. See below.
- **`initialize(elem, options)`** — called when an instance is placed, and
  again on every clone of it (a supply's copy), with no `options`. Not
  called on load, import, or remote sync. A clone is already initialized, so
  if `initialize` changes the toy's structure, make it do nothing the second
  time.
- **`getValue(elem)`** — return this toy's value as a string, if it has
  one worth reporting to a container (see "Containment", below).
- **`on_contents_changed(elem)`** — called automatically whenever
  something inside this toy's `.tt_contents` changes, if your toy is a
  container (see "Containment").
- **`on_resized(elem, { width, height })`** — called after a resize of
  this toy lands, with its new size. See "Resizing".
- **`editableFields(elem, defaults)`** — extra Edit-panel fields beyond
  color/name, as `{ values, types }`. Each type is a JSON Schema property,
  written like one in `params` above (see `note_card.svg`'s text fields).
  `defaults` holds your registry entry's params that show in the Edit panel,
  by key. Don't repeat what they say: return `defaults.front_text` as it is,
  or change only what differs, as in `{ ...defaults.max, maximum: 20 }`. The
  panel offers the fields you return. A type with `"palette": false` can
  declare `params` just for this, with `"x-show": ["edit"]`.
- **`applyEdit(elem, editData)`** — applies your fields' edits. Also called
  on a preview copy of `elem` while a slider is dragged, so work from
  `elem` and `editData` alone.

All are optional. A toy with none of them just sits on the table as
inert artwork.

Namespaces are plain objects on `window`, shared by every instance of your
toy type — pick a `data-namespace` that isn't already taken by a built-in
toy (check `src/toy/` and `src/toy/js/`)
Reusing an existing name is an error.

## Menu actions

```js
menu: {
  'Roll': {
    eventName: 'die_roll',
    applicable: (elem) => true,
    handler: function (evt) { /* mutate the DOM */ },
    uiLabel: (elem) => 'Roll',   // optional; falls back to the key
  },
},
```

- **`eventName`** — an identifier for this action. Other toys can look
  for it (a tray's "Roll All" finds every contained toy's `eventName:
  'die_roll'` action and invokes it — see `tray.js`).
- **`applicable(elem)`** — return whether this action should currently
  appear. Re-checked right before the handler runs, so it's safe to
  depend on live state.
- **`handler(evt, params)`** — runs with `this` bound to your toy's root
  element. `params` is covered under the radial menu, below.
  Write it as `function (evt) {...}`: a fat arrow gets the wrong `this`.
- **`uiLabel`** — optional. A string, or a function of `elem` for a
  dynamic label (e.g. showing the current value).
- **`radial`** — optional. Gives the action a spoke on the radial menu;
  see below.
- **`readyMenu`** — optional. Set `false` to keep the action off the
  selection readyMenu; it still gets its radial spoke if it declares `radial`.
  Clicks, double-clicks, and other toys calling the action are
  unaffected.
- **`doubleClick`** — optional. `true` makes this action the one
  a double-click on the toy runs: the first applicable action that
  declares it.

The first applicable action is your toy's **default action**. The UI
will give the user affordances to readily fire this action.

### The radial menu

The UI affords a radial menu for toys. Each action
that declares `radial` gets a spoke, and selecting a spoke runs that
action. A spoke can carry one parameter whose selectable values are
displayed on the spoke.

```js
menu: {
  'Take': {
    eventName: 'supply_take',
    applicable: (elem) => elem.getAttribute('data-below'),
    handler: function (evt, { num }) { supply._take(this, num) },
    radial: {
      'How many': { param: 'num', type: 'integer', default: 1, min: 1, max: 5 },
    },
  },
  'Shuffle': {
    eventName: 'deck_shuffle',
    applicable: (elem) => true,
    handler: function (evt) { /* ... */ },
    radial: true,
  },
},
```

`radial: true` is a spoke with no parameter. Otherwise `radial` is an
object with exactly one key: the label shown on the spoke. Its value
describes the parameter:

| field     | applies to       | meaning |
|-----------|------------------|---------|
| `param`   | all              | the property name your handler receives it as |
| `type`    | all              | `'integer'`, `'float'` or `'enum'` |
| `default` | all              | the value used when nothing is picked; falls back to `min`, or the first enum value. An enum's `default: null` marks no segment, and the handler gets `null` |
| `min`, `max` | integer, float | required; max >= min |
| `step`    | integer, float   | optional; picked values snap to it (integers default to 1) |
| `values`  | enum             | required; the values, inside to outside |
| `labels`  | enum             | optional; what to display for each value, if not the value itself. An array, or a function of the value returning a string or an SVG element (see below) |

An element from a `labels` function is drawn in screen pixels about
(0, 0), centred on its segment and the same size at any zoom. Leave its
`fill` unset to follow the menu's hover and disabled colours:

```js
labels: (font) => {
  const t = document.createElementNS('http://www.w3.org/2000/svg', 'text')
  t.setAttribute('font-family', font)
  t.setAttribute('font-size', 16)
  t.textContent = '0Az'
  return t
},
```

Integers and enums are drawn as one segment per value. An integer range
of more than 10 values, and any float, is drawn as a continuous spoke
with the current value shown in its middle.

`radial` can also be a function of your toy's element, returning any of
the above. Use it when the range depends on the toy's state:

```js
radial: (elem) => ({
  'How many': { param: 'num', type: 'integer', default: 1, min: 1,
                max: Math.max(1, bag._contents(elem).length) },
}),
```

It's called when the player starts dragging, and again when the action
runs, so it must be cheap and must not change anything. Keep the range
valid even when the action isn't applicable (hence the `Math.max` above).
An invalid range is an authoring error, even on a greyed-out spoke.

**Your handler is called as `handler(evt, params)`.** `params` is always
an object: the value the player picked, or the `default` when the action
runs from a click, from the menu buttons, or from a release that missed
every spoke. An action without `radial` gets `{}`. The exception is
another toy calling your handler directly (as a tray's "Roll All" does):
the platform isn't involved then, so give the destructuring a default,
`function (evt, { num } = {})`, if your action could be reached that way.

Layout rules worth knowing when you design a menu:

- **At most 6 spokes.** More is an authoring error: the player gets a
  warning toast and no radial menu, though clicking the square still
  works.
- **Order matters.** Spokes fill the six 45° spots between North and
  West in the order your actions are declared, starting just below
  East. Put the actions players will reach for most first.
- **Spokes don't move.** When `applicable()` is false, that action's
  spoke stays in its spot, greyed out, rather than letting the others
  shift around.
- **Keep labels and enum labels short.** Space along each spoke is
  tight, especially near the centre.

## Identity: don't hardcode ids from other toys

Ids in your file are made unique per instance on placement. Find your
elements by id with `this.$(selector)` (see below), never with bare
`document`/`elem` selectors.

`data-*` attributes in your markup are reserved for the platform. Keep
your own state in classes, plain attributes, or text content.

## `.$()` — the one thing that isn't quite bare DOM

`this` (or any element you're handed) has a `.$(selector)` method: your
toy's own `querySelector`, which also finds elements by the ids you wrote
in your file. Use it whenever your selector includes an id:

```js
handler: function (evt) {
  const t = this.$('#count')
  t.textContent = String(Number(t.textContent) + 1)
},
```

If you're holding an element nested somewhere inside your toy and need to
get back to your own root: `elem.closest('g.toy')`.

## What your handler can and can't do

Your handler mutates live DOM as normal. Two rules:

- **Act on other toys through their front door.** Your handler may mutate
  your own subtree freely — including toys contained in you. Anything
  elsewhere on the table goes through one of these:
  - *Call the other toy's own menu handler or namespace function*, as
    `tray.roll_all` does for each die, or a deck does when it asks a card to
    return itself.
  - *Fire a platform event* on `document`: `toy:add`, `toy:clone`,
    `toy:reparent`, `toy:delete`, `toy:edit`. This is how a stack gathers
    chips, a deck deals cards, and a supply copies its prototype. Each takes
    `detail`, and either `detail.retval` or `detail.error` comes back.

  Reaching into an unrelated toy and setting its attributes yourself is
  the one thing to avoid: the other toy's author can't know it happens.
- **Write synchronous handlers.** `menu` handlers, `initialize`, and
  `on_contents_changed` take no `await`, `Promise` or `setTimeout`.
  An async handler is an error.

## Containment: your toy might not be top-level

A toy can end up nested inside a tray (or any container) rather than
placed directly on the table. Write your handler code without assuming
you're at the top level — `this.$()`/`this.querySelector()` and
`closest('g.toy')` already handle this correctly; just don't
reach for `document.body` or assume a fixed DOM depth.

If you're building a *container* — something other toys can be dropped
into — the contract is:

- Your SVG has a `<g class="tt_contents">`, the standard drop zone.
- To accept only certain toys, give that group a `data-tt-matches` attribute:
  a CSS selector tested against the toy's class.
  Eg, `<g class="tt_contents" data-tt-matches=".card">` takes only
  toys whose root `<svg>` has `class="card"`.
  Any other attempt to reparent it into the container, such
  as a `toy:reparent` event, fails with an error.
  A selector that doesn't parse accepts nothing.
  Without `data-tt-matches`, any toy is accepted.
- `on_contents_changed(elem)` is called automatically whenever
  anything inside that group changes (a contained die was rolled, a toy
  was dropped in or dragged out). Recompute whatever you display from
  the contents at that point.
- `getValue(elem)` lets *your* container report a value to *a higher-level
  container*.

Read `tray.js`, `deck.js` and `card_deck.js` (in `toy/js/`) for container examples.


## Position hooks: stacking toys on toys

A toy can offer positions other toys sit on (a card on a deck, a chip on a
chip, a "prototype" on a supply):

```xml
<g class="tt_positions" data-bounpos-type="pos-set"
   data-tt-matches=".chip" data-snap-radius="10">
  <circle cx="40" cy="32" r="10"/>
</g>
```

| Markup | Meaning |
|--------|---------|
| `<circle>` children | One circle is one position. An occupant toy sits with its centre on `cx`/`cy` |
| `data-bounpos-type="pos-set"` | Set it as shown |
| `data-tt-matches` | CSS selector tested against the arriving toy's class (similar to `tt_contents`) |
| `data-snap-radius` | How near a dragged toy must get to snap. Defaults to the first circle's `r`. |

Only toys placed directly on the table offer positions to others.

| Hook | Runs on | When |
|------|---------|------|
| `on_position_occupied(elem, positionId, ownerId, movingId)` | the owner of the point | a toy arrives on it |
| `on_position_vacated(elem, positionId, ownerId, movingId)` | the owner of the point | a toy leaves it |
| `on_arrive_position(elem, positionId, ownerId, movingId)` | the moving toy | it arrives on a point |
| `on_depart_position(elem, positionId, ownerId, movingId)` | the moving toy | it leaves a point |

- `elem` is the toy the hook runs on; `positionId` is the `id` of the
  circle; `ownerId` and `movingId` are `data-id`s.
- A toy that moves from one point to another gets a depart, then an arrive.
- Each hook runs at most once per move for a given position and moving toy.
- What a hook changes is undone with the move. Keep hooks synchronous,
  like any handler.
- A resize does not change the (x,y) of occupant toys, so resize actions
  typically mutate the position out from under occupant toys.
  That counts as leaving: vacate and depart functions run.

```js
on_position_occupied: function (elem, positionId, ownerId, movingId) {
  elem.setAttribute('data-below', movingId)
},
on_arrive_position: function (elem, positionId, ownerId, movingId) {
  elem.setAttribute('data-above', ownerId)
},
```

`chip.svg` and `supply.svg` are the examples.

### Where a clone lands: `.tt_target`

A toy that clones another (`toy:clone`, below) can mark where the copy
appears by giving an element of its own the class `tt_target`. The copy
is centred on that element. Without one, it lands on the toy's own centre.
`supply.svg` marks an ellipse at the foot of its stand.

## Platform events

Fire these on `document` as a `CustomEvent`, passing your arguments in
`detail`.

| Event | `detail` in | `detail.retval` out |
|-------|-------------|---------------------|
| `toy:add` | `toyType` (required), `x`, `y` (the new toy's centre, default 0), `color`, `initArgs` (passed to its `initialize` as `options`) | `{ id }` |
| `toy:clone` | `id` (the toy to copy), `sourceEl` (the toy doing the cloning; see `.tt_target`) | `{ id }` of the copy |
| `toy:reparent` | `id`, `containerId` (`null` or omitted: the table) | `{}` |
| `toy:delete` | `id` | `{ deleted }`, a boolean |
| `toy:edit` | `id`, `color`, `name` (each optional) | `{}` |
| `log`, `warn`, `error` | `msg` | `{}` |

The listener sets exactly one of `detail.retval` or `detail.error` (a
string). `log`, `warn` and `error` show `msg` to the player and never
set `error`.

Inside a menu action, the new toy from `toy:add` is placed and
initialized along with that action.

The dispatch helper the built-in toys use turns `detail.error` into a
thrown `Error`:

```js
_event: function (evName, args) {
  const detail = { ...args, retval: {} }
  document.dispatchEvent(new CustomEvent(evName, { detail }))
  if (detail.error) throw new Error(detail.error)
  return detail.retval
},
```

## Resizing: the `tt_mode_resize` class

Toys with class `tt_mode_resize` toys support interactive resizing via
corner-drag.
When a toy is resized, the platform updates the toy's root `<svg>`
width/height.
If the toy has any `tt_wh_follow_resize` or `tt_xy_follow_resize`
elements, its viewBox is rewritten to match the new dimensions too, and
the toy reflows into the new space.
Otherwise its viewBox stays put and its artwork scales with the toy.

### Keeping a toy's background in place: `tt_wh_follow_resize`

If your toy has internal elements whose width/height should scale *directly*
(via width/height attribute mutation) rather than via CSS transform, mark them
with `class="tt_wh_follow_resize"`. Any element with this class will have its
width and height attributes updated in lockstep with the toy's dimensions
during a resize.

```xml
<svg xmlns="http://www.w3.org/2000/svg" width="220" height="130"
     class="tray" viewBox="0 0 220 130">

  <!-- This inner SVG will be NOT be w/h resized it simply scales -->
  <svg
       x="0" y="0" width="220" height="50" viewBox="0 0 220 130"
       preserveAspectRatio="none">
    <rect x="10" y="10", width="200" height="30" fill="#f0f0ff" stroke="blue"/>
  </svg>

  <!-- This inner SVG will be resized along with the toy -->
  <svg class="tt_wh_follow_resize"
       x="0" y="0" width="220" height="50" viewBox="0 0 220 130"
       preserveAspectRatio="none">
    <rect x="10" y="10", width="200" height="30" fill="#fff0f0" stroke="red"/>
  </svg>

  <!-- This rect will NOT be w/h resized -->
    <rect x="10" y="60", width="200" height="30" fill="#f0f0ff" stroke="blue"/>

  <!-- This rect will resize along with the toy -->
    <rect class="tt_wh_follow_resize"
          x="10" y="60", width="200" height="30" fill="#fff0f0" stroke="red"/>

  <g class="tt_contents"></g>
</svg>
```

Use it for backgrounds, frames, and other elements that should span the toy.

### Keeping a part's relative spot: `tt_xy_follow_resize`

Mark an element `class="tt_xy_follow_resize"` and a resize moves it in
proportion to the toy's new size, without changing its size: a position
circle at the middle of the toy stays at the middle. It suits a
`tt_target`, a `tt_positions` circle, or a badge.

```xml
<svg width="150" height="100" viewBox="0 0 150 100" class="card tt_mode_resize">
  <rect class="tt_wh_follow_resize" x="0" y="0" width="150" height="100" />
  <ellipse class="tt_target tt_xy_follow_resize" cx="75" cy="80" rx="12" ry="4" />
  <g class="tt_positions">
    <circle class="tt_xy_follow_resize" cx="75" cy="35" r="10" />
  </g>
</svg>
```

What moves, by element: `cx`/`cy` on a `<circle>` or `<ellipse>`; `x`/`y`
on a `<text>`; and on a `<rect>`, `<svg>`, `<use>` or `<image>`, `x`/`y`
such that its centre keeps its relative spot. Values must be plain
numbers: a percentage is left as it is, and so is an element of any other
kind. Put the class on the element itself, not on a `<g>` around it.

### Size limits

A resizable toy may declare size limits on its root `<svg>`.

```xml
<svg class="note_card tt_mode_resize"
     data-tt-resize-min="50 50" data-tt-resize-max="300 300" ...>
```

The corner-drag stops at the limits, with the opposite corner held fixed.
Left unspecified, the toy hews to the platform's defaults.

### Reacting to a resize

Toys can implement a handler, `on_resized(elem, { width, height })`.
The function runs once, when the resize lands.
If the resize is undone, the effects of the handler are undone as well


## Rotating: `tt_mode_rotate` and the `tt_rotor` group

To let players turn your toy, give its root `<svg>` the class
`tt_mode_rotate` and `overflow="visible"`, and put all its artwork in one
`<g class="tt_rotor">`:

```xml
<svg ... class="card tt_mode_rotate" viewBox="0 0 100 150" overflow="visible">
  <script ...>...</script>
  <g class="tt_rotor">...artwork, tt_positions...</g>
</svg>
```

- The rotor's `transform` belongs to the platform. Put your own transforms
  on groups inside it.
- Select artwork through the rotor (`:scope > svg > .tt_rotor > .card_front`)
  or with descendant selectors.
- Keep artwork inside the toy's own box.

## Labels: showing a name and a value

Many toys show a name ("Loot"), a value ("14"), or both. Players read them
at any zoom, on any background, so the platform offers a shared label: you
say what it holds and roughly where it goes, and the platform keeps it
legible. Your toy can take all of that help, some of it, or none.

> **What works today:** `tt_name`, `getValue` and every rule about exports.
> The platform does not act on `tt_label` or its `tt_label_*` classes yet.
> Until it does, a label stays exactly where your file draws it, and your
> own code must keep its plate fitted to its text.

### The name and the value

```xml
<tspan class="tt_name">Loot</tspan>
<tspan class="tt_value">14</tspan>
```

- **`tt_name`** is the toy's name, whether or not it sits in a label. The
  Edit panel shows a Name field for it and writes what the player types, so
  keep the full name in it. Don't shorten it to fit: use `textLength`, which
  narrows the drawing and leaves the text whole.
- **`tt_value`** marks the value you display. Your own code writes it. A
  second class of your own on the same `<tspan>` is fine.

Showing a value doesn't report it. If a tray should count your toy, give it
a `getValue(elem)` (see "The behaviour namespace"). Without one, a tray uses
the last of your toy's `<tspan>`s that starts with a number, and "7 Wonders"
starts with a number.

### A standard label

```xml
<g class="tt_label tt_label_v_bottom tt_label_h_mid">
  <rect class="tt_label_plate" x="60" y="120" width="100" height="20" rx="8"
        fill="#000" fill-opacity="0.8" />
  <text x="110" y="134" text-anchor="middle" font-size="11" fill="#fff"
        font-family="'Atkinson Hyperlegible', sans-serif"
        text-rendering="geometricPrecision"><tspan
    class="tt_name">Loot</tspan><tspan
    class="tt_label_sep" dx="3">•</tspan><tspan
    class="tt_value" dx="3">14</tspan></text>
</g>
```

Draw it complete, with real coordinates, colours and sizes. The file has to
look right in Inkscape, where none of the platform's rules run.

| Class | On | Meaning |
|---|---|---|
| `tt_label` | `<g>` | A label. The platform keeps it legible as the view zooms. |
| `tt_label_v_top`, `tt_label_v_mid`, `tt_label_v_bottom` | the same `<g>` | Which edge it goes against, or the middle. |
| `tt_label_h_left`, `tt_label_h_mid`, `tt_label_h_right` | the same `<g>` | Which side, or the middle. |
| `tt_label_no_zoom` | the same `<g>` | Zoom like the rest of the artwork. |
| `tt_label_plate` | `<rect>` or `<path>` | The background behind the text. |
| `tt_label_sep` | `<tspan>` | The separator between a name and a value. |

Use one `v` class and one `h` class together. They hand the label's position
to the platform, which rewrites its coordinates and refits its plate when
the text, the toy's size or its rotation changes.

To put the name and value in different places, use two labels:

```xml
<g class="tt_label tt_label_v_top tt_label_h_left">... tt_name ...</g>
<g class="tt_label tt_label_v_top tt_label_h_right">... tt_value ...</g>
```

### How much to hand over

| Your markup | Zoom | Resize | Rotate |
|---|---|---|---|
| `tt_label` with `v` and `h` classes, outside `tt_rotor` | kept legible | moved and refitted | stays level, and moves to the edge now on that side |
| `tt_label` with `v` and `h` classes, inside `tt_rotor` | kept legible | moved and refitted | turns with its edge; its text flips rather than read upside down |
| `tt_label` alone | kept legible | left alone | left alone; turns only if it is inside `tt_rotor` |
| No `tt_label` | left alone | left alone | left alone |

- **Standard:** use the `v` and `h` classes. Most toys want this, outside
  the rotor if they rotate.
- **Your own position:** leave those classes off, and your coordinates are
  final. Fit the plate to the text yourself.
- **Your own everything:** leave `tt_label` off. `progress_bar.svg` does:
  its value rides the end of the bar. It still has a `tt_name`, so players
  can rename it.

A label with `v` and `h` classes is placed against your toy's own box, its
`viewBox`. If the artwork stops short of the box, the label floats away from
it, so draw the artwork out to the edges.

### Zoom never changes the document

Each player has their own zoom, and a table's SVG is shared, saved and
exported. So the platform resizes labels for zoom with CSS on the page, never
by writing to your toy. In an exported file, a label has the size you drew.

Two rules follow:

- **Don't put a `transform` on the `tt_label` group.** The CSS replaces it.
  Put one on a `<g>` around the label, or on the elements inside.
- **Keep `text-rendering="geometricPrecision"` on text you measure.** Without
  it, `getComputedTextLength()` varies slightly with the zoom, and a plate
  fitted to it would too.

### Trying it out

`bin/dev.sh` serves a tuner at `/dev/label-tuner.html`. It mocks each of
these choices on real toys, with zoom, resize and rotation, and shows the
markup for each.

## Don't alter element IDs

Everything will break in weird unexpected ways if you alter or delete
element ids.
