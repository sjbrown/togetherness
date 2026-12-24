// @vitest-environment jsdom
import * as fs from 'fs'
import * as path from 'path'
import { fileURLToPath } from 'url'
import * as Y from 'yjs'
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest'
import { ensureLayerId } from '../../src/op_layers.js'
import {
  TOYS_LAYER, addToyEl, activateLayerToyScripts, reparentEl, deleteEl,
  findEl, getMenuActions, getRadialItems, invokeMenuAction, applyRotate, acceptsToy, runInitializers, getEditFields, editEl, toolInitArgs,
  findDropTarget, runGesture, getLandingPosition, cloneToyAt,
  _clearSvgTextCache, _resetToyScriptState,
} from '../../src/layer_toys.js'
import { toyTypeDef, paletteTools } from '../../src/toy_registry.js'
import { paramDefaults } from '../../src/tools-schema.js'

const SVG_NS  = 'http://www.w3.org/2000/svg'
const TABLE   = 'test-table'
const AUTHOR  = 'tester'
const __dir   = path.dirname(fileURLToPath(import.meta.url))
const TOY_DIR = path.resolve(__dir, '../../src/toy')

const read = (f) => fs.readFileSync(path.join(TOY_DIR, f), 'utf8')
const DECK_SVG = read('poker_deck.svg')
const CARD_SVG = read('single_poker_card.svg')
const PILE_SVG = read('poker_card_pile.svg')
const CREATED_SVG = read('created_deck.svg')
const CONTAINER_JS = read('js/container.js')
const DECK_JS = read('js/deck.js')
const CARD_JS = read('js/card.js')
const CHIP_SVG = read('chip.svg')
const NOTE_SVG = read('note_card.svg')
const BAG_SVG = read('bag.svg')

function freshLayer() {
  const layerEl = document.createElementNS(SVG_NS, 'g')
  layerEl.id = 'toys-layer'
  ensureLayerId(layerEl, TOYS_LAYER)
  return layerEl
}

// The platform side of the toy:* events the deck, card and pile fire.
// toy:add places and initializes the toy at once, as the app does once its
// template has loaded.
let removeListeners, ydocRef
function wirePlatform(ydoc, layerEl) {
  removeListeners?.forEach(off => off())
  ydocRef = ydoc
  let n = 0
  const on = (name, fn) => {
    document.addEventListener(name, fn)
    return () => document.removeEventListener(name, fn)
  }
  removeListeners = [
    on('toy:add', (e) => {
      const { toyType, x, y, color, initArgs } = e.detail
      const svg = { single_poker_card: CARD_SVG, poker_card_pile: PILE_SVG, created_deck: CREATED_SVG, note_card: NOTE_SVG }[toyType]
      const toyEl = addToyEl(ydoc, layerEl, { id: `new${n++}`, toyType, x, y, color }, svg)
      runInitializers(toyEl, toyType, initArgs)
    }),
    on('toy:delete', (e) => { deleteEl(layerEl, e.detail.id) }),
    on('toy:reparent', (e) => { reparentEl(layerEl, e.detail.id, e.detail.containerId) }),
  ]
}

beforeEach(() => {
  _clearSvgTextCache()
  _resetToyScriptState()
  for (const ns of ['poker_deck', 'created_deck', 'note_card', 'deck', 'card', 'single_poker_card', 'poker_card_pile', 'container']) delete globalThis[ns]
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    if (url === 'toy/poker_deck.svg')        return { ok: true, text: async () => DECK_SVG }
    if (url === 'toy/single_poker_card.svg') return { ok: true, text: async () => CARD_SVG }
    if (url === 'toy/poker_card_pile.svg')         return { ok: true, text: async () => PILE_SVG }
    if (url === 'toy/js/container.js')       return { ok: true, text: async () => CONTAINER_JS }
    if (url === 'toy/js/deck.js')            return { ok: true, text: async () => DECK_JS }
    if (url === 'toy/js/card.js')            return { ok: true, text: async () => CARD_JS }
    if (url === 'toy/created_deck.svg')      return { ok: true, text: async () => CREATED_SVG }
    if (url === 'toy/note_card.svg')         return { ok: true, text: async () => NOTE_SVG }
    throw new Error(`unexpected fetch: ${url}`)
  }))
})
afterEach(() => {
  removeListeners?.forEach(off => off())
  vi.unstubAllGlobals()
})

async function table() {
  const ydoc = new Y.Doc()
  const layerEl = freshLayer()
  wirePlatform(ydoc, layerEl)
  const place = (id, toyType, svg, x = 100, y = 100) =>
    addToyEl(ydoc, layerEl, { id, toyType, x, y, color: '#fa2020' }, svg)
  place('seed', 'single_poker_card', CARD_SVG)
  const decks = [place('deck1', 'poker_deck', DECK_SVG, 100), place('deck2', 'poker_deck', DECK_SVG, 400)]
  place('pile1', 'poker_card_pile', PILE_SVG, 700, 100)
  activateLayerToyScripts(ydoc, layerEl)
  await new Promise(r => setTimeout(r, 0))
  deleteEl(layerEl, 'seed')
  // Each deck's deck name is its data-id, so the two decks are told apart.
  decks.forEach(el => runInitializers(el, 'poker_deck', { name: el.getAttribute('data-id') }))
  return { ydoc, layerEl, place }
}

// A card made for no deck, lying on the table.
function loose(place, id, suit, rank) {
  const placed = place(id, 'single_poker_card', CARD_SVG)
  const el = placed.toyEl ?? placed
  runInitializers(el, 'single_poker_card', { suit, rank })
  return el
}

// The deck's own nested cards, bottom to top, as "suit.rank".
// Everything in a deck, bottom to top: its nested cards and any card toys.
const inDeck = (layerEl, deckId) =>
  [...layerEl.querySelectorAll(
    `[data-id="${deckId}"] > svg > .tt_contents > svg.card, ` +
    `[data-id="${deckId}"] > svg > .tt_contents > .toy[data-toy-type="single_poker_card"]`)]
const keyOf = (el) => el.matches('svg')
  ? `${el.getAttribute('data-suit')}.${el.getAttribute('data-rank')}`
  : `${el.dataset.suit}.${el.dataset.rank}`
const svgOfCard = (el) => (el.matches('svg') ? el : el.querySelector(':scope > svg'))
const order = (layerEl, deckId) => inDeck(layerEl, deckId).map(keyOf)
const toysIn = (layerEl, deckId) => inDeck(layerEl, deckId).filter(c => c.matches('.toy'))
const onTable = (layerEl) => [...layerEl.querySelectorAll(':scope > [data-toy-type="single_poker_card"]')]
const key = (el) => `${el.dataset.suit}.${el.dataset.rank}`
const labels = (el) => getMenuActions(el).map(a => a.label)
const draw = (t, deckId, params) =>
  invokeMenuAction(t.ydoc, t.layerEl, findEl(t.layerEl, deckId), 'poker_deck', 'Draw', undefined, AUTHOR, TABLE, params)
const shuffleDeck = (t, deckId) =>
  invokeMenuAction(t.ydoc, t.layerEl, findEl(t.layerEl, deckId), 'poker_deck', 'Shuffle', undefined, AUTHOR, TABLE)
const giveBack = (t, card) =>
  invokeMenuAction(t.ydoc, t.layerEl, card, 'single_poker_card', 'Return to deck', undefined, AUTHOR, TABLE)

describe('registration', () => {
  test('the deck is a palette tool and the pile a placeable toy type', () => {
    expect(toyTypeDef('poker_deck').file).toBe('poker_deck.svg')
    expect(toyTypeDef('poker_card_pile').file).toBe('poker_card_pile.svg')
  })
})

describe('poker_deck', () => {
  test('the file itself holds 52 distinct nested <svg> cards, in the deck\'s contents, backs up', async () => {
    const { layerEl } = await table()
    const cards = inDeck(layerEl, 'deck1')
    expect(cards).toHaveLength(52)
    expect(new Set(order(layerEl, 'deck1')).size).toBe(52)
    expect(cards.every(c => c.querySelector('.card_front + .card_back'))).toBe(true)
    expect(layerEl.querySelectorAll('[data-toy-type="single_poker_card"]')).toHaveLength(0)
    expect(labels(findEl(layerEl, 'deck1'))).toEqual(['Draw (52)', 'Shuffle'])
  })

  test("the deck's colour reaches every card's back through the shared filter", async () => {
    const { layerEl } = await table()
    const deck = findEl(layerEl, 'deck1')
    const filterId = deck.querySelector('filter.tt_color_filter').id
    const backs = deck.querySelectorAll('.tt_contents svg.card .card_back .tt_colored')
    expect(backs).toHaveLength(52)
    expect([...backs].every(b => b.getAttribute('filter') === `url(#${filterId})`)).toBe(true)
  })

  test('placing a deck does not fire any toy:add', async () => {
    const adds = vi.fn()
    document.addEventListener('toy:add', adds)
    try { await table() } finally { document.removeEventListener('toy:add', adds) }
    expect(adds).not.toHaveBeenCalled()
  })

  test('Draw takes the top card (the last in the deck), the top one first, as toys', async () => {
    const t = await table()
    const before = order(t.layerEl, 'deck1')

    draw(t, 'deck1', { num: 3 })

    expect(order(t.layerEl, 'deck1')).toEqual(before.slice(0, 49))
    const out = onTable(t.layerEl)
    expect(out.map(key)).toEqual(before.slice(49).reverse())
    expect(out.every(c => c.getAttribute('data-home-deck') === 'deck1')).toBe(true)
    expect(labels(findEl(t.layerEl, 'deck1'))).toEqual(['Draw (49)', 'Shuffle'])
  })

  test('drawing from one deck leaves the other alone', async () => {
    const t = await table()
    const other = order(t.layerEl, 'deck2')
    draw(t, 'deck1')
    expect(order(t.layerEl, 'deck2')).toEqual(other)
  })

  test('Shuffle changes the order of the cards in the deck, keeping the same 52', async () => {
    const t = await table()
    const before = order(t.layerEl, 'deck1')

    shuffleDeck(t, 'deck1')

    const after = order(t.layerEl, 'deck1')
    expect(after).toHaveLength(52)
    expect([...after].sort()).toEqual([...before].sort())
    expect(after).not.toEqual(before)
  })

  test('Shuffle does not touch cards outside the deck, or another deck', async () => {
    const t = await table()
    draw(t, 'deck1', { num: 2 })
    const [first, second] = onTable(t.layerEl)
    reparentEl(t.layerEl, first.getAttribute('data-id'), 'pile1')
    const otherDeck = order(t.layerEl, 'deck2')

    shuffleDeck(t, 'deck1')

    expect(order(t.layerEl, 'deck1')).toHaveLength(50)
    expect(order(t.layerEl, 'deck2')).toEqual(otherDeck)
    expect(onTable(t.layerEl).map(c => c.getAttribute('data-id'))).toEqual([second.getAttribute('data-id')])
    expect(t.layerEl.querySelectorAll('[data-id="pile1"] .tt_contents > .toy')).toHaveLength(1)
  })

  test('deleting a drawn card discards it; the deck does not take it back', async () => {
    const t = await table()
    draw(t, 'deck1')
    deleteEl(t.layerEl, onTable(t.layerEl)[0].getAttribute('data-id'))
    expect(order(t.layerEl, 'deck1')).toHaveLength(51)
    expect(labels(findEl(t.layerEl, 'deck1'))).toEqual(['Draw (51)', 'Shuffle'])
  })
})

