/**
 * Build-time backstop for the `/server` secret boundary.
 *
 * `createServerAdmin` / `createServerAuth` are the server-only surface (`createServerAdmin` is
 * the SigV4 `service_role` admin client that "must never reach a browser bundle"). They are
 * meant to be reachable ONLY through `@aws-amplifygen3/auth-js/server`; if the ROOT entry
 * (`@aws-amplifygen3/auth-js`, what a browser app imports) ever re-exported them, a browser bundle would
 * pull the admin surface in. An ESLint `no-restricted-imports` rule discourages importing
 * the server subpath from non-server source, but nothing FAILS THE BUILD if the root index
 * re-exports it. This test is that failure -- the complement to the lint.
 */
import { describe } from 'vitest'
import { expect } from 'vitest'
import { it } from 'vitest'

import * as root from '../src'
import * as server from '../src/server'

// `defaultChainCredentialsProvider` loads the Node-only AWS credential chain; on the root entry
// it puts `node:fs` into every browser bundle (test/browser-entries.test.ts).
const SERVER_ONLY = [
  'createServerAdmin',
  'createServerAuth',
  'defaultChainCredentialsProvider',
] as const

describe('/server secret boundary', () => {
  it('exposes the server-only surface from /server (guards against a vacuous pass)', () => {
    for (const name of SERVER_ONLY) {
      expect(typeof (server as Record<string, unknown>)[name]).toBe('function')
    }
  })

  it('does NOT re-export the server-only surface from the root (browser) entry', () => {
    for (const name of SERVER_ONLY) {
      expect((root as Record<string, unknown>)[name]).toBeUndefined()
    }
  })
})
