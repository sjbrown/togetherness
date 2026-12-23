// @vitest-environment jsdom
// Every field the UI renders, from every producer, is a JSON Schema
// property of the kind a registry param may be (registry.schema.json's
// $defs/param): toys' Edit-panel fields (their own color and name plus
// editableFields()), drawing and boundary/position schemas, and the
// Select tool's params.
import * as fs from 'fs'
import * as path from 'path'
import { fileURLToPath } from 'url'
import * as Y from 'yjs'
import { describe, test, expect, vi, beforeAll, afterAll } from 'vitest'
import { makeAjv } from '../helpers/registry-ajv.js'
import { ensureLayerId } from '../../src/op_layers.js'
import {
  TOYS_LAYER, addToyEl, activateToyScripts, fetchToySvgText, runInitializers, toolInitArgs, getTtStateSchema,
} from '../../src/layer_toys.js'
import { registeredToyTypes, toyTypeDef } from '../../src/toy_registry.js'
import { SELECT_TOOL, paramDefaults } from '../../src/tools-schema.js'
import { SHAPE_TYPES } from '../../src/layer_drawing.js'
import { BOUN_POS_TYPES } from '../../src/layer_boun_pos.js'

const SVG_NS = 'http://www.w3.org/2000/svg'
const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src')
const SCHEMA = JSON.parse(fs.readFileSync(path.join(SRC, 'toy/registry.schema.json'), 'utf8'))

const ajv = makeAjv()
ajv.addSchema(SCHEMA, 'registry')
const validateParam = ajv.getSchema('registry#/$defs/param')

function expectValidFields(types) {
  for (const [key, prop] of Object.entries(types)) {
    validateParam(prop)
    expect({ key, errors: validateParam.errors ?? [] }).toEqual({ key, errors: [] })
  }
}

beforeAll(() => {
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    const text = fs.readFileSync(path.join(SRC, url), 'utf8')
    return { ok: true, text: async () => text }
  }))
})
afterAll(() => vi.unstubAllGlobals())

// The Edit-panel fields of a toyType placed with its default options.
async function editTypes(toyType) {
  const ydoc = new Y.Doc()
  const layerEl = document.createElementNS(SVG_NS, 'g')
  layerEl.id = 'toys-layer'
  ensureLayerId(layerEl, TOYS_LAYER)
  const toyEl = addToyEl(ydoc, layerEl, { id: `t-${toyType}`, toyType, x: 100, y: 100, color: '#888888' }, await fetchToySvgText(toyType))
  await activateToyScripts(ydoc, toyType)
  const def = toyTypeDef(toyType)
  runInitializers(toyEl, toyType, toolInitArgs(def, paramDefaults(def.params), '#888888'))
  return getTtStateSchema(toyEl).types
}

describe('toy Edit-panel fields', () => {
  test.each(registeredToyTypes())('%s', async (toyType) => {
    expectValidFields(await editTypes(toyType))
  })

  test("color takes the registry param's title", async () => {
    expect((await editTypes('dice_d6')).color).toMatchObject({ type: 'string', format: 'color', title: 'Die color' })
  })

  test('the registry can hide the color of a toy that has a color filter', async () => {
    expect(await editTypes('supply')).not.toHaveProperty('color')
  })

  test('color and name are offered by a colorable, named toy whose registry entry declares neither', async () => {
    const { color, name } = await editTypes('created_deck')
    expect(color).toMatchObject({ format: 'color', title: 'Color' })
    expect(name).toMatchObject({ type: 'string', title: 'Name' })
  })

  test('a toy without a color filter gets no built-in color', async () => {
    expect(await editTypes('hex_tile')).not.toHaveProperty('color')
  })
})

test('every toy Edit-panel field has a title', async () => {
  for (const toyType of registeredToyTypes()) {
    for (const [key, type] of Object.entries(await editTypes(toyType))) {
      expect({ toyType, key, title: type.title }).toEqual({ toyType, key, title: expect.any(String) })
    }
  }
})

test("editableFields gets the registry params that show in the Edit panel, as copies", async () => {
  await activateToyScripts(new Y.Doc(), 'poker_deck')
  const { properties } = toyTypeDef('poker_deck').params
  const editableFields = vi.spyOn(globalThis.poker_deck, 'editableFields')
  await editTypes('poker_deck')
  const defaults = editableFields.mock.calls[0][1]
  editableFields.mockRestore()
  expect(defaults).toEqual({ color: properties.color, show_count: properties.show_count, show_deck_name: properties.show_deck_name })
  expect(defaults.show_count).not.toBe(properties.show_count)
})

// Registry params the Edit panel offers under another key.
const EDITED_AS = { poker_deck: { deck_name: 'name' } }

describe("a registry param's x-show says whether the Edit panel offers it", () => {
  test.each(registeredToyTypes())('%s', async (toyType) => {
    const params = Object.entries(toyTypeDef(toyType).params.properties)
      .filter(([key]) => !EDITED_AS[toyType]?.[key])
    const declared = params.filter(([, p]) => !p['x-show'] || p['x-show'].includes('edit')).map(([key]) => key)
    const types = await editTypes(toyType)
    expect(params.map(([key]) => key).filter(key => key in types)).toEqual(declared)
    for (const renamed of Object.values(EDITED_AS[toyType] ?? {})) expect(types).toHaveProperty(renamed)
  })
})

// The Tools panel's ranges are static; the toy's own are authoritative.
test("a param's range in the registry matches the toy's Edit-panel range", async () => {
  for (const toyType of registeredToyTypes()) {
    const types = await editTypes(toyType)
    for (const [key, param] of Object.entries(toyTypeDef(toyType).params.properties)) {
      if (!types[key]) continue
      expect({ toyType, key, min: types[key].minimum, max: types[key].maximum })
        .toEqual({ toyType, key, min: param.minimum, max: param.maximum })
    }
  }
})

describe('drawing fields', () => {
  test.each(Object.keys(SHAPE_TYPES))('%s', (type) => expectValidFields(SHAPE_TYPES[type].schema.types))
})

describe('boundary and position fields', () => {
  test.each(Object.keys(BOUN_POS_TYPES))('%s', (type) => expectValidFields(BOUN_POS_TYPES[type].schema.types))
})

test('Select tool params', () => expectValidFields(SELECT_TOOL.params.properties))
