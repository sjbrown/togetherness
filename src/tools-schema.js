/**
 * tools-schema.js — the contract between tool registries and the UI
 *
 * The tool registries (toy_registry.js, layer_boun_pos.js) produce ToolDefs.
 * ui.js renders these generically — it never hard-codes a tool name beyond
 * 'select', and it never knows what options a given tool has.
 *
 * Drawing tools (rect, circle) no longer use this file for their schema —
 * that now lives in SHAPE_TYPES in layer_drawing.js.
 *
 * ── ToolDef ──────────────────────────────────────────────────────────────────
 *   {
 *     name:    string            unique tool id, e.g. 'd6'
 *     label:   string            short display label
 *     icon:    string            inline SVG markup
 *     layer:   string            which layer this tool belongs to
 *     options?: OptionField[]    declarative spec for the tool-options popover
 *     params?:  JSON Schema      the same, as a JSON Schema object (toys;
 *                                see "params" below)
 *   }
 *
 * ── OptionField ──────────────────────────────────────────────────────────────
 * Discriminated by `kind`. Each field also carries a `show` array (see
 * layer_drawing.js SHAPE_TYPES for the full `show` semantics):
 *
 *   { kind:'color-hsl',  key, label, show? }   — opaque color picker
 *   { kind:'color-hslo', key, label, show? }   — color picker + 'none' option
 *   { kind:'number', key, label, min?, max?, step?, show? }
 *     if both min and max present → range slider; otherwise → number input
 *   { kind:'bool', key, label, show? }          — checkbox
 *   { kind:'string', key, label, show?, readonly? } — text input; readonly
 *     displays the value without committing edits
 */

// ── params (JSON Schema) ─────────────────────────────────────────────────────
// A toy registry entry declares its tool's options as a JSON Schema object,
// `params`. Each property, in order, is one option:
//   type "string", format "color-hsl" | "color-hslo"  → kind of that name
//   type "string"                                      → kind 'string'
//   type "boolean"                                     → kind 'bool'
//   type "integer"                                     → kind 'number', step 1
//   type "number"                                      → kind 'number', step multipleOf
// title → label (default: the key), minimum → min, maximum → max,
// readOnly → readonly, x-show → show.

function paramField(key, prop) {
  const kind =
    prop.type === 'string'  ? (prop.format === 'color-hsl' || prop.format === 'color-hslo' ? prop.format : 'string') :
    prop.type === 'boolean' ? 'bool' :
    prop.type === 'integer' || prop.type === 'number' ? 'number' :
    null
  if (!kind) throw new Error(`param "${key}" has unsupported type ${JSON.stringify(prop.type)}`)
  const field = { kind, label: prop.title ?? key }
  if (kind === 'number') {
    if (prop.minimum !== undefined) field.min = prop.minimum
    if (prop.maximum !== undefined) field.max = prop.maximum
    const step = prop.type === 'integer' ? 1 : prop.multipleOf
    if (step !== undefined) field.step = step
  }
  if (prop.readOnly) field.readonly = true
  if (prop['x-show'] !== undefined) field.show = prop['x-show']
  return field
}

/**
 * params as ttStateSchema types: key → field spec, in property order, for
 * renderSchemaField. Throws on a type it can't render.
 */
export function paramFields(params) {
  return Object.fromEntries(Object.entries(params?.properties ?? {})
    .map(([key, prop]) => [key, paramField(key, prop)]))
}

/** Each param's default, keyed by param; params without one are left out. */
export function paramDefaults(params) {
  return Object.fromEntries(Object.entries(params?.properties ?? {})
    .filter(([, prop]) => prop.default !== undefined)
    .map(([key, prop]) => [key, prop.default]))
}

export const number = (key, label, { min, max, step = 1 } = {}) =>
  ({ kind: 'number', key, label, min, max, step });
export const bool   = (key, label) => ({ kind: 'bool', key, label });

// The 'select' tool is universal — every layer has it. Registries do NOT
// include it; App prepends it. Defined here so there's one canonical copy.
export const SELECT_TOOL = {
  name:  'select',
  label: 'Select',
  layer: '*',
  icon:  '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 3l15 9-6 1.5L11 20z"/></svg>',
  options: [
    { kind: 'bool', key: 'multi', label: 'Multi-select', show: ['add', 'addQuick'] },
  ],
};
