// @vitest-environment jsdom
// The registry's color formats, as the test helper checks them, accept
// what the app actually produces for them.
import { describe, test, expect } from 'vitest'
import { makeAjv } from '../helpers/registry-ajv.js'
import { entityGradient } from '../../src/entity_gradient.js'
import '../../src/ui_component/color-picker.js'

const ajv = makeAjv()
const color = ajv.compile({ type: 'string', format: 'color' })
const colorAlpha = ajv.compile({ type: 'string', format: 'color-alpha' })

function pickerAt(h, s, l, a) {
  const picker = document.createElement('color-picker')
  picker.selectedColor = { h, s, l, a }
  return picker
}

describe('color', () => {
  test.each(['#fff', '#f8f8e5', 'hsl(210, 60%, 45%)'])('accepts %s', (v) => expect(color(v)).toBe(true))
  test.each(['#ff000080', 'none', 'hsla(210, 60%, 45%, 0.5)', 'red', 'rgb(1, 2, 3)', '#ff00'])('rejects %s', (v) => expect(color(v)).toBe(false))

  test("accepts the picker's opaque value and a user's own color", () => {
    expect(color(pickerAt(210, 60, 45, 100).getSelectedHex())).toBe(true)
    expect(color(entityGradient('Bailey').c1)).toBe(true)
  })
})

describe('color-alpha', () => {
  test.each(['#fff', '#f8f8e5', '#ff000080', 'hsl(210, 60%, 45%)', 'hsla(210, 60%, 45%, 0.5)', 'none'])('accepts %s', (v) => expect(colorAlpha(v)).toBe(true))
  test.each(['red', 'rgb(1, 2, 3)', '#ff00', 'transparent'])('rejects %s', (v) => expect(colorAlpha(v)).toBe(false))

  test("accepts the picker's value with opacity", () => {
    expect(colorAlpha(pickerAt(210, 60, 45, 50).getSelectedHex8())).toBe(true)
  })
})
