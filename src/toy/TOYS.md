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
  computed from the contents, compute it in `contents_change_handler` and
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
- **Scripts that load from `src=` are not saved with the document.** Inline
  `<script>`s are consolidated at the document root on export; a `src=`
  helper (`js/tray.js`) is assumed to be present from the app's own source
  tree when the document is reopened.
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

Drop this file in `src/toy/`, register it in `TOY_TYPES` (`layer_toys.js`) with a
type name and a display label, and it's placeable from the palette. That's
the whole mechanism — there's no separate registration file, no build
step, no compile pass. The file *is* the toy.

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
- **`contents_change_handler(elem)`** — called automatically whenever
  something inside this toy's `.tt_contents` changes, if your toy is a
  container (see "Containment").
- **`on_resized(elem, { width, height })`** — called after a resize of
  this toy lands, with its new size, inside the resize's own envelope. See
  "Resizing".
- **`editableFields(elem)`** — extra Edit-panel fields beyond the built-in
  color/name, as `{ values, types }` (same shape as a ttStateSchema — see
  `tools-schema.js`'s OptionField kinds). Merged in generically by
  `getTtStateSchema`; see `single_poker_card.svg`'s suit/rank sliders.
- **`applyEdit(elem, editData)`** — counterpart to `editableFields`. Called
  with whatever edit keys `editEl` doesn't own itself (i.e. everything
  but `color`/`name`) whenever one of your fields is committed — and also,
  on a detached ghost clone of `elem`, while the user is still dragging an
  edit-mode range-ticked slider (see `previewEdit`), so a live preview
  comes for free if `applyEdit` works from `elem`/`editData` alone.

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
  Write it as `function (evt) {...}`, not a fat arrow. A fat arrow
  doesn't have its own `this` — it captures `this` from the surrounding
  scope at the point you defined it, and nothing can rebind that
  afterwards. The platform invokes your handler with `this` set to your
  toy's element specifically so you can write `this.querySelector(...)`
  inside it; an arrow function handler would silently get the wrong
  `this` and break that.
- **`uiLabel`** — optional. A string, or a function of `elem` for a
  dynamic label (e.g. showing the current value).
- **`radial`** — optional. Gives the action a spoke on the radial menu;
  see below.
- **`pill`** — optional. Set `false` to keep the action off the
  selection pill; it still gets its radial spoke if it declares `radial`.
  Clicks, double-clicks, and other toys calling the action are
  unaffected.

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

Every id in your file gets namespaced with the toy's own id on placement
(`pie4` becomes `tt-t-v1-a8f3d2__pie4`), so two instances of your toy on
the same table never collide. This is automatic and invisible as long as
you use `this.$(selector)` (see below) instead of bare `document`/`elem`
selectors — `.$()` rewrites `#pie4` to the namespaced id for you.

Avoid using your own `data-*` attributes anywhere in your markup for
anything meaningful. The platform uses `data-*` attributes for its own
bookkeeping and doesn't guarantee it won't add, read, or overwrite one on
your elements in the future. Classes, plain (non-`data-`) attributes, or
text content are all safe places to keep your own state instead.

## `.$()` — the one thing that isn't quite bare DOM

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
            const t = this.$('#count')
            t.textContent = String(Number(t.textContent) + 1)
          },
        },
      },
    }
  ]]></script>

  <circle cx="40" cy="40" r="36" fill="#eee" stroke="#333" stroke-width="2"/>
  <text x="40" y="48" text-anchor="middle" font-size="24">
    <tspan id="count">0</tspan>
  </text>
</svg>
```

Same toy as before, but using an id instead of a class. Two placed
instances would both nominally have `id="count"` — except the platform
namespaces it on placement, so the real id in the DOM is something like
`tt-t-v1-a8f3d2__count`, not `count`. A bare `this.querySelector('#count')`
would find nothing.

`this` (or any element you're handed) has a `.$(selector)` method:
`elem.querySelector`, scoped to your toy instance and translating any
`#id` in the selector to its namespaced form automatically. Use it
whenever your selector includes an id; classes need no such treatment,
which is why the first example above didn't need it.

If you're holding an element nested somewhere inside your toy and need to
get back to your own root: `elem.closest('g.toy')`.

## The envelope: what your handler can and can't do

Your handler mutates real, live DOM — `setAttribute`, `textContent =`,
`appendChild`, `removeChild`, all work as normal. Behind the scenes, an
envelope watches what you changed and translates it into the document's
sync layer after your handler returns. You don't interact with this
directly, but two rules follow from it:

