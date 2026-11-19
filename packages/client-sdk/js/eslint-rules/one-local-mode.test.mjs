import { test } from 'node:test'

import { RuleTester } from 'eslint'
import tseslint from 'typescript-eslint'

import rule from './one-local-mode.mjs'

RuleTester.describe = (_name, fn) => fn()
RuleTester.it = (name, fn) => test(name, fn)
const tester = new RuleTester({ languageOptions: { parser: tseslint.parser } })

const owner = '/ws/packages/core/auth-js/src/lib/helpers.ts'
const client = '/ws/packages/core/backend-client-js/src/BackendClient.ts'
const connector = '/ws/packages/core/db-js/src/connector.ts'

tester.run('one-local-mode', rule, {
  valid: [
    { code: 'const local = isLocalMode(url, options.local)', filename: client },
    { code: 'export function isLocalMode(url, local) { return local ?? isLoopbackHost(url.hostname) }', filename: owner },
    { code: 'const local = options.local === true', filename: client },
    { code: 'const port = options.port ?? 443', filename: client },
  ],
  invalid: [
    // createClient's copy.
    { code: 'const localMode = options?.local ?? isLoopbackHost(baseUrl.hostname)', filename: client, errors: [{ messageId: 'fallback' }, { messageId: 'loopback' }] },
    // The database connector's copy.
    { code: 'if (!(options.local ?? (url !== undefined && isLoopbackHost(url.hostname)))) return', filename: connector, errors: [{ messageId: 'fallback' }, { messageId: 'loopback' }] },
    // createServerAdmin's: loopback only, no override.
    { code: 'const local = isLoopbackHost(parsedBase.hostname)', filename: '/ws/packages/core/auth-js/src/server/index.ts', errors: [{ messageId: 'loopback' }] },
    { code: 'const l = helpers.isLoopbackHost(h)', filename: client, errors: [{ messageId: 'loopback' }] },
    { code: 'const l = helpers?.isLoopbackHost(h)', filename: client, errors: [{ messageId: 'loopback' }] },
  ],
})
