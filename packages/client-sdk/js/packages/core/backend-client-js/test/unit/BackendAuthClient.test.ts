import { AuthPluginNotEnabledError } from '@aws-amplifygen3/auth-js'
import { BackendAuthClient } from '@aws-amplifygen3/auth-js'
import { describe } from 'vitest'
import { expect } from 'vitest'
import { test } from 'vitest'
import { vi } from 'vitest'

import BackendClient from '../../src/BackendClient'
import { DEFAULT_HEADERS } from '../../src/lib/constants'

const URL = 'https://backend.example.com'

const DEFAULT_OPTIONS = {
  auth: {
    storageKey: 'backend-test-auth-token',
  },
  global: {
    headers: DEFAULT_HEADERS,
  },
  db: {
    schema: 'public',
  },
}
const settings = { ...DEFAULT_OPTIONS }
const authSettings = { ...settings.global, ...settings.auth, url: `${URL}/auth` }

test('it should create a new instance of the class', () => {
  const authClient = new BackendAuthClient(authSettings)
  expect(authClient).toBeInstanceOf(BackendAuthClient)
})

// `client.auth` is the better-auth-idiom surface, not `BackendAuthClient`, so these
// assert on BEHAVIOUR (what reaches the wire, what reaches the cross-tab channel) rather
// than on the transport's internal fields. `BackendAuthClient` is still the transport
// underneath -- the adapter delegates to it -- but it is no longer the returned type.

/** Capture the request the auth surface issues, with headers lowercased. */
const captureAuthRequest = async (
  options?: ConstructorParameters<typeof BackendClient>[2],
  extraHeaders?: Record<string, string>
) => {
  let url = ''
  let headers: Record<string, string> = {}
  const fetchImpl = vi.fn(async (input: any, init?: any) => {
    // `input` may be a string, a `URL`, or a `Request`; `.url` covers Request and
    // String() covers the other two.
    url = String(input?.url ?? input ?? '')
    const raw = init?.headers ?? (input instanceof Request ? input.headers : {})
    const entries: Array<[string, string]> =
      typeof raw?.entries === 'function'
        ? [...(raw.entries() as Iterable<[string, string]>)]
        : Object.entries(raw as Record<string, string>)
    headers = Object.fromEntries(entries.map(([k, v]) => [k.toLowerCase(), v]))
    return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } })
  })
  const client = new BackendClient(URL, 'publishableKey', {
    ...(options ?? {}),
    global: { ...(options?.global ?? {}), headers: extraHeaders, fetch: fetchImpl as any },
  })
  await client.auth.getSession()
  expect(fetchImpl).toHaveBeenCalled()
  return { url, headers }
}

test('the composed auth client is the better-auth idiom surface', () => {
  // The composed client and a standalone `createAuthClient` expose the same surface,
  // built by the same adapter over the same core.
  const auth = new BackendClient(URL, 'publishableKey').auth
  expect(typeof auth.signIn.email).toBe('function')
  expect(typeof auth.signUp.email).toBe('function')
  expect(typeof auth.getSession).toBe('function')
  expect(auth.$store).toBeDefined()
  // The Supabase-idiom facade is deliberately NOT what `.auth` returns any more.
  expect(auth).not.toBeInstanceOf(BackendAuthClient)
})

test('caller-supplied headers reach the auth request', async () => {
  const { headers } = await captureAuthRequest(undefined, { 'x-custom-header': 'custom-value' })
  expect(headers['x-custom-header']).toBe('custom-value')
})

test('the auth request carries the branch apikey but no Authorization', async () => {
  // No Authorization (Bearer): the backend's auth server authenticates the cookie
  // session, and a Bearer would make every /auth call look like a token request and
  // defeat cookie-based sign-in. The gateway DOES require the branch apikey header
  // on /auth/*, so the client credential (the publishable key) rides as `apikey`.
  const { headers } = await captureAuthRequest()
  expect(Object.keys(headers)).not.toContain('authorization')
  expect(headers['apikey']).toBe('publishableKey')
})

test('the auth request targets the unversioned /auth path', async () => {
  // The backend has no /auth/v1 namespace.
  const { url } = await captureAuthRequest()
  expect(url).toContain(`${URL}/auth/`)
  expect(url).not.toContain('/auth/v1')
})