describe('poker_deck: start_shuffled', () => {
  // Off the toys layer, so a deck is placed without a table around it.
  async function deckWith(options) {
    const t = await table()
    const el = addToyEl(t.ydoc, document.createElementNS(SVG_NS, 'g'),
      { id: 'd', toyType: 'poker_deck', x: 0, y: 0, color: '#fa2020' }, DECK_SVG)
    const pristine = [...el.querySelectorAll('.tt_contents > svg.card')].map(c => `${c.getAttribute('data-suit')}.${c.getAttribute('data-rank')}`)
    runInitializers(el, 'poker_deck', options)
    const after = [...el.querySelectorAll('.tt_contents > svg.card')].map(c => `${c.getAttribute('data-suit')}.${c.getAttribute('data-rank')}`)
    return { pristine, after, el }
  }

  test('the Tools panel offers it, on by default, and passes it through as an init arg', () => {
    const def = paletteTools().find(t => t.toyType === 'poker_deck')
    expect(paramDefaults(def.params).start_shuffled).toBe(true)
    expect(def.params.properties.start_shuffled).toMatchObject({ type: 'boolean', 'x-show': ['add'] })
    expect(toolInitArgs(def, { color: '#fff', start_shuffled: false }, '#000').start_shuffled).toBe(false)
    expect(toolInitArgs(def, { color: '#fff', start_shuffled: true }, '#000').start_shuffled).toBe(true)
  })

  test('start_shuffled: true reorders the same 52 cards', async () => {
    const { pristine, after } = await deckWith({ start_shuffled: true })
    expect(after).toHaveLength(52)
    expect([...after].sort()).toEqual([...pristine].sort())
    expect(after).not.toEqual(pristine)
  })

  test('false or absent leaves the deck in the order the file has it', async () => {
    const off = await deckWith({ start_shuffled: false })
    expect(off.after).toEqual(off.pristine)
    const none = await deckWith(undefined)
    expect(none.after).toEqual(none.pristine)
  })

  test('a shuffled start still has every card at its own place in the stack', async () => {
    const { el } = await deckWith({ start_shuffled: true })
    const cards = [...el.querySelectorAll('.tt_contents > svg.card')]
    expect(cards.map(c => parseFloat(c.getAttribute('y')))).toEqual(stepsOf(52, 'y'))
    expect(cards.map(c => parseFloat(c.getAttribute('x')))).toEqual(stepsOf(52, 'x'))
  })
})

// Where the deck's own layout says card i sits and how big n cards make the
// deck, from its step constants, so retuning the look does not touch these.
const round2 = (v) => Math.round(v * 100) / 100
const stepsOf = (n, axis) => {
  const step = globalThis.deck.step(n)[axis]
  return Array.from({ length: n }, (_, i) => (i === 0 ? 0 : round2(-step * i)))
}
const boxFor = (n) => {
  const { CARD_WIDTH, CARD_HEIGHT } = globalThis.deck
  const step = globalThis.deck.step(n)
  const lean = round2(step.x * Math.max(0, n - 1))
  const rise = round2(step.y * Math.max(0, n - 1))
  return { lean, rise, w: round2(CARD_WIDTH + lean), h: round2(CARD_HEIGHT + rise) }
}

describe('poker_deck: the cards fan up and to the left and the deck is as big as its stack', () => {
  const geom = (layerEl, id) => {
    const svg = findEl(layerEl, id).querySelector(':scope > svg')
    const [x, y, w, h] = ['x', 'y', 'width', 'height'].map(k => parseFloat(svg.getAttribute(k)))
    return { x, y, w, h, right: round2(x + w), bottom: round2(y + h), viewBox: svg.getAttribute('viewBox') }
  }
  const attr = (layerEl, id, k) => inDeck(layerEl, id).map(c => parseFloat(svgOfCard(c).getAttribute(k)))

  test('the file ships laid out the way the deck would lay it out', async () => {
    const t = await table()
    const deck = findEl(t.layerEl, 'deck1')
    const before = { geom: geom(t.layerEl, 'deck1'), x: attr(t.layerEl, 'deck1', 'x'), y: attr(t.layerEl, 'deck1', 'y') }

    globalThis.deck.arrange_all(deck)
    globalThis.deck.fit(deck)

    expect({ geom: geom(t.layerEl, 'deck1'), x: attr(t.layerEl, 'deck1', 'x'), y: attr(t.layerEl, 'deck1', 'y') }).toEqual(before)
    expect(attr(t.layerEl, 'deck1', 'y')).toEqual(stepsOf(52, 'y'))
    expect(attr(t.layerEl, 'deck1', 'x')).toEqual(stepsOf(52, 'x'))
  })

  test('a small deck still shows its thickness; a big one steps each card by CARD_STEP', async () => {
    await table()
    const { step, CARD_STEP_X, CARD_STEP_Y, MIN_RISE, MAX_STEP_Y } = globalThis.deck
    expect(step(52)).toEqual({ x: CARD_STEP_X, y: CARD_STEP_Y })
    expect(step(25)).toEqual({ x: CARD_STEP_X, y: CARD_STEP_Y })
    expect(step(2).y).toBe(MAX_STEP_Y)
    for (const n of [5, 7, 10, 13]) expect(step(n).y * (n - 1)).toBeGreaterThanOrEqual(MIN_RISE - 1e-9)
    for (let n = 2; n < 52; n++) expect(step(n + 1).y * n).toBeGreaterThanOrEqual(step(n).y * (n - 1))
  })

  test('drawing shrinks the deck from the top left; the bottom and right edges stay put', async () => {
    const t = await table()
    const before = geom(t.layerEl, 'deck1')

    draw(t, 'deck1', { num: 3 })

    const after = geom(t.layerEl, 'deck1')
    const want = boxFor(49)
    expect(after).toMatchObject({ w: want.w, h: want.h, viewBox: `${-want.lean} ${-want.rise} ${want.w} ${want.h}` })
    expect(after.bottom).toBe(before.bottom)
    expect(after.right).toBe(before.right)
    expect(Math.min(...attr(t.layerEl, 'deck1', 'y'))).toBe(-want.rise)
    expect(Math.min(...attr(t.layerEl, 'deck1', 'x'))).toBe(-want.lean)
  })

  test('returning a card grows it back', async () => {
    const t = await table()
    const before = geom(t.layerEl, 'deck1')
    draw(t, 'deck1', { num: 2 })
    giveBack(t, onTable(t.layerEl)[0])

    const after = geom(t.layerEl, 'deck1')
    const want = boxFor(51)
    expect(after).toMatchObject({ w: want.w, h: want.h })
    expect(after.bottom).toBe(before.bottom)
    expect(after.right).toBe(before.right)
    expect(attr(t.layerEl, 'deck1', 'y').at(-1)).toBe(-want.rise)
    expect(attr(t.layerEl, 'deck1', 'x').at(-1)).toBe(-want.lean)
  })

  test("Shuffle keeps each position's place in the stack, and the deck the same size", async () => {
    const t = await table()
    const before = geom(t.layerEl, 'deck1')
    shuffleDeck(t, 'deck1')
    expect(attr(t.layerEl, 'deck1', 'y')).toEqual(stepsOf(52, 'y'))
    expect(attr(t.layerEl, 'deck1', 'x')).toEqual(stepsOf(52, 'x'))
    expect(geom(t.layerEl, 'deck1')).toEqual(before)
  })

  test('an emptied deck is one card in size; its outline stays at the base', async () => {
    const t = await table()
    const before = geom(t.layerEl, 'deck1')
    for (let i = 0; i < 11; i++) draw(t, 'deck1', { num: 5 }) // 10 x 5, then the last 2
    expect(inDeck(t.layerEl, 'deck1')).toHaveLength(0)
    const want = boxFor(0)
    expect(geom(t.layerEl, 'deck1')).toMatchObject({
      w: want.w, h: want.h, bottom: before.bottom, right: before.right, viewBox: `0 0 ${want.w} ${want.h}`,
    })
  })

  test('draws land level with the bottom card, not the middle of the tall deck', async () => {
    const t = await table()
    const { bottom } = geom(t.layerEl, 'deck1')
    const { CARD_HEIGHT } = globalThis.deck
    draw(t, 'deck1')
    const svg = onTable(t.layerEl)[0].querySelector(':scope > svg')
    expect(parseFloat(svg.getAttribute('y')) + CARD_HEIGHT / 2).toBeCloseTo(bottom - CARD_HEIGHT / 2, 0)
  })
})

