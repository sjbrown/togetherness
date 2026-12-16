/**
 * toy_registry.js — the toy types a table can place, read from registry
 * JSON files.
 *
 * index.html loads the table's registries before boot(), and boot() makes
 * the result the page's registry with setToyRegistry(). A page holds one
 * table (a table switch reloads it), so the page's registry is the table's.
 *
 * ── Registry file ────────────────────────────────────────────────────────────
 *   { "types": { <toyType>: Entry, ... } }       key order is palette order
 *
 *   Entry {
 *     label:    string        display label
 *     file:     string        the toy's SVG, relative to the registry file
 *     tool?:    string        tool id, if not the toyType
 *     palette?: false         placeable by toys, but not offered as a tool
 *     params?:  JSON Schema   the tool's options, as an object schema
 *   }
 *
 * params.properties, in order, are the tool's options. Each property is
 *   { type, title?, default?, format?, minimum?, maximum?, multipleOf?,
 *     readOnly?, x-show? }
 * and becomes an OptionField (tools-schema.js):
 *   type "string", format "color-hsl" | "color-hslo"  → kind of that name
 *   type "string"                                      → kind 'string'
 *   type "boolean"                                     → kind 'bool'
 *   type "integer"                                     → kind 'number', step 1
 *   type "number"                                      → kind 'number', step multipleOf
 * title → label, readOnly → readonly, x-show → show; each default goes
 * into the ToolDef's defaults.
 *
 * Each entry becomes a ToolDef with `toyType` and `url` (the SVG's URL).
 */

export const LOCAL_TOY_REGISTRY_URL = 'toy/registry.json'

// A file path relative to the registry's own URL; absolute paths and URLs
// pass through. String-joined so a relative registry yields relative URLs.
function resolveFile(registryUrl, file) {
  if (/^([a-z][a-z\d+.-]*:|\/)/i.test(file)) return file
  return registryUrl.slice(0, registryUrl.lastIndexOf('/') + 1) + file
}

function paramToOption(where, key, prop) {
  const kind =
    prop.type === 'string'  ? (prop.format === 'color-hsl' || prop.format === 'color-hslo' ? prop.format : 'string') :
    prop.type === 'boolean' ? 'bool' :
    prop.type === 'integer' || prop.type === 'number' ? 'number' :
    null
  if (!kind) throw new Error(`${where}: param "${key}" has unsupported type ${JSON.stringify(prop.type)}`)
  const option = { kind, key, label: prop.title ?? key }
  if (kind === 'number') {
    if (prop.minimum !== undefined) option.min = prop.minimum
    if (prop.maximum !== undefined) option.max = prop.maximum
    const step = prop.type === 'integer' ? 1 : prop.multipleOf
    if (step !== undefined) option.step = step
  }
  if (prop.readOnly) option.readonly = true
  if (prop['x-show'] !== undefined) option.show = prop['x-show']
  return option
}

function paramsToOptions(where, params) {
  const defaults = {}
  const options = []
  for (const [key, prop] of Object.entries(params?.properties ?? {})) {
    options.push(paramToOption(where, key, prop))
    if (prop.default !== undefined) defaults[key] = prop.default
  }
  return { defaults, options }
}

function entryToDef(registryUrl, toyType, entry) {
  const where = `toy registry ${registryUrl}: "${toyType}"`
  if (typeof entry?.label !== 'string' || typeof entry?.file !== 'string') {
    throw new Error(`${where} needs a label and a file`)
  }
  const url = resolveFile(registryUrl, entry.file)
  const { defaults, options } = paramsToOptions(where, entry.params)
  return {
    name:     entry.tool ?? toyType,
    toyType,
    file:     entry.file,
    url,
    label:    entry.label,
    iconUrl:  url,
    layer:    'toys',
    defaults,
    options,
  }
}

/**
 * Build a registry from parsed registry files, in order: [{ url, json }].
 * Returns { types: toyType → ToolDef, palette: ToolDef[] }. A toyType
 * defined by two files throws.
 */
export function buildToyRegistry(sources) {
  const types = {}
  const palette = []
  for (const { url, json } of sources) {
    for (const [toyType, entry] of Object.entries(json?.types ?? {})) {
      if (types[toyType]) throw new Error(`toy registry ${url}: "${toyType}" is already registered`)
      const def = entryToDef(url, toyType, entry)
      types[toyType] = def
      if (entry.palette !== false) palette.push(def)
    }
  }
  return { types, palette }
}

/**
 * Fetch and build a registry from registry file URLs. A URL listed twice
 * is loaded once.
 */
export async function loadToyRegistry(urls) {
  const unique = [...new Set(urls)]
  const sources = await Promise.all(unique.map(async (url) => {
    const res = await fetch(url)
    if (!res.ok) throw new Error(`failed to load toy registry ${url}: ${res.status}`)
    return { url, json: await res.json() }
  }))
  return buildToyRegistry(sources)
}

// ── The page's registry ──────────────────────────────────────────────────────

let _registry = null

/** Install the page's registry. Once per page: a second call throws. */
export function setToyRegistry(registry) {
  if (!registry) throw new Error('setToyRegistry needs a registry')
  if (_registry) throw new Error('toy registry is already set for this page')
  _registry = registry
}

/** Tests only. */
export function _resetToyRegistry() { _registry = null }

export function toyTypeDef(toyType) {
  return _registry?.types[toyType]
}

export function registeredToyTypes() {
  return Object.keys(_registry?.types ?? {})
}

export function paletteTools() {
  return _registry?.palette ?? []
}