test('auth.storageKey and crossTabSync reach the auth client; the JWT stays in memory', async () => {
  // These are threaded through `createAuthClient` into the core; a regression would
  // silently drop a caller's channel name or opt-out rather than fail to compile. The
  // observable effect of both is the cross-tab channel a sign-in is announced on, which
  // only opens in a browser, so run against a browser-shaped global.
  const g = globalThis as { window?: unknown; localStorage?: unknown }
  const saved = { window: g.window, localStorage: g.localStorage }
  const localStorage = { getItem: vi.fn(), setItem: vi.fn(), removeItem: vi.fn() }
  g.window = globalThis
  g.localStorage = localStorage
  const post = vi.spyOn(BroadcastChannel.prototype, 'postMessage')
  try {
    const fetchImpl = vi.fn(async (input: any) => {
      const url = String(input?.url ?? input ?? '')
      const body = url.includes('/token')
        ? { token: 'minted.jwt.value' }
        : { user: { id: 'u1', email: 'ada@example.com' }, session: { id: 's1' } }
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    })
    const signIn = (auth: Record<string, unknown>) =>
      new BackendClient(URL, 'publishableKey', {
        auth,
        global: { fetch: fetchImpl as any },
      }).auth.signIn.email({ email: 'ada@example.com', password: 'pw-12345678' })

    await signIn({ storageKey: 'wired-key' })
    // Positive assertion first, so a sign-in that never announced anything cannot pass.
    expect(post).toHaveBeenCalledTimes(1)
    expect((post.mock.contexts[0] as BroadcastChannel).name).toBe('backend-auth:wired-key')

    post.mockClear()
    await signIn({ storageKey: 'wired-key', crossTabSync: false })
    expect(post).not.toHaveBeenCalled()

    // `persistSession`/`storage` are gone: nothing is written to (or read from) storage.
    expect(localStorage.getItem).not.toHaveBeenCalled()
    expect(localStorage.setItem).not.toHaveBeenCalled()
    expect(localStorage.removeItem).not.toHaveBeenCalled()
  } finally {
    post.mockRestore()
    g.window = saved.window
    g.localStorage = saved.localStorage
    if (saved.window === undefined) delete g.window
    if (saved.localStorage === undefined) delete g.localStorage
  }
})

test('constructing a client performs no auth network request', async () => {
  // Subscribing to auth state must not trigger I/O; a client that fetches on
  // construction would hit the network in every consumer's unit tests.
  const mockFetch = vi.fn()
  new BackendClient(URL, 'publishableKey', { global: { fetch: mockFetch } })
  await new Promise((resolve) => setTimeout(resolve, 10))
  expect(mockFetch).not.toHaveBeenCalled()
})

describe('surfaces the backend cannot serve are present but throw', () => {
  // The backend's BetterAuth config schema is additionalProperties:false over
  // {mode, appName, trustedOrigins, emailAndPassword}, so no OAuth/MFA/passkey/OTP
  // plugin can be enabled without a change to the auth server.
  //
  // These are deliberately *present* rather than absent: a caller migrating from
  // supabase-js gets an error naming the plugin they'd need, instead of
  // "undefined is not a function".
  const client = () => new BackendAuthClient(authSettings) as any

  test.each([
    ['signInWithIdToken', ['generic-oauth'], { provider: 'github', token: 't' }],
    ['signInWithSSO', ['sso'], { domain: 'example.com' }],
    ['signInAnonymously', ['anonymous'], undefined],
  ])('%s rejects with AuthPluginNotEnabledError naming %s', async (method, [plugin], arg) => {
    const call = client()[method](arg)
    await expect(call).rejects.toBeInstanceOf(AuthPluginNotEnabledError)
    await expect(call).rejects.toMatchObject({ plugin: expect.stringContaining(plugin as string) })
  })

  test('exchangeCodeForSession needs token mode, so a client outside a browser gets an error, not a throw', async () => {
    const { data, error } = await client().exchangeCodeForSession('code')
    expect(data).toEqual({ session: null })
    expect(error).toMatchObject({ code: 'token_mode_required', status: 400 })
  })

  test.each([
    // passkey.* and identities.* (list/unlink base endpoints + link via generic-oauth /oauth2/link)
    // are now implemented and covered by the auth-js suites, so neither is gated here anymore.
    ['admin', 'admin', ['createUser', 'listUsers', 'deleteUser', 'generateLink']],
  ])('%s.* rejects with AuthPluginNotEnabledError naming %s', async (group, plugin, members) => {
    const api = client()[group]
    expect(api).toBeDefined()
    for (const member of members as string[]) {
      const call = api[member]()
      await expect(call).rejects.toBeInstanceOf(AuthPluginNotEnabledError)
      await expect(call).rejects.toMatchObject({ plugin })
    }
  })

  test('the error explains that the gap is server-side, not an SDK omission', async () => {
    await expect(client().signInWithSSO({ domain: 'example.com' })).rejects.toThrow(
      /not enabled on this backend/
    )
  })

  test('signInWithWeb3 is absent — the backend has no wallet auth at all', () => {
    // Unlike the above, this was stripped rather than ported: there is no backend
    // or BetterAuth story for it worth keeping a stub for.
    expect(client().signInWithWeb3).toBeUndefined()
  })
})