describe('poker_deck: deck_summary count', () => {
  const countOf = (layerEl, id) => findEl(layerEl, id).querySelector('.deck_summary .tspan_count').textContent

  test('the summary is a white circle inside tt_colored, like the pile', async () => {
    const { layerEl } = await table()
    const circle = findEl(layerEl, 'deck1').querySelector('.deck_summary > .tt_colored > .circle_deck_summary')
    expect(circle).not.toBeNull()
    expect(circle.getAttribute('fill')).toBe('#ffffff')
  })

  test('shows the number of cards remaining, following draws and returns', async () => {
    const t = await table()
    expect(countOf(t.layerEl, 'deck1')).toBe('52')
    draw(t, 'deck1', { num: 3 })
    expect(countOf(t.layerEl, 'deck1')).toBe('49')
    expect(countOf(t.layerEl, 'deck2')).toBe('52')
    giveBack(t, onTable(t.layerEl)[0])
    expect(countOf(t.layerEl, 'deck1')).toBe('50')
  })

  test('show_count: false from the tool option hides it; omitted shows it', async () => {
    const t = await table()
    // Off the toys layer, so these are not stocked.
    const scratch = document.createElementNS(SVG_NS, 'g')
    const make = (id, opts) => {
      const el = addToyEl(t.ydoc, scratch, { id, toyType: 'poker_deck', x: 0, y: 0, color: '#fa2020' }, DECK_SVG)
      runInitializers(el, 'poker_deck', opts)
      return el
    }
    const hidden = make('deck3', { show_count: false })
    const shown = make('deck4', {})
    expect(hidden.querySelector('.deck_summary').getAttribute('display')).toBe('none')
    expect(shown.querySelector('.deck_summary').hasAttribute('display')).toBe(false)
  })

  test('the Tools panel offers show_count (default on) and passes it through as an init arg', () => {
    const def = paletteTools().find(t => t.toyType === 'poker_deck')
    expect(paramDefaults(def.params).show_count).toBe(true)
    expect(def.params.properties.show_count).toMatchObject({ type: 'boolean', 'x-show': ['add', 'edit'] })
    expect(toolInitArgs(def, { color: '#fff', show_count: false }, '#000').show_count).toBe(false)
  })

  test('the Edit panel can toggle it on a placed deck', async () => {
    const { layerEl } = await table()
    const deck = findEl(layerEl, 'deck1')
    const fields = getEditFields(deck)
    expect(fields.values.show_count).toBe(true)
    expect(fields.types.show_count).toMatchObject({ type: 'boolean', title: 'Show card count' })

    editEl(deck, { show_count: false })
    expect(getEditFields(deck).values.show_count).toBe(false)
    editEl(deck, { show_count: true })
    expect(getEditFields(deck).values.show_count).toBe(true)
  })
})

describe('poker_deck: deck name', () => {
  const labelOf = (el) => el.querySelector('.deck_name_label .tt_name').textContent
  const labelText = (el) => el.querySelector('.text_deck_name_label')
  // Off the toys layer, so these are not stocked.
  const maker = (t) => {
    const scratch = document.createElementNS(SVG_NS, 'g')
    return (id, opts, color = '#fa2020') => {
      const el = addToyEl(t.ydoc, scratch, { id, toyType: 'poker_deck', x: 0, y: 0, color }, DECK_SVG)
      runInitializers(el, 'poker_deck', opts)
      return el
    }
  }

  test('is drawn beneath the count', async () => {
    const { layerEl } = await table()
    const label = findEl(layerEl, 'deck1').querySelector('.deck_name_label')
    expect(label.nextElementSibling?.matches('.deck_summary')).toBe(true)
  })

  test('sits on the left, level with the count', async () => {
    const { layerEl } = await table()
    const deck = findEl(layerEl, 'deck1')
    const circle = deck.querySelector('.circle_deck_summary')
    const rect = deck.querySelector('.deck_name_label > .tt_colored > .rect_deck_name_label')
    const midY = Number(rect.getAttribute('y')) + Number(rect.getAttribute('height')) / 2
    expect(midY).toBe(Number(circle.getAttribute('cy')))
    expect(Number(rect.getAttribute('x')) + Number(rect.getAttribute('width')))
      .toBeLessThan(Number(circle.getAttribute('cx')) - Number(circle.getAttribute('r')))
  })

  test('the name init arg goes into the label, trimmed, and nowhere else', async () => {
    const make = maker(await table())
    const deck = make('deck3', { name: '  Bob’s deck ' })
    expect(labelOf(deck)).toBe('Bob’s deck')
    expect(deck.hasAttribute('data-deck-name')).toBe(false)
  })

  test('without one, the deck is named after its colour', async () => {
    const make = maker(await table())
    expect(labelOf(make('a', {}, '#fa2020'))).toBe('red deck')
    expect(labelOf(make('b', { name: '' }, '#27dfff'))).toBe('cyan deck')
    expect(labelOf(make('c', { color: '#E0004F' }, '#000000'))).toBe('dark pink deck')
    expect(labelOf(make('d', { name: '   ' }, '#cfcfcf'))).toBe('silver deck')
  })

  test('a colour not on the list is named by its hex', async () => {
    const make = maker(await table())
    const deck = make('a', {}, '#FAFA91')
    expect(labelOf(deck)).toBe('fafa91 deck')
  })

  test('every colour in the list has its own name', async () => {
    await table()
    const names = Object.values(globalThis.poker_deck.COLOR_NAMES)
    expect(new Set(names).size).toBe(names.length)
  })

  test("dealt cards carry the deck name, not the deck's data-id", async () => {
    const t = await table()
    editEl(findEl(t.layerEl, 'deck1'), { name: 'blue backs' })
    draw(t, 'deck1')
    expect(onTable(t.layerEl)[0].getAttribute('data-home-deck')).toBe('blue backs')
  })

  test('a cloned deck keeps the deck name it was copied with, even after a recolour', async () => {
    const t = await table()
    const deck = findEl(t.layerEl, 'deck1')
    editEl(deck, { color: '#27dfff' })
    const { id } = cloneToyAt(t.ydoc, t.layerEl, deck, deck, { authorId: AUTHOR, tableId: TABLE })
    const copy = t.layerEl.querySelector(`[data-id="${id}"]`)
    expect(labelOf(copy)).toBe('deck1')
    expect(labelOf(deck)).toBe('deck1')
  })

  test('with two decks of its name, Return to deck is offered but leaves the card and toasts an error', async () => {
    const t = await table()
    editEl(findEl(t.layerEl, 'deck2'), { name: 'deck1' })
    draw(t, 'deck2')
    const card = onTable(t.layerEl)[0]
    const errors = []
    const onError = (e) => { errors.push(e.detail.msg); e.detail.retval = {} }
    document.addEventListener('error', onError)
    try {
      expect(labels(card)).toContain('Return to deck')
      giveBack(t, card)
    } finally {
      document.removeEventListener('error', onError)
    }
    expect(errors).toEqual(['Multiple "deck1" decks, consolidate first'])
    expect(onTable(t.layerEl)).toEqual([card])
    expect(inDeck(t.layerEl, 'deck1')).toHaveLength(52)
    expect(inDeck(t.layerEl, 'deck2')).toHaveLength(51)
  })

  test('a card drawn from a deck placed with a name goes back to it', async () => {
    const t = await table()
    runInitializers(findEl(t.layerEl, 'deck2'), 'poker_deck', { name: 'Tavern' })
    draw(t, 'deck2')
    const card = onTable(t.layerEl)[0]
    expect(card.getAttribute('data-home-deck')).toBe('Tavern')
    giveBack(t, card)
    expect(onTable(t.layerEl)).toEqual([])
    expect(inDeck(t.layerEl, 'deck2')).toHaveLength(52)
  })

  test('once the names differ again, the card returns', async () => {
    const t = await table()
    editEl(findEl(t.layerEl, 'deck2'), { name: 'deck1' })
    draw(t, 'deck2')
    editEl(findEl(t.layerEl, 'deck1'), { name: 'other' })
    giveBack(t, onTable(t.layerEl)[0])
    expect(inDeck(t.layerEl, 'deck2')).toHaveLength(52)
  })

  test('the Edit panel shows and changes it; blank renames it after the colour', async () => {
    const { layerEl } = await table()
    const deck = findEl(layerEl, 'deck1')
    const fields = getEditFields(deck)
    expect(fields.values.name).toBe('deck1')
    expect(fields.types.name).toMatchObject({ type: 'string', title: 'Deck name' })
    expect(fields.types.name.readonly).toBeFalsy()

    editEl(deck, { name: 'green backs' })
    expect(labelOf(deck)).toBe('green backs')
    editEl(deck, { name: '' })
    expect(labelOf(deck)).toBe('red deck')
  })

  test('a long id is squeezed to fit the readyMenu; a short one is left alone', async () => {
    const { layerEl } = await table()
    const deck = findEl(layerEl, 'deck1')
    const max = String(globalThis.deck.LABEL_MAX)
    expect(labelText(deck).hasAttribute('textLength')).toBe(false)

    editEl(deck, { name: 'Bob’s Tuesday night poker deck' })
    expect(labelText(deck).getAttribute('textLength')).toBe(max)
    expect(labelText(deck).getAttribute('lengthAdjust')).toBe('spacingAndGlyphs')

    editEl(deck, { name: 'red deck' })
    expect(labelText(deck).hasAttribute('textLength')).toBe(false)
    expect(labelText(deck).hasAttribute('lengthAdjust')).toBe(false)
  })

  test('the label fits exactly LABEL_MAX worth of characters before squeezing', async () => {
    const { layerEl } = await table()
    const deck = findEl(layerEl, 'deck1')
    const { LABEL_MAX, LABEL_ADVANCE } = globalThis.deck
    const fits = Math.floor(LABEL_MAX / LABEL_ADVANCE)
    editEl(deck, { name: 'x'.repeat(fits) })
    expect(labelText(deck).hasAttribute('textLength')).toBe(false)
    editEl(deck, { name: 'x'.repeat(fits + 1) })
    expect(labelText(deck).hasAttribute('textLength')).toBe(true)
  })

  test('show_deck_name: false from the tool option hides the label; omitted shows it', async () => {
    const make = maker(await table())
    const hidden = make('deck3', { show_deck_name: false })
    const shown = make('deck4', {})
    expect(hidden.querySelector('.deck_name_label').getAttribute('display')).toBe('none')
    expect(shown.querySelector('.deck_name_label').hasAttribute('display')).toBe(false)
    expect(hidden.querySelector('.deck_summary').hasAttribute('display')).toBe(false)
  })

  test('the Tools panel offers name (blank) and show_deck_name (on), and passes them through', () => {
    const def = paletteTools().find(t => t.toyType === 'poker_deck')
    expect(paramDefaults(def.params)).toMatchObject({ name: '', show_deck_name: true })
    expect(def.params.properties.name).toMatchObject({ type: 'string', title: 'Deck name', 'x-show': ['add', 'edit'] })
    expect(def.params.properties.show_deck_name).toMatchObject({ type: 'boolean', 'x-show': ['add', 'edit'] })
    const args = toolInitArgs(def, { color: '#fff', name: 'mine', show_deck_name: false }, '#000')
    expect(args).toMatchObject({ name: 'mine', show_deck_name: false })
  })

  test('the Edit panel toggles the label independently of the count', async () => {
    const { layerEl } = await table()
    const deck = findEl(layerEl, 'deck1')
    expect(getEditFields(deck).types.show_deck_name).toMatchObject({ type: 'boolean', title: 'Show deck name' })
    editEl(deck, { show_deck_name: false })
    expect(getEditFields(deck).values).toMatchObject({ show_deck_name: false, show_count: true })
    editEl(deck, { show_deck_name: true })
    expect(getEditFields(deck).values.show_deck_name).toBe(true)
  })
})

