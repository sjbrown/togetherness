// Every test file starts as a page with the local toy registry installed,
// as index.html does before boot(). Tests that vi.resetModules() and boot()
// get a fresh, empty toy_registry.js and pass boot() a registry themselves.
import { setToyRegistry } from '../../src/toy_registry.js'
import { localToyRegistry } from './local-toy-registry.js'

setToyRegistry(localToyRegistry())
