/**
 * ajv set up for registry.schema.json: draft 2020-12, its two color
 * formats, and x-show as a known keyword.
 */
import Ajv2020 from 'ajv/dist/2020.js'

// color: what colorMatrixValues() reads for a toy's tint, and the color
// picker writes without opacity (#rrggbb). Users' own colors are hsl().
const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i
const HSL = /^hsl\(\s*[\d.]+\s*,\s*[\d.]+%\s*,\s*[\d.]+%\s*\)$/
// color-alpha adds what the picker writes with opacity (#rrggbbaa), the
// hsla() it reads back, and the None button's 'none'.
const HEX8 = /^#[0-9a-f]{8}$/i
const HSLA = /^hsla\(\s*[\d.]+\s*,\s*[\d.]+%\s*,\s*[\d.]+%\s*,\s*[\d.]+\s*\)$/

export function makeAjv() {
  const ajv = new Ajv2020({ allErrors: true })
  ajv.addFormat('color', (v) => HEX.test(v) || HSL.test(v))
  ajv.addFormat('color-alpha', (v) => v === 'none' || HEX.test(v) || HEX8.test(v) || HSL.test(v) || HSLA.test(v))
  ajv.addKeyword({ keyword: 'x-show' })
  return ajv
}
