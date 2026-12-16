import { describe, it, expect } from 'vitest'
import { paramFields, paramDefaults } from '../../src/tools-schema.js'

const params = (properties) => ({ type: 'object', properties })
const field = (prop) => paramFields(params({ k: prop })).k

describe('paramFields', () => {
  it('maps each type and format to a kind', () => {
    expect(field({ type: 'string', format: 'color-hsl' }).kind).toBe('color-hsl')
    expect(field({ type: 'string', format: 'color-hslo' }).kind).toBe('color-hslo')
    expect(field({ type: 'string' }).kind).toBe('string')
    expect(field({ type: 'string', format: 'email' }).kind).toBe('string')
    expect(field({ type: 'boolean' }).kind).toBe('bool')
    expect(field({ type: 'integer' }).kind).toBe('number')
    expect(field({ type: 'number' }).kind).toBe('number')
  })

  it('maps an integer range to a whole-step slider', () => {
    expect(field({ type: 'integer', minimum: 1, maximum: 6 })).toEqual({ kind: 'number', label: 'k', min: 1, max: 6, step: 1 })
  })

  it("uses multipleOf as a number's step, and none without it", () => {
    expect(field({ type: 'number', minimum: 0, maximum: 10, multipleOf: 0.5 }).step).toBe(0.5)
    expect(field({ type: 'number' })).toEqual({ kind: 'number', label: 'k' })
  })

  it('maps title, readOnly and x-show', () => {
    expect(field({ type: 'string', title: 'Name', readOnly: true, 'x-show': ['edit'] }))
      .toEqual({ kind: 'string', label: 'Name', readonly: true, show: ['edit'] })
  })

  it('labels an untitled param with its key', () => {
    expect(field({ type: 'boolean' }).label).toBe('k')
  })

  it('keeps property order', () => {
    expect(Object.keys(paramFields(params({ b: { type: 'integer' }, a: { type: 'boolean' }, c: { type: 'string' } }))))
      .toEqual(['b', 'a', 'c'])
  })

  it('is empty for missing params', () => {
    expect(paramFields(undefined)).toEqual({})
    expect(paramFields(params({}))).toEqual({})
  })

  it('throws on an unsupported type', () => {
    expect(() => field({ type: 'array' })).toThrow(/param "k" has unsupported type "array"/)
    expect(() => field({})).toThrow(/param "k" has unsupported type undefined/)
  })
})

describe('paramDefaults', () => {
  it('collects each default, leaving out params without one', () => {
    expect(paramDefaults(params({
      b: { type: 'integer', default: 2 },
      a: { type: 'boolean' },
      c: { type: 'string', default: '' },
      d: { type: 'boolean', default: false },
    }))).toEqual({ b: 2, c: '', d: false })
  })

  it('is empty for missing params', () => {
    expect(paramDefaults(undefined)).toEqual({})
  })

  it('returns a fresh object each call', () => {
    const p = params({ a: { type: 'integer', default: 1 } })
    expect(paramDefaults(p)).not.toBe(paramDefaults(p))
  })
})
