/**
 * ajv set up for registry.schema.json: draft 2020-12, its two color
 * formats, and x-show as a known keyword.
 */
import Ajv2020 from 'ajv/dist/2020.js'

// The color strings colorMatrixValues() and the color picker accept.
const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i
const HSL = /^hsl\(\s*[\d.]+[,\s]+[\d.]+%[,\s]+[\d.]+%\s*\)$/
const HSLA = /^hsla\(\s*[\d.]+[,\s]+[\d.]+%[,\s]+[\d.]+%[,\s/]+[\d.]+%?\s*\)$/

export function makeAjv() {
  const ajv = new Ajv2020({ allErrors: true })
  ajv.addFormat('color-hsl', (v) => HEX.test(v) || HSL.test(v))
  ajv.addFormat('color-hslo', (v) => v === 'none' || HEX.test(v) || HSL.test(v) || HSLA.test(v))
  ajv.addKeyword({ keyword: 'x-show' })
  return ajv
}
