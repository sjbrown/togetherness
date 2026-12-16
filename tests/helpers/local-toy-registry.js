/**
 * The local toy registry (src/toy/registry.json), imported rather than
 * fetched, so it doesn't meet the fetch stubs tests install for toy SVGs.
 */
import { buildToyRegistry, LOCAL_TOY_REGISTRY_URL } from '../../src/toy_registry.js'
import json from '../../src/toy/registry.json'

export function localToyRegistry() {
  return buildToyRegistry([{ url: LOCAL_TOY_REGISTRY_URL, json }])
}

/**
 * For tests that boot(): boot() installs the page's registry, so clear
 * whatever is there first — the setup file's, until the test's first
 * vi.resetModules().
 */
export async function clearPageToyRegistry() {
  const { _resetToyRegistry } = await import('../../src/toy_registry.js')
  _resetToyRegistry()
}

/** Install the local registry as the page's, replacing any already there. */
export async function installPageToyRegistry() {
  const { _resetToyRegistry, setToyRegistry } = await import('../../src/toy_registry.js')
  _resetToyRegistry()
  setToyRegistry(localToyRegistry())
}
