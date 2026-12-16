import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import Ajv2020 from 'ajv/dist/2020.js'

const read = (path) => JSON.parse(readFileSync(new URL(`../../src/toy/${path}`, import.meta.url), 'utf8'))
const REGISTRY = read('registry.json')
const SCHEMA = read('registry.schema.json')

// The color strings colorMatrixValues() and the color picker accept.
const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i
const HSL = /^hsl\(\s*[\d.]+[,\s]+[\d.]+%[,\s]+[\d.]+%\s*\)$/
const HSLA = /^hsla\(\s*[\d.]+[,\s]+[\d.]+%[,\s]+[\d.]+%[,\s/]+[\d.]+%?\s*\)$/

function makeAjv() {
  const ajv = new Ajv2020({ allErrors: true })
  ajv.addFormat('color-hsl', (v) => HEX.test(v) || HSL.test(v))
  ajv.addFormat('color-hslo', (v) => v === 'none' || HEX.test(v) || HSL.test(v) || HSLA.test(v))
  ajv.addKeyword({ keyword: 'x-show' })
  return ajv
}

const validateRegistry = makeAjv().compile(SCHEMA)
const isValid = (registry) => validateRegistry(registry)
const withParam = (prop) => ({ types: { t: { label: 'T', file: 't.svg', params: { type: 'object', properties: { k: prop } } } } })

describe('registry.json', () => {
  it('matches registry.schema.json', () => {
    const ok = validateRegistry(REGISTRY)
    expect(validateRegistry.errors ?? []).toEqual([])
    expect(ok).toBe(true)
  })

  // Each entry's params is a JSON Schema in its own right: its defaults
  // must satisfy it (ranges, types and color formats).
  describe.each(Object.entries(REGISTRY.types).filter(([, e]) => e.params))('%s params', (_toyType, entry) => {
    it('accept their own defaults', () => {
      const validate = makeAjv().compile(entry.params)
      const defaults = Object.fromEntries(Object.entries(entry.params.properties)
        .filter(([, p]) => p.default !== undefined)
        .map(([key, p]) => [key, p.default]))
      validate(defaults)
      expect(validate.errors ?? []).toEqual([])
    })
  })
})

describe('registry.schema.json', () => {
  it('accepts an entry with only a label and a file', () => {
    expect(isValid({ types: { t: { label: 'T', file: 't.svg' } } })).toBe(true)
  })

  it('accepts every supported param', () => {
    expect(isValid(withParam({ type: 'string', format: 'color-hsl', default: '#fff', 'x-show': ['add', 'addQuick'] }))).toBe(true)
    expect(isValid(withParam({ type: 'string', format: 'color-hslo', default: 'none' }))).toBe(true)
    expect(isValid(withParam({ type: 'string', readOnly: true, title: 'Name' }))).toBe(true)
    expect(isValid(withParam({ type: 'boolean', default: false }))).toBe(true)
    expect(isValid(withParam({ type: 'integer', minimum: 1, maximum: 6, default: 3 }))).toBe(true)
    expect(isValid(withParam({ type: 'number', minimum: 0.5, maximum: 10, multipleOf: 0.5 }))).toBe(true)
  })

  it('rejects an entry missing its label or file', () => {
    expect(isValid({ types: { t: { file: 't.svg' } } })).toBe(false)
    expect(isValid({ types: { t: { label: 'T' } } })).toBe(false)
  })

  it('rejects unknown keys', () => {
    expect(isValid({ types: {}, extra: 1 })).toBe(false)
    expect(isValid({ types: { t: { label: 'T', file: 't.svg', defaults: {} } } })).toBe(false)
    expect(isValid(withParam({ type: 'string', enum: ['a'] }))).toBe(false)
  })

  it('rejects palette: true', () => {
    expect(isValid({ types: { t: { label: 'T', file: 't.svg', palette: true } } })).toBe(false)
  })

  it('rejects unsupported types and formats', () => {
    expect(isValid(withParam({ type: 'array' }))).toBe(false)
    expect(isValid(withParam({}))).toBe(false)
    expect(isValid(withParam({ type: 'string', format: 'email' }))).toBe(false)
  })

  it('rejects keywords that do not fit the type', () => {
    expect(isValid(withParam({ type: 'integer', format: 'color-hsl' }))).toBe(false)
    expect(isValid(withParam({ type: 'boolean', readOnly: true }))).toBe(false)
    expect(isValid(withParam({ type: 'string', minimum: 1 }))).toBe(false)
    expect(isValid(withParam({ type: 'boolean', maximum: 1 }))).toBe(false)
    expect(isValid(withParam({ type: 'integer', multipleOf: 2 }))).toBe(false)
    expect(isValid(withParam({ type: 'integer', minimum: 0.5 }))).toBe(false)
  })

  it('rejects a default of the wrong type', () => {
    expect(isValid(withParam({ type: 'string', default: 1 }))).toBe(false)
    expect(isValid(withParam({ type: 'boolean', default: 'yes' }))).toBe(false)
    expect(isValid(withParam({ type: 'integer', default: 1.5 }))).toBe(false)
    expect(isValid(withParam({ type: 'number', default: '1' }))).toBe(false)
  })

  it('rejects unknown x-show surfaces', () => {
    expect(isValid(withParam({ type: 'boolean', 'x-show': ['menu'] }))).toBe(false)
    expect(isValid(withParam({ type: 'boolean', 'x-show': ['add', 'add'] }))).toBe(false)
  })
})

describe('a params schema', () => {
  it('rejects a default outside its range or format', () => {
    const validate = makeAjv().compile({ type: 'object', properties: {
      n: { type: 'integer', minimum: 1, maximum: 6 },
      c: { type: 'string', format: 'color-hsl' },
    } })
    expect(validate({ n: 7 })).toBe(false)
    expect(validate({ c: 'none' })).toBe(false)
    expect(validate({ n: 6, c: 'hsl(10, 50%, 50%)' })).toBe(true)
  })
})
