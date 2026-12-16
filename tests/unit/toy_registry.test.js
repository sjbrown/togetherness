import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import {
  LOCAL_TOY_REGISTRY_URL, buildToyRegistry, loadToyRegistry,
  setToyRegistry, _resetToyRegistry, toyTypeDef, registeredToyTypes, paletteTools,
} from '../../src/toy_registry.js'

const LOCAL_JSON = JSON.parse(readFileSync(new URL('../../src/toy/registry.json', import.meta.url), 'utf8'))

const json = (types) => ({ types })

describe('buildToyRegistry', () => {
  it('turns an entry into a ToolDef', () => {
    const { types } = buildToyRegistry([{ url: 'toy/registry.json', json: json({
      chip: { label: 'Chip', file: 'chip.svg', params: { type: 'object', properties: {
        fill: { title: 'Color', type: 'string', format: 'color-hsl', default: '#00f' },
      } } },
    }) }])
    expect(types.chip).toEqual({
      name: 'chip', toyType: 'chip', file: 'chip.svg', url: 'toy/chip.svg',
      label: 'Chip', iconUrl: 'toy/chip.svg', layer: 'toys',
      defaults: { fill: '#00f' }, options: [{ kind: 'color-hsl', key: 'fill', label: 'Color' }],
    })
  })

  it('defaults to no params and no options', () => {
    const { types } = buildToyRegistry([{ url: 'r.json', json: json({ stack: { label: 'Stack', file: 'stack.svg' } }) }])
    expect(types.stack.defaults).toEqual({})
    expect(types.stack.options).toEqual([])
  })

  it('uses tool as the tool name when given', () => {
    const { types } = buildToyRegistry([{ url: 'r.json', json: json({ dice_d6: { tool: 'd6', label: 'D6', file: 'd6.svg' } }) }])
    expect(types.dice_d6.name).toBe('d6')
    expect(types.dice_d6.toyType).toBe('dice_d6')
  })

  it('resolves files against the registry URL', () => {
    const at = (url, file) => buildToyRegistry([{ url, json: json({ t: { label: 'T', file } }) }]).types.t.url
    expect(at('toy/registry.json', 'a.svg')).toBe('toy/a.svg')
    expect(at('registry.json', 'a.svg')).toBe('a.svg')
    expect(at('https://example.com/toys/registry.json', 'a.svg')).toBe('https://example.com/toys/a.svg')
    expect(at('toy/registry.json', '/elsewhere/a.svg')).toBe('/elsewhere/a.svg')
    expect(at('toy/registry.json', 'https://cdn.example.com/a.svg')).toBe('https://cdn.example.com/a.svg')
  })

  it('keeps file order as palette order and leaves out palette: false', () => {
    const { palette, types } = buildToyRegistry([{ url: 'r.json', json: json({
      b: { label: 'B', file: 'b.svg' },
      hidden: { label: 'H', file: 'h.svg', palette: false },
      a: { label: 'A', file: 'a.svg' },
    }) }])
    expect(palette.map(d => d.toyType)).toEqual(['b', 'a'])
    expect(palette[0]).toBe(types.b)
    expect(types.hidden).toBeDefined()
  })

  it('appends later files after earlier ones', () => {
    const { palette } = buildToyRegistry([
      { url: 'one.json', json: json({ a: { label: 'A', file: 'a.svg' } }) },
      { url: 'two.json', json: json({ b: { label: 'B', file: 'b.svg' } }) },
    ])
    expect(palette.map(d => d.url)).toEqual(['a.svg', 'b.svg'])
  })

  describe('params', () => {
    const optionsOf = (properties) => buildToyRegistry([{ url: 'r.json', json: json({
      t: { label: 'T', file: 't.svg', params: { type: 'object', properties } },
    }) }]).types.t
    const option = (prop) => optionsOf({ k: prop }).options[0]

    it('maps each type and format to a kind', () => {
      expect(option({ type: 'string', format: 'color-hsl' }).kind).toBe('color-hsl')
      expect(option({ type: 'string', format: 'color-hslo' }).kind).toBe('color-hslo')
      expect(option({ type: 'string' }).kind).toBe('string')
      expect(option({ type: 'string', format: 'email' }).kind).toBe('string')
      expect(option({ type: 'boolean' }).kind).toBe('bool')
      expect(option({ type: 'integer' }).kind).toBe('number')
      expect(option({ type: 'number' }).kind).toBe('number')
    })

    it('maps an integer range to a whole-step slider', () => {
      expect(option({ type: 'integer', minimum: 1, maximum: 6 })).toEqual({ kind: 'number', key: 'k', label: 'k', min: 1, max: 6, step: 1 })
    })

    it('uses multipleOf as a number\'s step, and none without it', () => {
      expect(option({ type: 'number', minimum: 0, maximum: 10, multipleOf: 0.5 }).step).toBe(0.5)
      expect(option({ type: 'number' })).toEqual({ kind: 'number', key: 'k', label: 'k' })
    })

    it('maps title, readOnly and x-show', () => {
      expect(option({ type: 'string', title: 'Name', readOnly: true, 'x-show': ['edit'] }))
        .toEqual({ kind: 'string', key: 'k', label: 'Name', readonly: true, show: ['edit'] })
    })

    it('labels an untitled option with its key', () => {
      expect(option({ type: 'boolean' }).label).toBe('k')
    })

    it('keeps property order as option order and collects defaults', () => {
      const def = optionsOf({
        b: { type: 'integer', default: 2 },
        a: { type: 'boolean' },
        c: { type: 'string', default: '' },
      })
      expect(def.options.map(o => o.key)).toEqual(['b', 'a', 'c'])
      expect(def.defaults).toEqual({ b: 2, c: '' })
    })

    it('throws on an unsupported type', () => {
      expect(() => option({ type: 'array' })).toThrow(/"t": param "k" has unsupported type "array"/)
      expect(() => option({})).toThrow(/param "k" has unsupported type undefined/)
    })
  })

  it('throws on a toyType defined twice', () => {
    expect(() => buildToyRegistry([
      { url: 'one.json', json: json({ a: { label: 'A', file: 'a.svg' } }) },
      { url: 'two.json', json: json({ a: { label: 'A2', file: 'a.svg' } }) },
    ])).toThrow(/two\.json.*"a" is already registered/)
  })

  it('throws on an entry without a label or file', () => {
    expect(() => buildToyRegistry([{ url: 'r.json', json: json({ a: { file: 'a.svg' } }) }])).toThrow(/"a" needs a label and a file/)
    expect(() => buildToyRegistry([{ url: 'r.json', json: json({ a: { label: 'A' } }) }])).toThrow(/"a" needs a label and a file/)
  })
})