- **Act on other toys through their front door.** Your handler may mutate
  your own subtree freely — including toys contained in you. Anything
  elsewhere on the table goes through a sanctioned route, so the platform sees
  a gesture rather than a stray edit:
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
  `contents_change_handler` all run and commit within a single tick — no
  `await`, no `Promise`, no `setTimeout`. This is what lets your handler's
  mutations and any container reaction they trigger land as one atomic,
  undo-together unit. An async handler is rejected outright rather than
  silently losing whatever it does after its first `await`.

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
- `contents_change_handler(elem)` is called automatically whenever
  anything inside that group changes (a contained die was rolled, a toy
  was dropped in or dragged out). Recompute whatever you display from
  the contents at that point.
- `getValue(elem)` lets *your* container report a value to *a higher-level
  container*.

Read `tray.js` and `poker_deck.js` for container examples.

## Resizing: the `wh_follow_resize` class

Some toys support interactive resizing via corner-drag. When a toy is
resized, the platform updates the toy's own root `<svg>` width/height/viewBox
to match the new dimensions.

If your toy has internal elements whose width/height should scale *directly*
(via width/height attribute mutation) rather than via CSS transform, mark them
with `class="wh_follow_resize"`. Any element with this class will have its
width and height attributes updated in lockstep with the toy's own dimensions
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
  <svg class="wh_follow_resize"
       x="0" y="0" width="220" height="50" viewBox="0 0 220 130"
       preserveAspectRatio="none">
    <rect x="10" y="10", width="200" height="30" fill="#fff0f0" stroke="red"/>
  </svg>

  <!-- This rect will NOT be w/h resized -->
    <rect x="10" y="60", width="200" height="30" fill="#f0f0ff" stroke="blue"/>

  <!-- This rect will resize along with the toy -->
    <rect class="wh_follow_resize"
          x="10" y="60", width="200" height="30" fill="#fff0f0" stroke="red"/>

  <g class="tt_contents"></g>
</svg>
```

This is useful for background layers, frames, or other structural elements that
should scale proportionally with the toy. The class makes the intent explicit
and allows the platform to genericize the resize logic across any toy type, not
just hardcoded special cases.

### Size limits

A resizable toy may declare its own limits on its root `<svg>`, as
`"width height"`:

```xml
<svg class="note_card tt-mode-resize"
     data-tt-resize-min="50 50" data-tt-resize-max="300 300" ...>
```

The corner-drag stops at them, with the opposite corner held fixed. A toy
without them keeps the platform's defaults.

### Reacting to a resize

`on_resized(elem, { width, height })` runs once the resize lands (not
during the drag), in the same envelope, so whatever it redraws is part of
the resize: one operation, one undo.


## Rotating: the `tt_rotor` group

A toy that players may turn declares `tt_able_rotate` on its root `<svg>`,
wraps its artwork in one `<g class="tt_rotor">`, and sets
`overflow="visible"` so a turned toy isn't clipped to its unrotated box:

```xml
<svg xmlns="http://www.w3.org/2000/svg" width="100" height="150"
     class="card tt_able_rotate" viewBox="0 0 100 150" overflow="visible">
  <script ...>...</script>
  <g class="tt_rotor">
    <g class="card_back">...</g>
    <g class="card_front">...</g>
    <g class="tt_positions">...</g>
  </g>
</svg>
```

The angle is stored as `data-rotate` on the toy's `<g>` wrapper. The
platform draws it as a plain `transform="rotate(deg cx cy)"` on the rotor,
about the centre of your viewBox. That transform doesn't depend on where the
toy is, so your code can set the toy's `x`/`y` (or move it into and out of a
container) without knowing whether it is turned. It is ordinary SVG, so an
exported table shows the turn in Inkscape too.

- Don't put a `transform` of your own on the rotor: the platform owns it.
  Put yours on a group inside it.
- Your artwork is one level deeper than the root `<svg>`. Look it up with
  `:scope > svg > .tt_rotor > ...`, or a plain descendant selector, never
  `:scope > svg > .card_front`.
- `tt_positions` inside the rotor turn with the toy, so whatever stacks on
  it lands on the turned spot.
- Keep your artwork inside your own box. With `overflow="visible"`, anything
  drawn outside it shows, and can be clicked.

## Don't alter element IDs

Everything will break in weird unexpected ways if you alter or delete
element ids.
