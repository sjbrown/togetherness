/**
 * card.js — shared helper namespace for card toys (single_poker_card,
 * note_card).
 *
 * A card has a .card_front and a .card_back under its <svg>'s .tt_rotor;
 * whichever is drawn last is on top. It stacks on other cards through
 * data-above/data-below, and may carry the name of its home deck in
 * data-home-deck. None of the platform's hook names are defined here, so
 * the platform never calls this namespace on its own; each card toy calls
 * it from its own hooks.
 */
var card = {

  flip_card_to_front: function(cardEl) {
    const back = cardEl.querySelector('.card_back')
    const front = cardEl.querySelector('.card_front')
    back.parentNode.insertBefore(back, front)
  },

  flip_card_to_back: function(cardEl) {
    const back = cardEl.querySelector('.card_back')
    const front = cardEl.querySelector('.card_front')
    back.parentNode.insertBefore(front, back)
  },

  flip_card: function(cardEl) {
    // find the back iff it's after (above) the front
    if (cardEl.querySelector('.card_front + .card_back')) {
      card.flip_card_to_front(cardEl)
    } else {
      card.flip_card_to_back(cardEl)
    }
  },

  // Puts the face matching selector on top: '.card_front' for face up,
  // '.card_back' for face down. Throws if it matches neither face.
  set_top_side: function(cardEl, selector) {
    const faces = [...cardEl.querySelectorAll(
      ':scope > svg > .tt_rotor > .card_front, :scope > svg > .tt_rotor > .card_back'
    )]
    const top = faces.find(face => face.matches(selector))
    if (!top) {
      const toyType = cardEl.getAttribute('data-toy-type') ?? 'card'
      throw new Error(`[${toyType}] topSide ${selector} matches neither face`)
    }
    const other = faces.find(face => face !== top)
    if (top.previousElementSibling !== other) other.after(top)
  },

  // Walk a data-above/data-below chain starting at elem, collecting the
  // card ids found along the way (nearest neighbor first).
  chain: function(elem, attr) {
    const layer = elem.closest('#toys-layer')
    const ids = []
    let nextId = elem.getAttribute(attr)
    while (nextId && !ids.includes(nextId)) {
      const nextEl = layer?.querySelector(`[data-id="${nextId}"]`)
      if (!nextEl || nextEl.parentNode !== layer) break
      ids.push(nextId)
      nextId = nextEl.getAttribute(attr)
    }
    return ids
  },

  // Only cards lying directly on the table stack; one already inside a
  // pile (or any other container) has no neighbors of its own.
  pile_applicable: function(elem) {
    if (elem.parentNode !== elem.closest('#toys-layer')) return false
    return card.chain(elem, 'data-above').length > 0
        || card.chain(elem, 'data-below').length > 0
  },

  // Gathers the cards stacked with elem (bottom to top) into a poker_card_pile
  // placed where the bottom card lies.
  pile: function(elem) {
    const layer = elem.closest('#toys-layer')
    // data-above walks toward the base of the pile; data-below walks
    // toward the most recently placed (top) card.
    const ids = [
      ...card.chain(elem, 'data-above').reverse(),
      elem.getAttribute('data-id'),
      ...card.chain(elem, 'data-below'),
    ]
    const bottomEl = layer.querySelector(`[data-id="${ids[0]}"]`) ?? elem
    const { x, y } = card.anchor_of(bottomEl)
    card.event('toy:add', { toyType: 'poker_card_pile', x, y, initArgs: ids })
  },

  // Centre point of a placed toy, in its layer's coordinate space.
  anchor_of: function(toyEl) {
    const svg = toyEl.querySelector(':scope > svg')
    const x = parseFloat(svg?.getAttribute('x')) || 0
    const y = parseFloat(svg?.getAttribute('y')) || 0
    const w = parseFloat(svg?.getAttribute('width')) || 0
    const h = parseFloat(svg?.getAttribute('height')) || 0
    return { x: x + w / 2, y: y + h / 2 }
  },

  // Every deck on the table named for this card's data-home-deck that takes
  // its type of card. Each kind of deck marks its root <svg> with card_deck.
  home_decks: function(cardEl) {
    const deckName = cardEl.getAttribute('data-home-deck')
    if (!deckName) return []
    const svgs = cardEl.closest('#toys-layer')?.querySelectorAll('.toy > svg.card_deck') ?? []
    return [...svgs].map(svg => svg.parentNode).filter(d => {
      if (d.querySelector(`.${d.getAttribute('data-id')}__tt_name`)?.textContent !== deckName) return false
      const matches = d.querySelector(':scope > svg > .tt_contents')?.getAttribute('data-tt-matches')
      try { return !matches || cardEl.matches(matches) || !!cardEl.querySelector(':scope > svg')?.matches(matches) }
      catch { return false }
    })
  },

  // Offered to any card with a home deck name, whether or not exactly one
  // such deck is on the table, so return_to_deck can say why it can't.
  return_applicable: function(cardEl) {
    return !!cardEl.getAttribute('data-home-deck')
  },

  // The card moves into its home deck's contents as the toy it is. The deck
  // turns it face down and seats it; nothing else about the card changes.
  // Distinct from deleting the card, which discards it. With no deck of
  // that name, or more than one, the card stays put.
  return_to_deck: function(cardEl) {
    const decks = card.home_decks(cardEl)
    const deckName = cardEl.getAttribute('data-home-deck')
    if (decks.length > 1) {
      card.event('error', { msg: `Multiple "${deckName}" decks, consolidate first` })
      return
    }
    if (!decks.length) {
      card.event('error', { msg: `No "${deckName}" deck found` })
      return
    }
    card.event('toy:reparent', {
      id: cardEl.getAttribute('data-id'),
      containerId: decks[0].getAttribute('data-id'),
    })
  },

  // What a card's on_position_* callbacks record: the card stacked on it
  // (data-below) and the card it rests on (data-above).
  occupied: function(elem, movingId) {
    elem.setAttribute('data-below', movingId)
  },

  vacated: function(elem) {
    elem.setAttribute('data-below', '')
  },

  arrived: function(elem, ownerId) {
    elem.setAttribute('data-above', ownerId)
  },

  departed: function(elem) {
    elem.setAttribute('data-above', '')
  },

  event: function(evName, args) {
    const detail = { ...args, retval: {} };
    document.dispatchEvent(new CustomEvent(evName, { detail }));
    if (detail.error) throw new Error(detail.error);
    return detail.retval;
  },

  // Lift and flip along the throw: a card's delight animations
  // (TOY_ANIMATIONS.md). A card type takes them with
  // `get animations() { return globalThis.card?.lift_and_flip }`.
  // Pressing lifts the card, its shadow growing; pulling tilts it along the
  // string. Release flips it along the launch direction, lifting as it
  // turns. Lengths are screen px.
  LIFT_AND_FLIP: {
    lift: 0.06, liftMs: 140, tilt: 0.18, tiltAt: 200,
    flipMs: 320, msPerPx: 0.6, flipLift: 0.12, shadowPx: 30,
  },

  lift_and_flip: {
    '*': {
      init: function(stage) {
        const P = card.LIFT_AND_FLIP;
        stage.hideToy();
        Object.assign(stage.state, { s: 1, flip: 1, flipAxis: 0 });
        return function(ms, direction, intensity) {
          stage.state.s = 1 + P.lift * stage.ease.back(Math.min(1, ms / P.liftMs));
          card._tilt(stage, direction, intensity);
          return ms < P.liftMs;
        };
      },
      hold: function(stage, direction, intensity) {
        card._tilt(stage, direction, intensity);
      },
    },
    'menu:Flip': {
      down: function(stage, direction, intensity) {
        const P = card.LIFT_AND_FLIP;
        stage.hideToy();
        const from = { s: 1, flip: 1, ...stage.state };
        const ms = P.flipMs + intensity * P.msPerPx;
        // The card squashes along the launch as it turns over.
        const axis = direction + 180;
        return function(t) {
          const u = Math.min(1, t / ms);
          if (u >= 0.5) stage.show('after');
          const s = from.s + (1 - from.s) * stage.ease.inOut(u) + P.flipLift * Math.sin(Math.PI * u);
          const flip = Math.max(0.02, Math.abs(Math.cos(Math.PI * u))) * (u < 0.5 ? from.flip : 1);
          stage.setPose({ s, flipAxis: axis, flip });
          card._shadow(stage, s);
          return u < 1;
        };
      },
    },
  },

  // Tilts the card along the pull, squashing it more the harder the pull.
  _tilt: function(stage, direction, intensity) {
    const P = card.LIFT_AND_FLIP;
    stage.state.flipAxis = direction;
    stage.state.flip = 1 - P.tilt * Math.min(1, intensity / P.tiltAt);
    stage.setPose(stage.state);
    card._shadow(stage, stage.state.s);
  },

  // The shadow drops away and darkens as the card lifts (s above 1).
  _shadow: function(stage, s) {
    const P = card.LIFT_AND_FLIP;
    stage.state.shadow ??= stage.shadow();
    const lift = Math.max(0, s - 1), off = stage.px(P.shadowPx) * lift;
    stage.state.shadow.setAttribute('transform', `translate(${off * 0.6} ${off})`);
    stage.state.shadow.setAttribute('opacity', Math.min(0.45, lift * 3));
  },

}