describe('single_poker_card: deck name in the Edit panel', () => {
  test("a dealt card shows its home deck's id, read-only", async () => {
    const t = await table()
    draw(t, 'deck1')
    const fields = getEditFields(onTable(t.layerEl)[0])
    expect(fields.values.deck).toBe('deck1')
    expect(fields.types.deck).toMatchObject({ type: 'string', readOnly: true, 'x-show': ['edit'] })
  })

  test('a card from no deck has no deck field', async () => {
    const t = await table()
    const fields = getEditFields(loose(t.place, 'c1', 2, 5))
    expect(fields.values).not.toHaveProperty('deck')
    expect(fields.types).not.toHaveProperty('deck')
  })
})

describe('single_poker_card: Return to deck', () => {
  test('is offered to a card with a home deck name, even once that deck is gone', async () => {
    const t = await table()
    draw(t, 'deck1')
    const drawn = onTable(t.layerEl)[0]
    const plain = loose(t.place, 'plain', 2, 2)

    expect(labels(drawn)).toContain('Return to deck')
    expect(labels(plain)).not.toContain('Return to deck')

    deleteEl(t.layerEl, 'deck1')
    expect(labels(drawn)).toContain('Return to deck')
  })

  test('with no deck of its name on the table, leaves the card and toasts an error', async () => {
    const t = await table()
    draw(t, 'deck1')
    const card = onTable(t.layerEl)[0]
    editEl(findEl(t.layerEl, 'deck1'), { name: 'renamed' })
    const errors = []
    const onError = (e) => { errors.push(e.detail.msg); e.detail.retval = {} }
    document.addEventListener('error', onError)
    try {
      giveBack(t, card)
    } finally {
      document.removeEventListener('error', onError)
    }
    expect(errors).toEqual(['No "deck1" deck found'])
    expect(onTable(t.layerEl)).toEqual([card])
    expect(inDeck(t.layerEl, 'deck1')).toHaveLength(51)
  })

  test('moves the same toy into its own deck, on top, and not into another', async () => {
    const t = await table()
    draw(t, 'deck2')
    const card = onTable(t.layerEl)[0]
    const k = key(card)
    const id = card.getAttribute('data-id')
    expect(order(t.layerEl, 'deck2')).toHaveLength(51)

    giveBack(t, card)

    expect(findEl(t.layerEl, id)).toBeNull() // no longer on the table
    const inside = toysIn(t.layerEl, 'deck2')
    expect(inside.map(c => c.getAttribute('data-id'))).toEqual([id]) // still a toy, same id
    expect(order(t.layerEl, 'deck2')).toHaveLength(52)
    expect(order(t.layerEl, 'deck2').at(-1)).toBe(k)
    expect(order(t.layerEl, 'deck1')).toHaveLength(52)
    expect(toysIn(t.layerEl, 'deck1')).toHaveLength(0)
  })

  test('keeps whatever the user did to the card, and resets only what a deck owns', async () => {
    const t = await table()
    draw(t, 'deck1')
    const card = onTable(t.layerEl)[0]
    const id = card.getAttribute('data-id')
    // The user's own changes, and the deck-owned things made "wrong":
    card.setAttribute('data-note', 'lucky')
    card.setAttribute('data-color', '#123456')
    card.setAttribute('class', `${card.getAttribute('class')} marked`)
    globalThis.single_poker_card.flip_card_to_front(card)            // face up
    card.setAttribute('data-rotate', '90')
    card.setAttribute('transform', 'rotate(90 50 75)')
    card.setAttribute('data-above', 'somebody')

    giveBack(t, card)

    const back = toysIn(t.layerEl, 'deck1')[0]
    expect(back.getAttribute('data-id')).toBe(id)
    // kept
    expect(back.getAttribute('data-note')).toBe('lucky')
    expect(back.getAttribute('data-color')).toBe('#123456')
    expect(back.getAttribute('data-home-deck')).toBe('deck1')
    expect(back.getAttribute('class')).toContain('marked')
    // reset by the deck
    expect(back.querySelector('.card_front + .card_back')).not.toBeNull()
    expect(back.getAttribute('data-rotate')).toBe('0')
    expect(back.hasAttribute('transform')).toBe(false)
    expect(back.getAttribute('data-above')).toBe('')
    const svg = svgOfCard(back)
    expect([svg.getAttribute('x'), svg.getAttribute('y')]).toEqual([
      String(stepsOf(52, 'x').at(-1)), String(stepsOf(52, 'y').at(-1)),
    ])
  })

  test('a card rotated on the table is drawn unrotated once back in the deck', async () => {
    const t = await table()
    draw(t, 'deck1')
    const card = onTable(t.layerEl)[0]
    applyRotate(card, 90)
    expect(card.querySelector(':scope > svg > .tt_rotor').hasAttribute('transform')).toBe(true)
    giveBack(t, card)
    expect(card.getAttribute('data-rotate')).toBe('0')
    expect(card.querySelector(':scope > svg > .tt_rotor').hasAttribute('transform')).toBe(false)
  })

  test('drawing it again takes out the same toy, still carrying what it had', async () => {
    const t = await table()
    draw(t, 'deck1')
    const card = onTable(t.layerEl)[0]
    const id = card.getAttribute('data-id')
    card.setAttribute('data-note', 'lucky')
    giveBack(t, card)
    expect(onTable(t.layerEl)).toHaveLength(0)

    draw(t, 'deck1')

    const again = findEl(t.layerEl, id)
    expect(again).not.toBeNull()
    expect(again.getAttribute('data-note')).toBe('lucky')
    expect(again.querySelector('.card_front + .card_back')).not.toBeNull() // still face down
    expect(toysIn(t.layerEl, 'deck1')).toHaveLength(0)
    expect(order(t.layerEl, 'deck1')).toHaveLength(51)
  })

  test('Shuffle mixes card toys in with the nested cards and keeps every card seated', async () => {
    const t = await table()
    draw(t, 'deck1', { num: 3 })
    for (const card of onTable(t.layerEl)) giveBack(t, card)
    const ids = toysIn(t.layerEl, 'deck1').map(c => c.getAttribute('data-id')).sort()
    expect(ids).toHaveLength(3)

    shuffleDeck(t, 'deck1')

    expect(order(t.layerEl, 'deck1')).toHaveLength(52)
    expect(toysIn(t.layerEl, 'deck1').map(c => c.getAttribute('data-id')).sort()).toEqual(ids)
    const at = (k) => inDeck(t.layerEl, 'deck1').map(c => parseFloat(svgOfCard(c).getAttribute(k)))
    expect(at('y')).toEqual(stepsOf(52, 'y'))
    expect(at('x')).toEqual(stepsOf(52, 'x'))
  })

  test('a card with no deck option initializes as before', async () => {
    const t = await table()
    const el = loose(t.place, 'c1', 3, 11)
    expect(el.dataset.suit).toBe('3')
    expect(el.hasAttribute('data-home-deck')).toBe(false)
  })
})

