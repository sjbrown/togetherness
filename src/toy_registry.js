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
 * params is described in tools-schema.js.
 *
 * Each entry becomes a ToolDef with `toyType`, `url` (the SVG's URL) and
 * `params` as written.
 */

export const LOCAL_TOY_REGISTRY_URL = 'toy/registry.json'

const PARAM_TYPES = ['string', 'boolean', 'integer', 'number']

// A file path relative to the registry's own URL; absolute paths and URLs
// pass through. String-joined so a relative registry yields relative URLs.
function resolveFile(registryUrl, file) {
  if (/^([a-z][a-z\d+.-]*:|\/)/i.test(file)) return file
  return registryUrl.slice(0, registryUrl.lastIndexOf('/') + 1) + file
}

function entryToDef(registryUrl, toyType, entry) {
  const where = `toy registry ${registryUrl}: "${toyType}"`
  if (typeof entry?.label !== 'string' || typeof entry?.file !== 'string') {
    throw new Error(`${where} needs a label and a file`)
  }
  // Fail at load, not at first render, on a param the UI can't show.
  for (const [key, prop] of Object.entries(entry.params?.properties ?? {})) {
    if (!PARAM_TYPES.includes(prop.type)) throw new Error(`${where}: param "${key}" has unsupported type ${JSON.stringify(prop.type)}`)
  }
  const url = resolveFile(registryUrl, entry.file)
  return {
    name:     entry.tool ?? toyType,
    toyType,
    file:     entry.file,
    url,
    label:    entry.label,
    iconUrl:  url,
    layer:    'toys',
    params:   entry.params ?? { type: 'object', properties: {} },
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
