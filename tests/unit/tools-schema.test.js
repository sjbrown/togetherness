import { describe, it, expect } from 'vitest'
import { paramDefaults } from '../../src/tools-schema.js'

const params = (properties) => ({ type: 'object', properties })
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