describe('stacking cards into a poker_card_pile and fanning it', () => {
  // Cards a, b, c stacked bottom to top, the way snapping links them.
  async function stackedCards() {
    const t = await table()
    const [a, b, c] = ['a', 'b', 'c'].map((id, i) => loose(t.place, id, 1, i + 1))
    a.setAttribute('data-below', 'b'); b.setAttribute('data-above', 'a')
    b.setAttribute('data-below', 'c'); c.setAttribute('data-above', 'b')
    return { ...t, a, b, c }
  }

  test('Pile is offered to any card in a chain, and not to a lone card', async () => {
    const { b, place } = await stackedCards()
    expect(labels(b)).toContain('Pile')
    expect(labels(loose(place, 'solo', 2, 2))).not.toContain('Pile')
  })

  test('Pile asks for one pile, at the bottom card, holding the whole chain in order', async () => {
    const { ydoc, layerEl, b } = await stackedCards()
    const adds = []
    const record = (e) => adds.push(e.detail)
    document.addEventListener('toy:add', record)
    try {
      invokeMenuAction(ydoc, layerEl, b, 'single_poker_card', 'Pile', undefined, AUTHOR, TABLE)
    } finally { document.removeEventListener('toy:add', record) }

    expect(adds).toHaveLength(1)
    expect(adds[0].toyType).toBe('poker_card_pile')
    expect(adds[0].initArgs).toEqual(['a', 'b', 'c'])
  })

  function fillPile(t) {
    runInitializers(findEl(t.layerEl, 'pile1'), 'poker_card_pile', ['a', 'b', 'c'])
    return findEl(t.layerEl, 'pile1')
  }

  test('a card entering the pile is cleared of its stacking links', async () => {
    const t = await stackedCards()
    expect(['a', 'b', 'c'].map(id => findEl(t.layerEl, id).getAttribute('data-below'))).toEqual(['b', 'c', ''])

    const pile = fillPile(t)

    for (const card of pile.querySelectorAll('.tt_contents > .toy')) {
      expect(card.getAttribute('data-above')).toBe('')
      expect(card.getAttribute('data-below')).toBe('')
    }
  })

  const cardXY = (el) => {
    const svg = el.querySelector(':scope > svg')
    return [parseFloat(svg.getAttribute('x')), parseFloat(svg.getAttribute('y'))]
  }
  // The circles the pile declares, in data-pos-index order, as card centres.
  const spotsOf = (pile) =>
    [...pile.querySelectorAll(':scope > svg > [class*="tt_positions"] circle')]
      .sort((a, b) => Number(a.getAttribute('data-pos-index')) - Number(b.getAttribute('data-pos-index')))
      .map(c => [parseFloat(c.getAttribute('cx')), parseFloat(c.getAttribute('cy'))])
  const centreOf = (card) => {
    const svg = card.querySelector(':scope > svg')
    const [x, y, w, h] = ['x', 'y', 'width', 'height'].map(k => parseFloat(svg.getAttribute(k)))
    return [x + w / 2, y + h / 2]
  }
  const cardsOf = (pile) => [...pile.querySelectorAll('.tt_contents > .toy')]

  test('a pile has no color picker, and its name label is white and off by default', async () => {
    const t = await stackedCards()
    const pile = fillPile(t)
    const fields = getEditFields(pile)
    expect(fields.types.color).toBeUndefined()
    expect(fields.types.name.type).toBe('string')
    expect(fields.values.show_pile_name).toBe(false)
    expect(pile.querySelector('.rect_pile_name_label').getAttribute('fill')).toBe('#ffffff')
  })

  test('the pile name is its label tspan, the pile\'s own tt_name', async () => {
    const t = await stackedCards()
    expect(fillPile(t).querySelector('.pile_name_label tspan').classList.contains('pile1__tt_name')).toBe(true)
  })

  test('the deck name is its label tspan, the deck\'s own tt_name', async () => {
    const t = await stackedCards()
    expect(findEl(t.layerEl, 'deck1').querySelector('.deck_name_label tspan').classList.contains('deck1__tt_name')).toBe(true)
  })

  test('toggling show_pile_name shows the label, whether or not it has a name', async () => {
    const t = await stackedCards()
    const pile = fillPile(t)
    const label = pile.querySelector('.pile_name_label')
    editEl(pile, { show_pile_name: true })
    expect(label.getAttribute('display')).toBeNull()
    editEl(pile, { name: 'Draw' })
    expect(pile.querySelector('.tspan_pile_name').textContent).toBe('Draw')
    editEl(pile, { show_pile_name: false })
    expect(label.getAttribute('display')).toBe('none')
  })

  test('the Edit panel offers the name and its toggle, and applies them, trimmed', async () => {
    const t = await stackedCards()
    const pile = findEl(t.layerEl, 'pile1')
    const { values: { name, show_pile_name }, types } = getEditFields(pile)
    expect({ name, show_pile_name }).toEqual({ name: '', show_pile_name: false })
    expect(types.name.type).toBe('string')
    expect(types.show_pile_name.type).toBe('boolean')
    editEl(pile, { name: '  Draw ', show_pile_name: false })
    expect(getEditFields(pile).values).toMatchObject({ name: 'Draw', show_pile_name: false })
    expect(pile.hasAttribute('data-pile-name')).toBe(false)
  })

  test('a long pile name is squeezed to fit the readyMenu; a short one is left alone', async () => {
    const t = await stackedCards()
    const pile = findEl(t.layerEl, 'pile1')
    const text = pile.querySelector('.text_pile_name_label')
    editEl(pile, { name: 'the discards from last night' })
    expect(text.getAttribute('textLength')).toBe('60')
    editEl(pile, { name: 'Draw' })
    expect(text.hasAttribute('textLength')).toBe(false)
  })

  test('Fan and Draw are spokes on the pile\'s radial menu, in that order', async () => {
    const t = await stackedCards()
    const spokes = getRadialItems(fillPile(t)).filter(i => i.radial)
    expect(spokes.map(i => i.key).slice(0, 2)).toEqual(['Fan', 'Draw'])
  })

  test('the pile has six indexed positions laid out as a hexagon', async () => {
    const t = await stackedCards()
    const pile = findEl(t.layerEl, 'pile1')
    const circles = [...pile.querySelectorAll(':scope > svg > [class*="tt_positions"] circle')]
    expect(circles.map(c => c.getAttribute('data-pos-index'))).toEqual(['0', '1', '2', '3', '4', '5'])
    const spots = spotsOf(pile)
    expect(new Set(spots.map(p => p.join(','))).size).toBe(6)
    // a hexagon: the six points are about one radius from their own centroid
    const mx = spots.reduce((a, p) => a + p[0], 0) / 6
    const my = spots.reduce((a, p) => a + p[1], 0) / 6
    const radii = spots.map(([x, y]) => Math.hypot(x - mx, y - my))
    expect(Math.max(...radii) - Math.min(...radii)).toBeLessThan(1.5)
    // and the position the platform lands cards on is index 0
    const first = getLandingPosition(pile)
    expect([first.x, first.y]).toEqual(spots[0])
  })

  test('cards cycle around the positions in order as they enter', async () => {
    const t = await stackedCards()
    const pile = fillPile(t) // a, b, c
    const spots = spotsOf(pile)
    expect(cardsOf(pile).map(centreOf)).toEqual([spots[0], spots[1], spots[2]])
  })

  test('the seventh card goes back to position 0, and so on round again', async () => {
    const t = await stackedCards()
    const pile = fillPile(t)
    for (let k = 3; k < 8; k++) {
      loose(t.place, `x${k}`, 2, k)
      reparentEl(t.layerEl, `x${k}`, 'pile1') // the drop path
    }
    const spots = spotsOf(pile)
    const cards = cardsOf(pile)
    expect(cards).toHaveLength(8)
    expect(cards.map(centreOf)).toEqual(cards.map((_, k) => spots[k % 6]))
  })

  test('a change that leaves the order alone writes nothing to the cards', async () => {
    const t = await stackedCards()
    const pile = fillPile(t)
    const before = cardsOf(pile).map(c => c.querySelector(':scope > svg').outerHTML)
    globalThis.poker_card_pile.on_contents_changed(pile)
    expect(cardsOf(pile).map(c => c.querySelector(':scope > svg').outerHTML)).toEqual(before)
  })

  test('the pile leaves room around its cards at every position', async () => {
    const t = await stackedCards()
    const pile = fillPile(t)
    const [vx, vy, vw, vh] = pile.querySelector(':scope > svg').getAttribute('viewBox').split(/\s+/).map(Number)
    for (const [cx, cy] of spotsOf(pile)) {
      expect(cx - 50).toBeGreaterThanOrEqual(vx)
      expect(cy - 75).toBeGreaterThanOrEqual(vy)
      expect(cx + 50).toBeLessThanOrEqual(vx + vw)
      expect(cy + 75).toBeLessThanOrEqual(vy + vh)
    }
    expect(pile.querySelector('.pile_edge_1, .pile_edge_2')).toBeNull()
  })

  test('Draw from a two-card pile deals both; the last card stays exactly where it was', async () => {
    const t = await stackedCards()
    runInitializers(findEl(t.layerEl, 'pile1'), 'poker_card_pile', ['a', 'b'])
    const pile = findEl(t.layerEl, 'pile1')
    const pileSvg = pile.querySelector(':scope > svg')
    const [px, py] = [parseFloat(pileSvg.getAttribute('x')), parseFloat(pileSvg.getAttribute('y'))]
    // 'a' is the one left after the top card, 'b', is dealt: where is it on the table?
    const [ax, ay] = cardXY(pile.querySelector('.tt_contents > [data-id="a"]'))

    invokeMenuAction(t.ydoc, t.layerEl, pile, 'poker_card_pile', 'Draw', undefined, AUTHOR, TABLE)

    expect(findEl(t.layerEl, 'pile1')).toBeNull()
    expect(findEl(t.layerEl, 'a')).not.toBeNull()
    expect(findEl(t.layerEl, 'b')).not.toBeNull()
    expect(cardXY(findEl(t.layerEl, 'a'))).toEqual([px + ax, py + ay])
  })

  test('the pile takes its cards in and shows how many', async () => {
    const t = await stackedCards()
    const pile = fillPile(t)
    const inside = [...pile.querySelectorAll('.tt_contents > .toy')]
    expect(inside.map(el => el.getAttribute('data-id'))).toEqual(['a', 'b', 'c'])
    expect(pile.querySelector('.tspan_count').textContent).toBe('3')
    expect(labels(inside[0])).not.toContain('Pile') // inside a pile, nothing to stack with
  })

  test('Draw takes the top card out of the pile', async () => {
    const t = await stackedCards()
    const pile = fillPile(t)

    invokeMenuAction(t.ydoc, t.layerEl, pile, 'poker_card_pile', 'Draw', undefined, AUTHOR, TABLE)

    const c = findEl(t.layerEl, 'c')
    expect(c).not.toBeNull()
    expect(c.getAttribute('data-above')).toBe('')
    expect(pile.querySelector('.tspan_count').textContent).toBe('2')
  })

  test('Fan lays every card out on the table, in order, and removes the pile', async () => {
    const t = await stackedCards()
    const pile = fillPile(t)

    invokeMenuAction(t.ydoc, t.layerEl, pile, 'poker_card_pile', 'Fan', undefined, AUTHOR, TABLE)

    expect(findEl(t.layerEl, 'pile1')).toBeNull()
    const xs = ['a', 'b', 'c'].map(id => {
      const el = findEl(t.layerEl, id)
      expect(el).not.toBeNull()
      return parseFloat(el.querySelector(':scope > svg').getAttribute('x'))
    })
    expect(xs[0]).toBeLessThan(xs[1])
    expect(xs[1]).toBeLessThan(xs[2])
  })

  test('Fan curves: the middle card stays highest and the ends drop symmetrically', async () => {
    const t = await stackedCards()
    const pile = fillPile(t)

    invokeMenuAction(t.ydoc, t.layerEl, pile, 'poker_card_pile', 'Fan', undefined, AUTHOR, TABLE)

    const [ya, yb, yc] = ['a', 'b', 'c'].map(id =>
      parseFloat(findEl(t.layerEl, id).querySelector(':scope > svg').getAttribute('y')))
    expect(ya).toBeGreaterThan(yb)  // y grows downward: the ends sit lower
    expect(yc).toBeGreaterThan(yb)
    expect(ya).toBeCloseTo(yc, 5)
    expect(ya - yb).toBeGreaterThan(1) // a visible curve, not a rounding-error one
  })
})

