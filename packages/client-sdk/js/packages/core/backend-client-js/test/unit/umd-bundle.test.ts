import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createContext } from 'node:vm'
import { runInContext } from 'node:vm'

import { describe } from 'vitest'
import { expect } from 'vitest'
import { test } from 'vitest'

import type { createClient } from '../../src/index'

// Runtime check of the built browser bundle. Loads dist/umd/amplifygen3.js into a fresh context that has
// only browser-available globals (no `require`, `process`, `Buffer`), so a bundle that closes over a
// Node builtin (`node_http`, ...) throws here, as it would in a browser.
const BUNDLE = join(__dirname, '../../dist/umd/amplifygen3.js')

function browserLikeContext() {
  const g: Record<string, unknown> = {
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    queueMicrotask,
    structuredClone,
    atob,
    btoa,
    crypto: globalThis.crypto,
    URL,
    URLSearchParams,
    TextEncoder,
    TextDecoder,
    fetch,
    Headers,
    Request,
    Response,
    AbortController,
    AbortSignal,
    Event,
    EventTarget,
  }
  g.window = g
  g.self = g
  return createContext(g)
}

describe('UMD bundle', () => {
  test('loads without Node globals and exposes a working createClient', () => {
    const context = browserLikeContext()
    // Asserted as a string so the runner does not print the minified one-line bundle as the code frame.
    let loadError: string | undefined
    try {
      runInContext(readFileSync(BUNDLE, 'utf8'), context, { filename: 'amplifygen3.js' })
    } catch (e) {
      loadError = String(e)
    }
    expect(loadError).toBeUndefined()

    const { amplifygen3 } = context as { amplifygen3?: { createClient?: typeof createClient } }
    const create = amplifygen3?.createClient
    if (typeof create !== 'function')
      throw new Error('window.amplifygen3.createClient is not a function')

    const client = create('https://backend.example.com', 'test-key')
    expect(typeof client.auth.signUp.email).toBe('function')
    expect(typeof client.auth.getSession).toBe('function')
    expect(typeof client.from).toBe('function')
  })
})
