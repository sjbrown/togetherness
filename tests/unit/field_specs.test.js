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

describe('drawing fields', () => {
  test.each(Object.keys(SHAPE_TYPES))('%s', (type) => expectValidFields(SHAPE_TYPES[type].schema.types))
})

describe('boundary and position fields', () => {
  test.each(Object.keys(BOUN_POS_TYPES))('%s', (type) => expectValidFields(BOUN_POS_TYPES[type].schema.types))
})

test('Select tool params', () => expectValidFields(SELECT_TOOL.params.properties))