describe('card and deck markup', () => {
  test('a nested card writes its big rank and suit as one <text> with two positioned tspans', async () => {
    const { layerEl } = await table()
    const card = inDeck(layerEl, 'deck1')[0]
    const texts = card.querySelectorAll('.card_front > text')
    expect(texts).toHaveLength(2) // rank + suit together, then the corner index
    const [rank, suit] = texts[0].querySelectorAll('tspan')
    expect(rank.className.baseVal).toBe('tspan_rank')
    expect(suit.className.baseVal).toBe('tspan_suit')
    expect([rank, suit].every(t => t.hasAttribute('x') && t.hasAttribute('y'))).toBe(true)
  })

  test('a deck is a container with no landing point or snap points; a pile has a landing point', async () => {
    const t = await table()
    expect(findEl(t.layerEl, 'deck1').querySelector('[class*="tt_positions"]')).toBeNull()
    expect(findEl(t.layerEl, 'pile1').querySelector('[class*="tt_positions"] circle')).not.toBeNull()
  })
})

describe('drop filtering: `data-tt-matches` on a container\'s tt_contents', () => {
  // deck1 at (100, 100), pile1 at (700, 100); a bag at (1000, 100) has no `data-tt-matches`.
  async function dropTable() {
    const t = await table()
    t.place('bag1', 'bag', BAG_SVG, 1000, 100)
    loose(t.place, 'card1', 1, 1)
    t.place('chip1', 'chip', CHIP_SVG, 1500, 500)
    return t
  }

  test('the pile declares .card, and the poker deck only poker cards', async () => {
    const t = await dropTable()
    const matchesOf = (id) => findEl(t.layerEl, id).querySelector('[class*="tt_contents"]').getAttribute('data-tt-matches')
    expect(matchesOf('pile1')).toBe('.card')
    expect(matchesOf('deck1')).toBe('.single_poker_card')
  })

  test('a card dropped on the deck or the pile finds it as the target', async () => {
    const t = await dropTable()
    expect(findDropTarget(t.layerEl, 'card1', 100, 100)).toBe('deck1')
    expect(findDropTarget(t.layerEl, 'card1', 700, 100)).toBe('pile1')
  })

  test('a toy that is not a card finds neither', async () => {
    const t = await dropTable()
    expect(findDropTarget(t.layerEl, 'chip1', 100, 100)).toBeNull()
    expect(findDropTarget(t.layerEl, 'chip1', 700, 100)).toBeNull()
  })

  test('a container without `data-tt-matches` still accepts anything', async () => {
    const t = await dropTable()
    expect(findDropTarget(t.layerEl, 'chip1', 1000, 100)).toBe('bag1')
    expect(findDropTarget(t.layerEl, 'card1', 1000, 100)).toBe('bag1')
  })

  test('a selector that does not parse accepts nothing, and warns', async () => {
    const t = await dropTable()
    t.place('bad', 'poker_deck', DECK_SVG.replace('data-tt-matches=".single_poker_card"', 'data-tt-matches=">>>"'), 1500, 100)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      expect(findDropTarget(t.layerEl, 'card1', 1500, 100)).toBeNull()
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('not a valid selector'))
    } finally { warn.mockRestore() }
  })
})

describe('dropping a card on a deck works like Return to deck', () => {
  // What commitMove does once findDropTarget names the deck.
  const dropOn = (t, cardId, deckId) =>
    runGesture(t.ydoc, t.layerEl, () => reparentEl(t.layerEl, cardId, deckId),
      { gesture: 'reparent', authorId: AUTHOR, tableId: TABLE })

  // What the deck decided about a card toy inside it.
  const deckState = (t, id) => {
    const card = t.layerEl.querySelector(`[data-id="deck1"] .tt_contents > [data-id="${id}"]`)
    const svg = svgOfCard(card)
    return {
      isToy: card.matches('.toy'),
      faceDown: !!card.querySelector('.card_front + .card_back'),
      rotate: card.getAttribute('data-rotate'),
      transform: card.hasAttribute('transform'),
      xy: [svg.getAttribute('x'), svg.getAttribute('y')],
      count: findEl(t.layerEl, 'deck1').querySelector('.tspan_count').textContent,
      height: findEl(t.layerEl, 'deck1').querySelector(':scope > svg').getAttribute('height'),
    }
  }

  test("a card dropped on its own deck ends up exactly as if it had used 'Return to deck'", async () => {
    // The same state before the card goes back: face up and rotated.
    const mess = (card) => {
      globalThis.single_poker_card.flip_card_to_front(card)
      card.setAttribute('data-rotate', '45')
      card.setAttribute('transform', 'rotate(45 50 75)')
    }
    const viaMenu = await table()
    draw(viaMenu, 'deck1')
    const a = onTable(viaMenu.layerEl)[0]
    const idA = a.getAttribute('data-id')
    mess(a)
    giveBack(viaMenu, a)

    const viaDrop = await table()
    draw(viaDrop, 'deck1')
    const b = onTable(viaDrop.layerEl)[0]
    const idB = b.getAttribute('data-id')
    mess(b)
    dropOn(viaDrop, idB, 'deck1')

    expect(findEl(viaDrop.layerEl, idB)).toBeNull()
    expect(deckState(viaDrop, idB)).toEqual(deckState(viaMenu, idA))
    expect(deckState(viaDrop, idB)).toMatchObject({ isToy: true, faceDown: true, rotate: '0', transform: false, count: '52' })
  })

  test('a drop keeps the card a toy and logs no re-run complaint', async () => {
    const t = await table()
    draw(t, 'deck1', { num: 2 })
    const ids = onTable(t.layerEl).map(c => c.getAttribute('data-id'))
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      for (const id of ids) dropOn(t, id, 'deck1')
      expect(spy).not.toHaveBeenCalled()
    } finally { spy.mockRestore() }
    expect(toysIn(t.layerEl, 'deck1').map(c => c.getAttribute('data-id')).sort()).toEqual([...ids].sort())
    expect(order(t.layerEl, 'deck1')).toHaveLength(52)
    expect(onTable(t.layerEl)).toHaveLength(0)
  })

  test('a card from another deck, or from no deck, joins the deck it is dropped on, and is homed there', async () => {
    const t = await table()
    draw(t, 'deck2')
    const foreign = onTable(t.layerEl)[0]
    const foreignId = foreign.getAttribute('data-id')
    const foreignKey = key(foreign)
    foreign.setAttribute('data-note', 'from the other deck')
    loose(t.place, 'plain', 4, 13)
    expect(onTable(t.layerEl).find(c => c.getAttribute('data-id') === 'plain').hasAttribute('data-home-deck')).toBe(false)

    dropOn(t, foreignId, 'deck1')
    dropOn(t, 'plain', 'deck1')

    expect(order(t.layerEl, 'deck1')).toHaveLength(54)
    expect(order(t.layerEl, 'deck1').slice(-2)).toEqual([foreignKey, '4.13'])
    expect(order(t.layerEl, 'deck2')).toHaveLength(51)
    const [kept, plain] = toysIn(t.layerEl, 'deck1')
    expect(kept.getAttribute('data-note')).toBe('from the other deck') // the user's own change survives
    expect(kept.getAttribute('data-home-deck')).toBe('deck1')          // the deck owns which deck it is in
    expect(plain.getAttribute('data-home-deck')).toBe('deck1')
  })

  test('a card taken in by another deck goes back out and returns to that deck, not the first', async () => {
    const t = await table()
    draw(t, 'deck2')
    const card = onTable(t.layerEl)[0]
    const id = card.getAttribute('data-id')
    dropOn(t, id, 'deck1')
    draw(t, 'deck1')
    const out = findEl(t.layerEl, id)
    expect(out).not.toBeNull()

    giveBack(t, out)

    expect(toysIn(t.layerEl, 'deck1').map(c => c.getAttribute('data-id'))).toEqual([id])
    expect(toysIn(t.layerEl, 'deck2')).toHaveLength(0)
  })

  test('the deck count and height follow a drop', async () => {
    const t = await table()
    draw(t, 'deck1', { num: 3 })
    const before = findEl(t.layerEl, 'deck1').querySelector(':scope > svg').getAttribute('height')
    dropOn(t, onTable(t.layerEl)[0].getAttribute('data-id'), 'deck1')
    const deck = findEl(t.layerEl, 'deck1')
    expect(deck.querySelector('.tspan_count').textContent).toBe('50')
    expect(parseFloat(deck.querySelector(':scope > svg').getAttribute('height'))).toBeGreaterThan(parseFloat(before))
  })
})

