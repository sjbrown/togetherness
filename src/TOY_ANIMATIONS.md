# Toy Animations

Design brief: lets a toy's own script define delight animations for its
actions, played in `#delight-layer` for the local player.

Status: **draft brief**.

---

## 1. The problem

The delight effects so far (plop, skid, clack, cloudburst, the bowstring's
echoes) are generic. None of them know anything about the toy. A die that
tumbles before it shows its new face, a deck that riffles, or a chip that
flips can only come from the toy's author. Toy scripts can reach only their
own subtree in `#toys-layer`, and everything that happens there is the
authoritative doc.

This brief adds a second member to a toy namespace, next to `menu`:
`animations`. The functions in it run in the delight layer, on copies of the
toy. They cannot reach the doc.

---

## 2. Authoring surface

### 2.1 Shape

```js
var d6 = {
  menu: { 'Roll': { /* ... */ } },

  animations: {
    '*': {
      init: function (stage, direction, intensity) { /* once, on press */ },
      hold: function (stage, direction, intensity) { /* every frame while held */ },
    },
    'menu:Roll': {
      down: function (stage, direction, intensity) { /* once, after the action lands */ },
    },
  },
}
```

`animations` maps a **context string** to an object of up to three
**phases**: `init`, `hold` and `down`. All are optional. A phase name the
platform doesn't recognise, such as `'init '` or `'Down'`, logs a
`console.warn` once per toy type and is otherwise ignored.

### 2.2 Contexts

| Context        | Matches |
|----------------|---------|
| `'*'`          | Any action on this toy. |
| `'menu:<key>'` | The menu action whose key is `<key>`, e.g. `'menu:Roll'`. Uses the key, not `uiLabel`, so dynamic labels don't break the match. |

Phases resolve **independently**. For each phase, the most specific context
that defines that phase wins. In the example above, a Roll gets `init`/`hold`
from `'*'` and `down` from `'menu:Roll'`. A toy can therefore have one generic
"held" wiggle and a specific landing for each action.

A toy type can have several namespaces (`d6` and the shared `dice` helper).
Specificity is checked first, across all of them. A `'menu:Roll'` in any
namespace beats a `'*'` in any namespace. When two namespaces tie, the one
that owns the action wins, and after that the order of the scripts. This lets
`dice.animations['*']` give every die a default tumble, while one die type
overrides it.

### 2.3 When each phase runs

`init` and `hold` belong to the press on the **action affordance** (the
bowstring square). `down` belongs to the action itself.

