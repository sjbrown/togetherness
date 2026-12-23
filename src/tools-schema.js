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
 *     params?: JSON Schema       the tool's options, as an object schema
 *   }
 *
 * ── params ───────────────────────────────────────────────────────────────────
 * Each property, in order, is one option, and is what ui.js's
 * renderSchemaField takes. Keywords read: type ("string", "boolean",
 * "integer", "number"), format ("color", "color-alpha"), title,
 * default, minimum, maximum, multipleOf, readOnly, x-show.
 */

/** Each param's default, keyed by param; params without one are left out. */
export function paramDefaults(params) {
  return Object.fromEntries(Object.entries(params?.properties ?? {})
    .filter(([, prop]) => prop.default !== undefined)
    .map(([key, prop]) => [key, prop.default]))
}

// The 'select' tool is universal — every layer has it. Registries do NOT
// include it; App prepends it. Defined here so there's one canonical copy.
export const SELECT_TOOL = {
  name:  'select',
  label: 'Select',
  layer: '*',
  icon:  '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 3l15 9-6 1.5L11 20z"/></svg>',
  params: {
    type: 'object',
    properties: {
      multi: { title: 'Multi-select', type: 'boolean', 'x-show': ['add', 'readyMenu:add'] },
    },
  },
};