describe('a toy that is not a card cannot be put in a deck or a pile', () => {
  // data-tt-matches is enforced where reparenting happens, so a drag, a
  // toy:reparent event and a toy script all meet the same refusal.
  test('reparentEl refuses it, and nothing changes', async () => {
    const t = await table()
    t.place('chip1', 'chip', CHIP_SVG, 1500, 500)
    const before = t.layerEl.outerHTML

    for (const target of ['deck1', 'pile1']) {
      expect(() => reparentEl(t.layerEl, 'chip1', target)).toThrow(/does not accept/)
    }

    expect(t.layerEl.outerHTML).toBe(before)
    expect(findEl(t.layerEl, 'chip1')).not.toBeNull() // still on the table
    expect(findEl(t.layerEl, 'deck1').querySelector('.tspan_count').textContent).toBe('52')
  })

  test('a card is still accepted, and a container with no data-tt-matches still takes anything', async () => {
    const t = await table()
    t.place('bag1', 'bag', BAG_SVG, 1000, 100)
    t.place('chip1', 'chip', CHIP_SVG, 1500, 500)
    loose(t.place, 'card1', 1, 1)

    expect(() => reparentEl(t.layerEl, 'card1', 'deck1')).not.toThrow()
    expect(() => reparentEl(t.layerEl, 'chip1', 'bag1')).not.toThrow()
  })

  test('a selector that does not parse refuses everything, with a warning', async () => {
    const t = await table()
    t.place('bad', 'poker_deck', DECK_SVG.replace('data-tt-matches=".single_poker_card"', 'data-tt-matches=">>>"'), 1500, 100)
    loose(t.place, 'card1', 1, 1)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      expect(() => reparentEl(t.layerEl, 'card1', 'bad')).toThrow(/does not accept/)
    } finally { warn.mockRestore() }
  })
})

describe('poker_deck: drawing a nested card', () => {
  test('passes only what a card reads in initArgs, and the deck colour as the toy colour', async () => {
    const t = await table()
    const seen = []
    const spy = (e) => seen.push(e.detail)
    document.addEventListener('toy:add', spy)
    try { draw(t, 'deck1', { num: 2 }) } finally { document.removeEventListener('toy:add', spy) }

    expect(seen).toHaveLength(2)
    for (const detail of seen) {
      expect(Object.keys(detail.initArgs).sort()).toEqual(['deck', 'rank', 'suit', 'topSide'])
      expect(detail.color).toBe('#fa2020')
    }
    for (const card of onTable(t.layerEl)) expect(card.getAttribute('data-color')).toBe('#fa2020')
  })
})

describe('cloning (a Supply copying a pile)', () => {
  test('a cloned pile of two face-up aces of hearts has two face-up aces of hearts', async () => {
    const t = await table()
    const [a, b] = [loose(t.place, 'a', 1, 1), loose(t.place, 'b', 1, 1)]
    for (const card of [a, b]) globalThis.single_poker_card.flip_card_to_front(card)
    runInitializers(findEl(t.layerEl, 'pile1'), 'poker_card_pile', ['a', 'b'])
    const pile = findEl(t.layerEl, 'pile1')
    const state = (card) => ({
      face: `${card.dataset.suit}.${card.dataset.rank} ${card.querySelector('.tspan_rank').textContent}${card.querySelector('.tspan_suit').textContent}`,
      faceUp: !card.querySelector('.card_front + .card_back'),
    })

    const { id } = cloneToyAt(t.ydoc, t.layerEl, pile, pile, { authorId: AUTHOR, tableId: TABLE })

    const copy = t.layerEl.querySelector(`[data-id="${id}"]`)
    const cards = [...copy.querySelectorAll('.tt_contents > .toy')]
    expect(cards).toHaveLength(2)
    expect(cards.map(state)).toEqual([
      { face: '1.1 A♥', faceUp: true },
      { face: '1.1 A♥', faceUp: true },
    ])
    expect([...pile.querySelectorAll('.tt_contents > .toy')].map(state)).toEqual(cards.map(state)) // original untouched
  })
})

describe('dealing a nested card', () => {
  const faceDown = (card) => !!card.querySelector('.card_front + .card_back')

  test('a dealt card comes out face down, whatever the card template defaults to', async () => {
    const t = await table()
    draw(t, 'deck1', { num: 3 })
    const dealt = onTable(t.layerEl)
    expect(dealt).toHaveLength(3)
    expect(dealt.every(faceDown)).toBe(true)
  })
})