describe('loadToyRegistry', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('fetches each URL once and builds from them in order', async () => {
    const files = {
      'one.json': json({ a: { label: 'A', file: 'a.svg' } }),
      'two.json': json({ b: { label: 'B', file: 'b.svg' } }),
    }
    const fetch = vi.fn(async (url) => ({ ok: true, json: async () => files[url] }))
    vi.stubGlobal('fetch', fetch)
    const { palette } = await loadToyRegistry(['one.json', 'two.json', 'one.json'])
    expect(fetch.mock.calls.map(c => c[0])).toEqual(['one.json', 'two.json'])
    expect(palette.map(d => d.toyType)).toEqual(['a', 'b'])
  })

  it('rejects when a registry file fails to load', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404 })))
    await expect(loadToyRegistry(['missing.json'])).rejects.toThrow(/missing\.json: 404/)
  })
})

describe('the page registry', () => {
  beforeEach(() => _resetToyRegistry())
  afterEach(() => _resetToyRegistry())

  it('is empty until set', () => {
    expect(toyTypeDef('chip')).toBeUndefined()
    expect(registeredToyTypes()).toEqual([])
    expect(paletteTools()).toEqual([])
  })

  it('answers lookups from the registry it was given', () => {
    const registry = buildToyRegistry([{ url: 'r.json', json: json({
      a: { label: 'A', file: 'a.svg' },
      h: { label: 'H', file: 'h.svg', palette: false },
    }) }])
    setToyRegistry(registry)
    expect(toyTypeDef('a')).toBe(registry.types.a)
    expect(registeredToyTypes()).toEqual(['a', 'h'])
    expect(paletteTools()).toBe(registry.palette)
  })

  it('refuses a missing registry', () => {
    expect(() => setToyRegistry(undefined)).toThrow(/needs a registry/)
  })

  it('can be set only once per page', () => {
    setToyRegistry(buildToyRegistry([]))
    expect(() => setToyRegistry(buildToyRegistry([]))).toThrow(/already set/)
  })
})

describe('the local registry file', () => {
  const local = buildToyRegistry([{ url: LOCAL_TOY_REGISTRY_URL, json: LOCAL_JSON }])

  it('has an SVG in src/toy/ for every type', () => {
    for (const def of Object.values(local.types)) {
      expect(() => readFileSync(new URL(`../../src/${def.url}`, import.meta.url))).not.toThrow()
    }
  })

  it('serves its toys from toy/', () => {
    for (const def of Object.values(local.types)) expect(def.url).toBe(`toy/${def.file}`)
  })

  it('gives every tool a unique name', () => {
    const names = local.palette.map(d => d.name)
    expect(new Set(names).size).toBe(names.length)
  })
})
