/**
 * deck.js — shared helper namespace for card decks (poker_deck,
 * created_deck).
 *
 * A deck is a literal collection of cards, ordered, so the last is the top
 * card. Its markup provides .tt_contents, .deck_name_label (with
 * .text_deck_name_label > .tspan_deck_name) and .deck_summary (with
 * .tspan_count). None of the platform's hook names are defined here, so
 * the platform never calls this namespace on its own; each deck toy calls
 * it from its own hooks.
 */
var deck = {

  // Each card sits CARD_STEP_Y higher and CARD_STEP_X further left than the
  // one below it, so the deck visually shows its thickness
  CARD_STEP_X: 0.2,
  CARD_STEP_Y: 0.5,
  // A small deck still shows its thickness: its cards spread over at least
  // MIN_RISE, but no card steps more than MAX_STEP_Y.
  MIN_RISE: 12,
  MAX_STEP_Y: 3,
  CARD_WIDTH:  100,
  CARD_HEIGHT: 150,

  // The deck-name label's text is 8px monospace, about 0.6em per character.
  // Past LABEL_MAX it is squeezed to fit the pill.
  LABEL_ADVANCE: 4.8,
  LABEL_MAX: 62,

  show_count: function(elem) {
    return elem.querySelector('.deck_summary')?.getAttribute('display') !== 'none'
  },

  set_show_count: function(elem, show) {
    const summary = elem.querySelector('.deck_summary')
    if (!summary) return
    if (show) summary.removeAttribute('display')
    else      summary.setAttribute('display', 'none')
  },

  show_deck_name: function(elem) {
    return elem.querySelector('.deck_name_label')?.getAttribute('display') !== 'none'
  },

  set_show_deck_name: function(elem, show) {
    const label = elem.querySelector('.deck_name_label')
    if (!label) return
    if (show) label.removeAttribute('display')
    else      label.setAttribute('display', 'none')
  },

  // The label's tspan is the deck name; cards dealt from or taken into the
  // deck carry it in data-home-deck.
  deck_name: function(elem) {
    return elem.querySelector('.tspan_deck_name')?.textContent ?? ''
  },

  set_deck_name: function(elem, deckName) {
    const tspan = elem.querySelector('.tspan_deck_name')
    if (tspan && tspan.textContent !== deckName) tspan.textContent = deckName
    deck.fit_label(elem)
  },

  // Squeezes the label's text into the pill only when it would overflow.
  // Counts characters rather than measuring, so the result is plain
  // attributes in the file.
  fit_label: function(elem) {
    const text = elem.querySelector('.text_deck_name_label')
    if (!text) return
    const width = [...text.textContent].length * deck.LABEL_ADVANCE
    if (width > deck.LABEL_MAX) {
      deck.set(text, 'textLength', deck.LABEL_MAX)
      deck.set(text, 'lengthAdjust', 'spacingAndGlyphs')
    } else {
      text.removeAttribute('textLength')
      text.removeAttribute('lengthAdjust')
    }
  },

  // The Edit-panel toggles every deck has, for its editableFields.
  editable_fields: function(elem) {
    return {
      values: {
        show_count: deck.show_count(elem),
        show_deck_name: deck.show_deck_name(elem),
      },
      types: {
        show_count: { kind: 'bool', show: ['edit'] },
        show_deck_name: { kind: 'bool', show: ['edit'] },
      },
    }
  },

  // The applyEdit counterpart of editable_fields; the name is the caller's.
  apply_toggles: function(elem, editData) {
    if (editData.show_count !== undefined) deck.set_show_count(elem, !!editData.show_count)
    if (editData.show_deck_name !== undefined) deck.set_show_deck_name(elem, !!editData.show_deck_name)
  },

  // What a deck's contents_change_handler does.
  refresh: function(elem) {
    deck.ingest_all(elem)
    deck.arrange_all(elem)
    const tspan = elem.querySelector('.tspan_count')
    if (tspan) tspan.textContent = String(deck.cards(elem).length)
    deck.fit(elem)
  },

  // New cards might have been added.  The deck enforces certain properties
  // of its members: face down, unrotated, home-deck, and no data-above or
  // data-below attributes.
  // Preserve anything else -- this card may have been mutated in other
  // ways by the user.
  ingest_all: function(elem) {
    const deckName = deck.deck_name(elem)
    deck.cards(elem).filter(card => card.matches('.toy')).forEach(toy => {
      if (!toy.querySelector('.card_front + .card_back')) {
        globalThis[toy.getAttribute('data-toy-type')]?.flip_card_to_back?.(toy)
      }
      if (parseFloat(toy.getAttribute('data-rotate'))) {
        toy.setAttribute('data-rotate', '0')
        toy.removeAttribute('transform')
        // Rotation is drawn on the card's own .tt_rotor.
        toy.querySelector(':scope > svg > .tt_rotor')?.removeAttribute('transform')
      }
      deck.set(toy, 'data-above', '')
      deck.set(toy, 'data-below', '')
      if (deckName) deck.set(toy, 'data-home-deck', deckName)
    })
  },

  set: function(el, name, value) {
    if (el.getAttribute(name) !== String(value)) el.setAttribute(name, String(value))
  },

  // Rounds away float noise (0.2 * 3), so attributes read cleanly.
  round: function(v) {
    return Math.round(v * 100) / 100
  },

  svg_of: function(card) {
    return card.matches('svg') ? card : card.querySelector(':scope > svg')
  },

  // How far each card of an n-card deck sits up and to the left of the one
  // below it.
  step: function(n) {
    const { CARD_STEP_X, CARD_STEP_Y, MIN_RISE, MAX_STEP_Y } = deck
    if (n < 2) return { x: CARD_STEP_X, y: CARD_STEP_Y }
    const y = Math.min(MAX_STEP_Y, Math.max(CARD_STEP_Y, MIN_RISE / (n - 1)))
    return { x: y * CARD_STEP_X / CARD_STEP_Y, y }
  },

  arrange_all: function(elem) {
    const { round, svg_of } = deck
    const cards = deck.cards(elem)
    const step = deck.step(cards.length)
    cards.forEach((card, i) => {
      const svg = svg_of(card)
      if (!svg) return
      deck.set(svg, 'x', i === 0 ? 0 : round(-step.x * i))
      deck.set(svg, 'y', i === 0 ? 0 : round(-step.y * i))
    })
  },

  // The largest card's width and height; a poker card's for an empty deck.
  card_size: function(elem) {
    let width = 0, height = 0
    for (const card of deck.cards(elem)) {
      const svg = deck.svg_of(card)
      width  = Math.max(width,  parseFloat(svg?.getAttribute('width'))  || 0)
      height = Math.max(height, parseFloat(svg?.getAttribute('height')) || 0)
    }
    return { width: width || deck.CARD_WIDTH, height: height || deck.CARD_HEIGHT }
  },

  // The label and count are drawn for a poker-sized card, at the bottom left
  // and bottom right; for another size they move to its corners, and the
  // .deck_outline drawn under the cards takes its size.
  _place_corners: function(elem, width, height) {
    const dx = deck.round(width - deck.CARD_WIDTH)
    const dy = deck.round(height - deck.CARD_HEIGHT)
    const place = (el, x, y) => {
      if (!el) return
      if (x || y) deck.set(el, 'transform', `translate(${x} ${y})`)
      else el.removeAttribute('transform')
    }
    place(elem.querySelector(':scope > svg > .deck_name_label'), 0, dy)
    place(elem.querySelector(':scope > svg > .deck_summary'), dx, dy)
    const outline = elem.querySelector(':scope > svg .deck_outline')
    if (outline) {
      deck.set(outline, 'width', width)
      deck.set(outline, 'height', height)
    }
  },

  // The deck's <svg> is exactly big enough for its stack of cards.
  // The bottom and right edges are fixed, and it grows and shrinks up and
  // to the left as cards come and go.
  fit: function(elem) {
    const outerSvg = elem.querySelector(':scope > svg')
    if (!outerSvg) return
    const { round } = deck
    const { width: CARD_WIDTH, height: CARD_HEIGHT } = deck.card_size(elem)
    deck._place_corners(elem, CARD_WIDTH, CARD_HEIGHT)
    const n = deck.cards(elem).length
    const step = deck.step(n)
    const extra = Math.max(0, n - 1)
    const lean = round(step.x * extra)
    const rise = round(step.y * extra)
    const width = round(CARD_WIDTH + lean)
    const height = round(CARD_HEIGHT + rise)
    const right = (parseFloat(outerSvg.getAttribute('x')) || 0)
                + (parseFloat(outerSvg.getAttribute('width')) || 0)
    const bottom = (parseFloat(outerSvg.getAttribute('y')) || 0)
                 + (parseFloat(outerSvg.getAttribute('height')) || 0)
    deck.set(outerSvg, 'x', round(right - width))
    deck.set(outerSvg, 'y', round(bottom - height))
    deck.set(outerSvg, 'width', width)
    deck.set(outerSvg, 'height', height)
    deck.set(outerSvg, 'viewBox', `${-lean} ${-rise} ${width} ${height}`)
  },

  // Primordial <svg class="card">s, and the card toys the deck's
  // data-tt-matches lets in; this keeps a hand-edited file's strangers from
  // being treated as cards.
  cards: function(elem) {
    const group = elem.querySelector('.tt_contents')
    if (!group) return []
    const matches = group.getAttribute('data-tt-matches') || '.card'
    const isCard = (toy) => {
      const svg = toy.querySelector(':scope > svg')
      try { return !!svg && (toy.matches(matches) || svg.matches(matches)) } catch { return false }
    }
    return [...group.children].filter(child =>
      child.matches('svg.card') || (child.matches('.toy') && isCard(child)))
  },

  bounding_box: function(elem) {
    const svg = elem.querySelector(':scope > svg')
    return {
      x: parseFloat(svg?.getAttribute('x'))      || 0,
      y: parseFloat(svg?.getAttribute('y'))      || 0,
      w: parseFloat(svg?.getAttribute('width'))  || 0,
      h: parseFloat(svg?.getAttribute('height')) || 0,
    }
  },

  draw: function(elem, num) {
    const cards = deck.cards(elem)
    const { x, y, w, h } = deck.bounding_box(elem)
    const color = elem.getAttribute('data-color') || undefined
    const count = Math.min(num, cards.length)
    const cardHeight = deck.card_size(elem).height
    for (let i = 0; i < count; i++) {
      const card = cards.pop()
      const cx = x + w + 60 + 20 * i
      const cy = y + h - cardHeight / 2

      // Two possibilities - the card is already a toy (it's been a standalone
      // toy on the table already) or it's just a primordial <svg class="card">
      // that hasn't been initialized
      if (card.matches('.toy')) {
        deck.event(
          'toy:reparent',
          { id: card.getAttribute('data-id'), containerId: null }
        )
        const svg = deck.svg_of(card)
        const cw = parseFloat(svg.getAttribute('width'))  || deck.CARD_WIDTH
        const ch = parseFloat(svg.getAttribute('height')) || deck.CARD_HEIGHT
        svg.setAttribute('x', String(cx - cw / 2))
        svg.setAttribute('y', String(cy - ch / 2))
      } else {
        deck.event('toy:add', {
          toyType: 'single_poker_card',
          x: cx,
          y: cy,
          color,
          initArgs: {
            suit: Number(card.getAttribute('data-suit')),
            rank: Number(card.getAttribute('data-rank')),
            deck: deck.deck_name(elem) || undefined,
            topSide: '.card_back',
          },
        })
        card.remove()
      }
    }
  },

  // Fisher-Yates https://en.wikipedia.org/wiki/Fisher%E2%80%93Yates_shuffle
  // over the cards, then re-append them in the new order.
  shuffle: function(elem) {
    const cards = deck.cards(elem)
    for (let i = 0; i < cards.length - 1; i++) {
      const j = i + Math.floor(Math.random() * (cards.length - i))
      ;[cards[i], cards[j]] = [cards[j], cards[i]]
    }
    const group = elem.querySelector('.tt_contents')
    cards.forEach(card => group.appendChild(card))
    deck.arrange_all(elem)
  },

  // The card side, for a card toy that loads deck.js beside its own script.

  // Every deck on the table named for this card's data-home-deck that takes
  // its type of card. Each kind of deck marks its root <svg> with card_deck.
  home_decks: function(card) {
    const deckName = card.getAttribute('data-home-deck')
    if (!deckName) return []
    const svgs = card.closest('#toys-layer')?.querySelectorAll('.toy > svg.card_deck') ?? []
    return [...svgs].map(svg => svg.parentNode).filter(d => {
      if (d.querySelector(`.${d.getAttribute('data-id')}__tt_name`)?.textContent !== deckName) return false
      const matches = d.querySelector(':scope > svg > .tt_contents')?.getAttribute('data-tt-matches')
      try { return !matches || card.matches(matches) || !!card.querySelector(`:scope > svg`)?.matches(matches) }
      catch { return false }
    })
  },

  // Offered to any card with a home deck name, whether or not exactly one
  // such deck is on the table, so return_card can say why it can't.
  return_applicable: function(card) {
    return !!card.getAttribute('data-home-deck')
  },

  // The card moves into its home deck's contents as the toy it is. The deck
  // turns it face down and seats it; nothing else about the card changes.
  // Distinct from deleting the card, which discards it. With no deck of
  // that name, or more than one, the card stays put.
  return_card: function(card) {
    const decks = deck.home_decks(card)
    const deckName = card.getAttribute('data-home-deck')
    if (decks.length > 1) {
      deck.event('error', { msg: `Multiple "${deckName}" decks, consolidate first` })
      return
    }
    if (!decks.length) {
      deck.event('error', { msg: `No "${deckName}" deck found` })
      return
    }
    deck.event('toy:reparent', {
      id: card.getAttribute('data-id'),
      containerId: decks[0].getAttribute('data-id'),
    })
  },

  event: function(evName, args) {
    const detail = { ...args, retval: {} };
    document.dispatchEvent(new CustomEvent(evName, { detail }));
    if (detail.error) throw new Error(detail.error);
    return detail.retval;
  },

}