describe('created_deck: a deck made from a pile', () => {
  // A table as table() makes it, with created_deck's scripts loaded, and
  // cards a, b, c (bottom to top) in pile1.
  async function withPile() {
    const t = await table()
    t.place('cd0', 'created_deck', CREATED_SVG)
    activateLayerToyScripts(t.ydoc, t.layerEl)
    await new Promise(r => setTimeout(r, 0))
    deleteEl(t.layerEl, 'cd0')
    ;['a', 'b', 'c'].forEach((id, i) => loose(t.place, id, 2, i + 1))
    runInitializers(findEl(t.layerEl, 'pile1'), 'poker_card_pile', ['a', 'b', 'c'])
    return t
  }

  // A created_deck made from pile1 the way toy:add makes one.
  function fromPile(t, deckName = 'Tavern') {
    const placed = t.place('cd1', 'created_deck', CREATED_SVG)
    const el = placed.toyEl ?? placed
    runInitializers(el, 'created_deck', { name: deckName, from_pile: 'pile1' })
    return el
  }

  const cardIds = (layerEl, deckId) => toysIn(layerEl, deckId).map(c => c.getAttribute('data-id'))
  const faceDown = (card) => !!card.querySelector('.card_front + .card_back')

  test('is a toy type with an empty deck, but not a palette tool', () => {
    expect(toyTypeDef('created_deck').file).toBe('created_deck.svg')
    expect(paletteTools().map(t => t.toyType)).not.toContain('created_deck')
    expect(CREATED_SVG).toContain('<g class="tt_contents" data-tt-matches=".card"></g>')
  })

  test('both kinds of deck mark their root svg as card_deck', () => {
    for (const svg of [DECK_SVG, CREATED_SVG]) {
      const root = new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement
      expect(root.classList.contains('card_deck')).toBe(true)
    }
  })

  test('from_pile moves the pile\'s cards in, in order, homes them to the name, and deletes the pile', async () => {
    const t = await withPile()
    const deckEl = fromPile(t)
    expect(cardIds(t.layerEl, 'cd1')).toEqual(['a', 'b', 'c'])
    expect(inDeck(t.layerEl, 'cd1')).toHaveLength(3)
    for (const card of toysIn(t.layerEl, 'cd1')) {
      expect(card.getAttribute('data-home-deck')).toBe('Tavern')
      expect(faceDown(card)).toBe(true)
    }
    expect(findEl(t.layerEl, 'pile1')).toBeFalsy()
    expect(deckEl.querySelector('.deck_name_label .tt_name').textContent).toBe('Tavern')
    expect(deckEl.querySelector('.tspan_count').textContent).toBe('3')
  })

  test('a card drawn from it goes back with Return to deck', async () => {
    const t = await withPile()
    fromPile(t)
    invokeMenuAction(t.ydoc, t.layerEl, findEl(t.layerEl, 'cd1'), 'created_deck', 'Draw', undefined, AUTHOR, TABLE)
    const card = findEl(t.layerEl, 'c')
    expect(card.parentNode).toBe(t.layerEl)
    expect(cardIds(t.layerEl, 'cd1')).toEqual(['a', 'b'])
    giveBack(t, card)
    expect(cardIds(t.layerEl, 'cd1')).toEqual(['a', 'b', 'c'])
  })

  test('a name already used by another deck is allowed; Return to deck then refuses', async () => {
    const t = await withPile()
    fromPile(t, 'deck1')
    invokeMenuAction(t.ydoc, t.layerEl, findEl(t.layerEl, 'cd1'), 'created_deck', 'Draw', undefined, AUTHOR, TABLE)
    const errors = []
    const onError = (e) => { errors.push(e.detail.msg); e.detail.retval = {} }
    document.addEventListener('error', onError)
    try {
      giveBack(t, findEl(t.layerEl, 'c'))
    } finally {
      document.removeEventListener('error', onError)
    }
    expect(errors).toEqual(['Multiple "deck1" decks, consolidate first'])
    expect(findEl(t.layerEl, 'c').parentNode).toBe(t.layerEl)
  })

  test('a clone, initialized with no options, keeps its name and cards', async () => {
    const t = await withPile()
    const deckEl = fromPile(t)
    runInitializers(deckEl, 'created_deck', undefined)
    expect(cardIds(t.layerEl, 'cd1')).toEqual(['a', 'b', 'c'])
    expect(deckEl.querySelector('.deck_name_label .tt_name').textContent).toBe('Tavern')
  })

  const pileOf = (t) => findEl(t.layerEl, 'pile1')
  const createDeck = (t) =>
    invokeMenuAction(t.ydoc, t.layerEl, pileOf(t), 'poker_card_pile', 'Create New Deck', undefined, AUTHOR, TABLE)

  test('the pile offers Create New Deck only once it has a name, as a greyed spoke until then', async () => {
    const t = await withPile()
    const spokes = () => getRadialItems(pileOf(t)).filter(i => i.radial)
    expect(labels(pileOf(t))).not.toContain('Create New Deck')
    expect(spokes().map(i => [i.key, i.enabled])).toEqual([['Fan', true], ['Draw', true], ['Create New Deck', false]])
    editEl(pileOf(t), { name: 'Tavern' })
    expect(labels(pileOf(t))).toContain('Create New Deck')
    expect(spokes()[2].enabled).toBe(true)
    expect(getMenuActions(pileOf(t))[0].key).toBe('Fan')
  })

  test('a pile mixing types of card does not offer it', async () => {
    const t = await withPile()
    editEl(pileOf(t), { name: 'Tavern' })
    t.place('note', 'note_card', NOTE_SVG)
    reparentEl(t.layerEl, 'note', 'pile1')
    expect(pileOf(t).querySelector('[data-id="note"]')).toBeTruthy()
    expect(labels(pileOf(t))).not.toContain('Create New Deck')
  })

  test('it asks for one created_deck at the pile\'s centre, named after it, coloured like the bottom card', async () => {
    const t = await withPile()
    editEl(pileOf(t), { name: 'Tavern' })
    pileOf(t).querySelector('[data-id="a"]').setAttribute('data-color', '#2773ff')
    const svg = pileOf(t).querySelector(':scope > svg')
    const cx = parseFloat(svg.getAttribute('x')) + parseFloat(svg.getAttribute('width')) / 2
    const cy = parseFloat(svg.getAttribute('y')) + parseFloat(svg.getAttribute('height')) / 2
    const adds = []
    const record = (e) => { adds.push({ ...e.detail }); e.stopImmediatePropagation() }
    document.addEventListener('toy:add', record, { capture: true })
    try {
      createDeck(t)
    } finally { document.removeEventListener('toy:add', record, { capture: true }) }
    expect(adds).toHaveLength(1)
    expect(adds[0]).toMatchObject({
      toyType: 'created_deck', x: cx, y: cy, color: '#2773ff',
      initArgs: { name: 'Tavern', from_pile: 'pile1' },
    })
    // The pile itself moves and deletes nothing; that is the deck's initialize.
    expect(cardIds(t.layerEl, 'pile1')).toEqual(['a', 'b', 'c'])
  })

  test('Create New Deck turns the pile into a deck of its cards, homed to its name', async () => {
    const t = await withPile()
    editEl(pileOf(t), { name: 'Tavern' })
    createDeck(t)
    expect(pileOf(t)).toBeFalsy()
    const decks = [...t.layerEl.querySelectorAll(':scope > [data-toy-type="created_deck"]')]
    expect(decks).toHaveLength(1)
    const deckId = decks[0].getAttribute('data-id')
    expect(cardIds(t.layerEl, deckId)).toEqual(['a', 'b', 'c'])
    expect(toysIn(t.layerEl, deckId).every(c => c.getAttribute('data-home-deck') === 'Tavern')).toBe(true)
  })

  // pile1 emptied, then given note cards n1, n2, n3 (bottom to top).
  async function withNotePile() {
    const t = await withPile()
    for (const id of ['a', 'b', 'c']) deleteEl(t.layerEl, id)
    const notes = ['n1', 'n2', 'n3'].map(id => t.place(id, 'note_card', NOTE_SVG))
    activateLayerToyScripts(t.ydoc, t.layerEl)
    await new Promise(r => setTimeout(r, 0))
    notes.forEach(n => runInitializers(n.toyEl ?? n, 'note_card', { front_text: n.getAttribute?.('data-id') }))
    runInitializers(pileOf(t), 'poker_card_pile', ['n1', 'n2', 'n3'])
    editEl(pileOf(t), { name: 'Notes' })
    return t
  }
  const madeDeck = (t) => t.layerEl.querySelector(':scope > [data-toy-type="created_deck"]')
  const anyCards = (layerEl, deckId) => [...layerEl.querySelectorAll(`[data-id="${deckId}"] > svg > .tt_contents > .toy`)]
  const anyIds = (layerEl, deckId) => anyCards(layerEl, deckId).map(c => c.getAttribute('data-id'))

  test('a pile of note cards makes a deck of note cards, sized and labelled for them', async () => {
    const t = await withNotePile()
    expect(labels(pileOf(t))).toContain('Create New Deck')
    createDeck(t)
    const deckEl = madeDeck(t)
    const deckId = deckEl.getAttribute('data-id')
    expect(anyIds(t.layerEl, deckId)).toEqual(['n1', 'n2', 'n3'])
    expect(deckEl.querySelector('.tspan_count').textContent).toBe('3')
    for (const card of anyCards(t.layerEl, deckId)) {
      expect(faceDown(card)).toBe(true)
      expect(card.getAttribute('data-home-deck')).toBe('Notes')
    }
    expect(deckEl.querySelector('.tt_contents').getAttribute('data-tt-matches')).toBe('.note_card')
    // A note card is 150 x 100: the deck, its outline and its corners follow.
    const svg = deckEl.querySelector(':scope > svg')
    const { step } = globalThis.deck
    expect(parseFloat(svg.getAttribute('width'))).toBe(round2(150 + step(3).x * 2))
    expect(parseFloat(svg.getAttribute('height'))).toBe(round2(100 + step(3).y * 2))
    const outline = deckEl.querySelector('.deck_outline')
    expect([outline.getAttribute('width'), outline.getAttribute('height')]).toEqual(['150', '100'])
    expect(deckEl.querySelector(':scope > svg > .deck_name_label').getAttribute('transform')).toBe('translate(0 -50)')
    expect(deckEl.querySelector(':scope > svg > .deck_summary').getAttribute('transform')).toBe('translate(50 -50)')
  })

  test('a deck of note cards deals a note card, takes one back, and refuses a poker card', async () => {
    const t = await withNotePile()
    createDeck(t)
    const deckEl = madeDeck(t)
    const deckId = deckEl.getAttribute('data-id')
    invokeMenuAction(t.ydoc, t.layerEl, deckEl, 'created_deck', 'Draw', undefined, AUTHOR, TABLE)
    expect(findEl(t.layerEl, 'n3').parentNode).toBe(t.layerEl)
    const group = deckEl.querySelector('.tt_contents')
    expect(acceptsToy(group, findEl(t.layerEl, 'n3'))).toBe(true)
    reparentEl(t.layerEl, 'n3', deckId)
    expect(anyIds(t.layerEl, deckId)).toEqual(['n1', 'n2', 'n3'])
    const poker = loose(t.place, 'p1', 1, 1)
    expect(acceptsToy(group, poker)).toBe(false)
  })

  const returnNote = (t, card) =>
    invokeMenuAction(t.ydoc, t.layerEl, card, 'note_card', 'Return to deck', undefined, AUTHOR, TABLE)

  test('a note card drawn from its deck goes back with Return to deck', async () => {
    const t = await withNotePile()
    createDeck(t)
    const deckEl = madeDeck(t)
    invokeMenuAction(t.ydoc, t.layerEl, deckEl, 'created_deck', 'Draw', undefined, AUTHOR, TABLE)
    const card = findEl(t.layerEl, 'n3')
    expect(labels(card)).toContain('Return to deck')
    returnNote(t, card)
    expect(anyIds(t.layerEl, deckEl.getAttribute('data-id'))).toEqual(['n1', 'n2', 'n3'])
  })

  test('a poker deck and a note deck may share a name; each card goes back to the deck that takes it', async () => {
    const t = await withNotePile()
    editEl(pileOf(t), { name: 'deck1' })
    createDeck(t)
    const noteDeck = madeDeck(t)
    invokeMenuAction(t.ydoc, t.layerEl, noteDeck, 'created_deck', 'Draw', undefined, AUTHOR, TABLE)
    draw(t, 'deck1')
    const note = findEl(t.layerEl, 'n3')
    const poker = onTable(t.layerEl)[0]
    expect([note.getAttribute('data-home-deck'), poker.getAttribute('data-home-deck')]).toEqual(['deck1', 'deck1'])
    const errors = []
    const onError = (e) => { errors.push(e.detail.msg); e.detail.retval = {} }
    document.addEventListener('error', onError)
    try {
      returnNote(t, note)
      giveBack(t, poker)
    } finally { document.removeEventListener('error', onError) }
    expect(errors).toEqual([])
    expect(anyIds(t.layerEl, noteDeck.getAttribute('data-id'))).toEqual(['n1', 'n2', 'n3'])
    expect(inDeck(t.layerEl, 'deck1')).toHaveLength(52)
  })

  test('a poker-card deck keeps its corners where the file draws them', async () => {
    const t = await withPile()
    const deckEl = fromPile(t)
    expect(deckEl.querySelector(':scope > svg > .deck_name_label').hasAttribute('transform')).toBe(false)
    expect(deckEl.querySelector(':scope > svg > .deck_summary').hasAttribute('transform')).toBe(false)
    expect(deckEl.querySelector('.tt_contents').getAttribute('data-tt-matches')).toBe('.single_poker_card')
  })

  test('a poker deck no longer takes a note card', async () => {
    const t = await withNotePile()
    const note = pileOf(t).querySelector('[data-id="n1"]')
    expect(acceptsToy(findEl(t.layerEl, 'deck1').querySelector('.tt_contents'), note)).toBe(false)
  })

  test('a from_pile that is no longer on the table leaves an empty deck', async () => {
    const t = await withPile()
    deleteEl(t.layerEl, 'pile1')
    const deckEl = fromPile(t)
    expect(inDeck(t.layerEl, 'cd1')).toHaveLength(0)
    expect(deckEl.querySelector('.deck_name_label .tt_name').textContent).toBe('Tavern')
  })
})