| How the action is triggered                         | init | hold | down |
|-----------------------------------------------------|:----:|:----:|:----:|
| Tap on the action square                            | ✓    | ≈0 frames | ✓ |
| Pull and release, charged or on a radial spoke      | ✓    | ✓    | ✓    |
| Double-click                                        |      |      | ✓    |
| Pill / Edit-panel menu button                       |      |      | ✓    |
| Standing radial menu pick (after a double-click)    |      |      | ✓    |
| Group action square (multi-selection), per toy      |      |      | ✓    |
| Another toy calls the handler (a tray's Roll All)   |      |      |      |
| Undo / redo, or a peer's action arriving            |      |      |      |

- **`init`** runs on pointerdown, before the gesture knows whether it is a
  tap. That matches the bowstring's own press pop. A tap then gets `init`,
  `down` straight after, and no `hold` frames. Its context is the toy's
  default action (its first applicable action), the same one a tap would
  fire.
- **A pull's action fires at release.** The handle still snaps back to the
  square, but the action, and with it `down`, doesn't wait for it to get
  there. Waiting left the die frozen for the length of the snap-back (about
  330 ms at full pull), with nothing driving it.
- **`hold`** runs on every frame from press to release. Once a context has
  been resolved for `init`/`hold`, it stays fixed for the whole press. If the
  pointer moves onto a radial spoke, `hold` sees that spoke in `info.pick`
  instead of being swapped for another function.
- **`down`** runs after the action's handler and its cascade have committed,
  for the action that actually fired. That may be a spoke's action rather
  than the default. `down` runs only if the handler succeeded.
- When the action wasn't fired by the platform (the last two rows), there is
  no hook to run anything from, so no phase runs. A tray's own `Roll All` is
  a menu action, so the tray's `down` runs. The dice inside it get nothing.

### 2.4 The stage

The phases are called as:

```
init(stage, direction, intensity, info)
hold(stage, direction, intensity, info)
down(stage, direction, intensity, info)
```

`this` is undefined, so arrow functions are fine here. **The live toy
element is never passed in.** One press shares one stage from `init` through
`down`, so `down` can pick up the pose that `hold` left.

```
stage.pose       <g> to transform: rotate, scale, translate. It holds the copy
                 of the toy that is currently showing.
stage.copy       that copy: the toy's own <svg>, deep-cloned, ids removed.
                 Select its parts by class.
stage.fx         <g> above the pose for particles and extra marks; not clipped.
stage.under      <g> below the pose, for a shadow.
stage.box        { x, y, width, height, cx, cy } in the toy's viewBox units.
stage.scale      screen px per viewBox unit, for sizes that should stay
                 constant on screen.
stage.rotation   the toy's own rotation in degrees, 0 when unrotated.
stage.paint      the local player's gradient url, or their colour.
stage.data       a frozen copy of the toy's data-* attributes, for reading
                 state such as data-num-faces.
stage.state      {}: scratch space, shared by the press's init → hold → down.
stage.hideToy()  hides the real toy until the stage ends (§3.3).
stage.show(which)  'before' | 'after' (down only): swaps which copy the pose
                 holds.
stage.end()      ends the stage now.
```

Toy scripts can't import modules, so the platform's helpers ride on the stage
too:

```
stage.setPose({ dx, dy, rot, s, flip, flipAxis })
                 sets the pose's transform about the toy's centre: offset
                 (dx, dy), rotation rot (deg), uniform scale s, and flip, a
                 scale along direction flipAxis (deg). viewBox units.
stage.px(n)      n screen px in viewBox units.
stage.ease       { out, in, inOut, back }: easing curves on 0..1.
stage.spring     delight_plop.js's landing: { releaseDeform(ms, d0),
                 releaseMs(), scaleFor(d) }.
stage.puff(opts) delight_puff.js's dust round the toy, in #delight-layer so
                 it outlives the stage.
stage.shadow()   a soft ellipse in stage.under, to move and fade.
```

All drawing happens in the **toy's own viewBox units**. The stage sits under a
transform that puts the toy's container and position back in place, using
`delight_plop.js`'s `relativeMatrix`. An author never needs to think about
canvas coordinates. The toy's own rotation lives on its `.tt_rotor`, inside
the copy, so the pose itself is screen-aligned: `direction` applies to it
as it is.

The copy keeps any `url(#…)` reference it had. Those references still resolve
against the real toy's `<defs>`, because id lookup covers the whole document,
and the real toy is still in the DOM (§3.3).

In `down`, the pose starts out showing **before**: a copy taken just before
the handler ran. `stage.show('after')` swaps in a copy of the toy as the
handler left it. A die tumbles showing its old face and lands on the new one.
At the end of the stage, the real toy reappears in the same state as the
`after` copy, so the swap leaves no visible seam.

**`direction`** and **`intensity`** describe the bowstring. Both can be
ignored: a function that declares only `(stage)` works the same.

- **`direction`** is the angle of the pull, from the action square to the
  pointer, in degrees from +x. It runs clockwise on screen, because SVG's y
  axis points down, and lies in -180..180. The launch direction is
  `direction + 180`. It is measured on screen, so the toy's own rotation is
  not taken out. Subtract `stage.rotation` to get it in the toy's viewBox
  units. When there is no pull, it is **45**: the direction from the toy's
  centre to its action square, i.e. a pull straight back from the toy. Authors never have to check for a missing angle. "No
  pull" means under half a screen px, the length below which the bowstring
  isn't drawn, and covers a pointer brought back to the square mid-hold.
- **`intensity`** is the length of the bowstring, in screen px, so it means
  the same at any zoom. It is not capped. `info.t` gives it normalised
  against `MAX_PULL`.

| Trigger | `direction`, `intensity` |
|---------|--------------------------|
| `init`, on pointerdown | `45`, `0` |
| `init`'s painter, every frame | the pull right now |
| `hold`, every frame | the pull right now |
| `down` after a charged or radial release | the pull at the moment of release |
| `down` after a tap, double-click, menu button, standing radial pick or group action | `45`, `0` |

`info` holds:

| Phase | `info` |
|-------|--------|
| init  | `{ key }`: the default action this press would fire |
| hold  | `{ key, heldMs, t, pick }`. `t` is `intensity` normalised 0..1 against `MAX_PULL`, and `pick` is the spoke key under the pointer, or null |
| down  | `{ key, how, charged, t, params }`. `how` is one of `'tap'`, `'charged'`, `'radial'`, `'dblclick'`, `'menu'`, `'group'` |

### 2.5 Return values and lifetime

`init` and `down` may return a **painter**:
`(ms, direction, intensity) => boolean`. `ms` is the time since the phase
started. The painter returns true to keep going. `init`'s painter gets the
live pull on every frame, because the player can start pulling before the
opening animation has finished. `down`'s painter gets the pull at release on
every frame. Both values can be ignored, as with the phase functions. Painters
run on `frames.js`, like the platform's own effects. Authors who prefer CSS or
the Web Animations API can start the animation on stage nodes and return
`(ms) => ms < DURATION`.

- If `down` returns nothing, the stage ends on the next frame.
- `hold` is already called once per frame, and its return value is ignored.
- If `init` returns a painter, it keeps running alongside `hold`. On each
  frame the painter runs first, then `hold`. The painter is for an opening
  animation that has to respond to an early pull. `hold` is for the steady
  state.
- **`down` is capped at `MAX_DOWN_MS`** (tunable, 2000 ms to start with). When
  the cap is reached, the stage ends wherever the animation has got to.

A worked example:

```js
'menu:Roll': {
  down: (stage, direction, intensity, { charged }) => {
    stage.hideToy()
    const ms = charged ? 450 + Math.min(intensity, 200) * 2 : 350
    const turns = charged ? 2 : 1
    const { cx, cy } = stage.box
    return (t) => {
      const u = Math.min(t / ms, 1)
      if (u >= 0.7 && !stage.state.landed) { stage.show('after'); stage.state.landed = true }
      const deg = 360 * turns * (1 - (1 - u) ** 3)
      stage.pose.setAttribute('transform', `rotate(${deg} ${cx} ${cy})`)
      return u < 1
    }
  },
},
```

Unlike menu handlers, animation functions may use timers, promises and the
Web Animations API. Everything they start must be finished before the stage
ends, because the stage's nodes are removed at that point.

---

## 3. Guarantees

These guarantees are the reason for the design. Each one belongs to the
platform. None of them relies on toy authors behaving well.

### 3.1 Never touches the doc

- **Nothing an animation produces is captured.** Stages live in
  `#delight-layer`, which no op layer observes. Phases run outside any
  envelope: `init` runs on pointerdown, before any gesture, and `down` runs
  after `runGesture` has returned.
- **No handle on the live toy.** Phases receive copies only. A copy has no
  ids, so an author's `this.$('#…')` habits can't reach the real element by
  accident.
- **A tripwire catches deliberate reach-arounds** (e.g.
  `document.querySelector`). Every synchronous call into a phase function or
  painter is wrapped in a `MutationObserver` on `#toys-layer`, and
  `takeRecords()` is checked as soon as the call returns. If there are any
  records:
  - a `console.error` names the toy type, context and phase;
  - that toy type's animations are disabled for the rest of the session;
  - the stage ends;
  - the toys layer is re-projected from the doc, which discards the stray
    write. The layer's projected-at marker has to be cleared first:
    `projectLayer` skips a layer already marked as showing the doc's tips.
  Writes that come from a timer the author started later escape the
  tripwire. Those are an authoring error, and `TOYS.md` will say so.
- **Not sent anywhere.** Nothing goes to awareness, `localStorage` or the
  network. The feature is local only, like every other `delight_*` effect.

### 3.2 Always recovers

A stage is the only state this feature has. Everything in it lives in memory,
in `#delight-layer`, or in one page `<style>`. That gives one teardown that
covers every way a stage can end:

1. remove the stage's `#delight-layer` nodes;
2. drop its hide rule;
3. forget it.

Teardown is instant, with no fade-out. Each of these triggers it:

| Event | Why |
|-------|-----|
| The painter finishes, or `MAX_DOWN_MS` is reached | Normal end |
| The press releases and no `down` follows within `RELEASE_SLACK_MS`, or the action throws | No `down` will come |
| A phase function or painter throws | The error is logged once per toy type; the action itself is unaffected, because `down` runs after it has committed |
| `toy:gone` for the toy, or the local player starts moving it | The copy would be stale |
| A new stage starts for the same toy | One stage per toy, so a rapid double-roll restarts instead of stacking |
| `visibilitychange` to hidden, or `pagehide` | Alt-tab, a minimised window, a mobile app switch |
| The delight module is re-initialised (table switch) | `init()` clears every stage |

- **Alt-tab.** `requestAnimationFrame` stops while the tab is hidden, so an
  animation can't be relied on to finish by itself. Tearing down on hide
  means the player comes back to the real toy.
- **Crash or reload.** There is nothing to recover. The hide rule lives in a
  `<style>` in `document.head`, not inside the table's `<svg>`, so it is not
  in Yjs and `Storage.buildExportSvg` never sees it. A reload starts from the
  doc, where the toy was never hidden.
- **Peers** never see a hidden toy, because they never run the local player's
  stage.

### 3.3 Hiding the real toy

`stage.hideToy()` adds a rule to the module's own stylesheet
(`#toy-animation-hide-rules`), keyed on `data-id`. This is the same approach
`delight_plop.js` takes with `#landing-hide-rules`:

```css
#toys-layer [data-id="tt-t-v1-a8f3d2"] { opacity: 0 }
```

It uses `opacity`, not `display: none` or `visibility: hidden`, for three
reasons:

- the toy can still be grabbed;
- `getBBox` keeps working;
- the copy's `url(#…)` references into the real toy's `<defs>` still render.

The toy element itself is never given a `style` or `class` attribute. Either
would be a doc mutation.

---

## 4. Platform wiring

- **`layer_toys.js`** gains `getAnimations(svgEl, key)`. It returns the
  resolved `{ init, hold, down }` for a toy and action key, following the
  rules in §2.2, and validates phase names along the way.
- **`delight_toy.js`** is a new entry in `DELIGHT_EFFECTS`. It owns the
  stages, the hide stylesheet, the tripwire and the teardown triggers in
  §3.2. It skips everything under `prefers-reduced-motion`, and the action is
  unaffected when it does.
- **New local signals** (`App.on`, through `_emit`):

  | Signal | Emitted from | Carries |
  |--------|--------------|---------|
  | `toy:action:press`   | `App.startBowstring`, once the bowstring has started | `{ pressId, id, namespace, key, pull }` |
  | `toy:action:release` | `App.endBowstring`, before the bowstring resolves | `{ pressId, direction, intensity }` |
  | `toy:action:before`  | `App.invokeToyMenuAction(s)`, before the handler | `{ pressId?, ids, namespace, key, how }` |
  | `toy:action:done`    | the same, after success | `{ pressId?, ids, namespace, key, how, charged, direction, intensity, params }` |
  | `toy:action:fail`    | the same, on throw | `{ pressId?, ids }` |

  `pull()` returns the live `{ direction, intensity, t, pick }`, read from
  `getBowstringState()`, the way `toy:add:press` carries `preview()`.
  `toy:action:before` is the only signal that has to be handled synchronously.
  It is the last moment a **before** copy can be taken. The copy is made only
  when the toy resolves a `down` for that key.
- **`how` is threaded through.** `invokeToyMenuAction` gets an options
  argument for `how` and `pressId`. Its callers (`fireBowstring`,
  `objectDoubleClick`, the pill, `fireGroupAction`) pass their own values.
- **`hold` reads `getBowstringState()`**, which gains `pick` and
  `direction`. Its existing `pull` is passed as `intensity`. `hold` is driven
  by `delight_toy.js`'s own painter, not by pointermove, so it keeps running
  while the pointer is still.
- **The bowstring fires at release.** `endBowstring` calls
  `App.fireBowstring` as the pointer comes up, for a charged release and a
  radial pick alike, and the snap-back plays on alongside. `fireBowstring`
  gains `direction`, the pull's angle at release.
- **Two copies of the toy step aside** while a toy animates its own press:
  the bowstring's skewing toy echo (`.toy-delight`) and `overlay.js`'s charge
  clone (`.bowstring-charge-clone`), which would otherwise show the toy at
  rest. A class on the canvas while such a press is live hides both. The ring
  echoes, string, handle, charge ring and sparks stay.
- **Stages draw under the bowstring.** A stage's root is inserted first in
  `#delight-layer`, so the handle, string and radial menu stay on top.

---

## 5. Testing

Unit tests (`vitest`):

- `direction` and `intensity` for pulls in each quadrant, at two zooms, and
  `45`/`0` at pointerdown and for every trigger that has no pull;
- `init`'s painter sees the live pull while it is still running;
- context resolution: specificity, falling back phase by phase, namespace
  ties, unknown phase names;
- the stage lifecycle on a fake clock (`frames.stopAll`): painter end, the
  `MAX_DOWN_MS` cap, release with no `down`, and an exception in each phase;
- every teardown trigger in §3.2, `visibilitychange` included, each one
  asserting that the hide rule is gone and `#delight-layer` is empty;
- the tripwire: a phase that writes to `#toys-layer` is detected, disables
  the toy type, and the toys layer matches the doc again afterwards.

e2e (`bin/test_e2e.sandbox.sh`), using a fixture toy whose `down` holds for
a known time:

- a tap and a double-click each run `down`. The real toy is at opacity 0
  during it and visible afterwards.
- the op count and the doc's serialized toy are identical with and without
  `animations` defined;
- a hidden-visibility event mid-animation brings the toy back at once;
- a reload mid-animation shows the toy, and an export mid-animation contains
  no delight nodes and no hide rule.

---

## 6. Commit plan

Each commit lands on its own, with tests green:

1. `layer_toys.js`: `getAnimations` and its validation, with unit tests.
2. `delight_toy.js`: stages, phases, guarantees and the tripwire, driven by
   the `toy:action:*` signals, with unit tests.
3. Wiring: the signals and `how` in `app.js`; the bowstring firing at
   release, its press and release signals, and the copies stepping aside.
   e2e tests.
4. First consumers: the dice and the card (§7).
5. A new "Animations" section in `TOYS.md`.

---

## 7. Chosen animations

Settled in the playground (`tests/dev/toy_animation_candidates.js` holds the
tuner's copies):

- **d6 and polyhedron: Lean and tumble.** Pressing dips the die; pulling
  leans it along the string, with a wobble. From 85% of the bowstring's full
  pull the number wobbles on its own, and from 95% a turbulence filter
  distorts the die. Release tumbles it home, the face changes early, and it
  lands with plop's squash and a puff. Values: press dip 0.9 over 90 ms;
  lean 55 px, reached at 400 px of pull; wobble 5° at 7 Hz; 1 turn; tumble
  240 ms plus 3 ms per px of pull; hop 0.4; face changes at 15%; squash
  0.15; text wobble 8°, 1 px, 9.5 Hz; turbulence 4 px of fractal noise,
  frequency 0.05, 5 octaves, still, drifting at 0.6 Hz.
- **Poker card: Lift and flip along the throw.** Pressing lifts the card, its
  shadow growing; pulling tilts it along the string. Release flips it along
  the launch direction, lifting as it turns. Values: lift 0.06 over 140 ms;
  tilt 0.18 at 200 px; flip 320 ms plus 0.6 ms per px; lift during flip
  0.12; shadow offset 30 px per unit of lift.

## 8. Open questions

- **Peers.** Should a peer see the tumble? Remote `down` could be driven by an
  incoming op whose gesture is `menu:<ns>.<key>`, and remote `init`/`hold` by
  the existing `bowstring` awareness field. Remote **before** copies would
  need a hook just before projection. Out of scope here; local only to
  start.
- **More contexts.** `'dblclick'` (keyed on how the action was triggered) or
  `'event:die_roll'` (keyed on `eventName`, so one tumble covers every die
  type). Both fit the resolution rules without changing them.
- **Nested handler calls.** Should a tray's `Roll All` give each contained die
  its own `down`? That needs a platform-mediated way for one toy to call
  another's action, rather than calling `entry.handler` directly.
- **Bowstring on blur.** The bowstring has no cancel of its own. If the window
  loses focus mid-pull, the stage tears down (§3.2), but the bowstring
  gesture keeps whatever behaviour it has today.
- **Concurrency cap.** A group action on 40 dice starts 40 stages. A cap
  (beyond it, no animation) may be needed.
