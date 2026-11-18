/**
 * The adapter seam, and the one idiom this SDK implements.
 *
 * Every auth client this package exposes is built by an adapter -- there is no
 * privileged non-adapter path -- so these pin that the default IS an adapter, that
 * asking for it explicitly is equivalent, and that a custom adapter is handed the
 * SAME core and upstream client (the property that lets two idioms coexist without
 * disagreeing about the session).
 */
import { describe } from 'vitest'
import { expect } from 'vitest'
import { type Mock } from 'vitest'
import { test } from 'vitest'

import type { AdapterContext } from '../../src/adapters'
import { BetterAuthAdapter } from '../../src/adapters'
import { createAuthClient } from '../../src/client'
import { AUTH_URL } from '../helpers/mock-auth-server'
import { FUTURE_EXP } from '../helpers/mock-auth-server'
import { jsonResponse } from '../helpers/mock-auth-server'
import { makeJwt } from '../helpers/mock-auth-server'
import { mockAuthServer } from '../helpers/mock-auth-server'

const TOKEN = makeJwt({ sub: 'user-1', email: 'ada@example.com', exp: FUTURE_EXP })

function signedInServer(): Mock {
  return mockAuthServer({
    '/sign-in/email': () => jsonResponse({}),
    '/token': () => jsonResponse({ token: TOKEN }),
    '/get-session': () => jsonResponse({ user: { id: 'user-1', email: 'ada@example.com' } }),
  })
}

describe('the adapter seam', () => {
  test('the default surface is the better-auth idiom', async () => {
    const fetchImpl = signedInServer()
    const auth = createAuthClient({
      baseURL: AUTH_URL,
      fetch: fetchImpl as unknown as typeof fetch,
      fetchOnInit: false,
    })

    // better-auth's own call shapes, not an invention.
    expect(typeof auth.signIn.email).toBe('function')
    expect(typeof auth.signUp.email).toBe('function')
    expect(typeof auth.$fetch).toBe('function')
    expect(auth.$store).toBeDefined()

    const { error } = await auth.signIn.email({ email: 'ada@example.com', password: 'pw-12345678' })
    expect(error).toBeNull()
  })

  test('passing BetterAuthAdapter() explicitly yields the same surface as the default', async () => {
    const fetchImpl = signedInServer()
    const explicit = createAuthClient({
      baseURL: AUTH_URL,
      fetch: fetchImpl as unknown as typeof fetch,
      fetchOnInit: false,
      adapter: BetterAuthAdapter(),
    })

    // Same shape -- the default is not a separate code path that could drift from it.
    expect(typeof explicit.signIn.email).toBe('function')
    expect(typeof explicit.getSession).toBe('function')
    const { error } = await explicit.signIn.email({
      email: 'ada@example.com',
      password: 'pw-12345678',
    })
    expect(error).toBeNull()
  })

  test('an adapter receives the shared core and upstream client, and its API is the result', async () => {
    const fetchImpl = signedInServer()
    let seen: AdapterContext | undefined

    // A custom adapter proves the seam is real: whatever it returns IS the client.
    const client = createAuthClient({
      baseURL: `${AUTH_URL}/`,
      fetch: fetchImpl as unknown as typeof fetch,
      fetchOnInit: false,
      adapter: (context) => {
        seen = context
        return { marker: 'custom' as const }
      },
    })

    expect(client.marker).toBe('custom')
    // The trailing slash is normalized before an adapter sees it.
    expect(seen?.url).toBe(AUTH_URL)
    // The SAME instances the default idiom would have used, which is what keeps two
    // adapters on one backend from disagreeing about the session.
    expect(seen?.core).toBeDefined()
    expect(typeof seen?.betterAuth.$fetch).toBe('function')
    expect(seen?.headers['X-Client-Info']).toMatch(/^auth-js\//)

    // Reachable through the context, so an adapter never needs its own transport.
    const { data } = (await seen!.betterAuth.token()) as { data: { token?: string } | null }
    expect(data?.token).toBe(TOKEN)
  })

  test('a caller-supplied fetch reaches the adapter context', async () => {
    const fetchImpl = signedInServer()
    let seen: AdapterContext | undefined
    createAuthClient({
      baseURL: AUTH_URL,
      fetch: fetchImpl as unknown as typeof fetch,
      fetchOnInit: false,
      adapter: (context) => {
        seen = context
        return {}
      },
    })
    expect(seen?.fetch).toBe(fetchImpl)
  })

  test("the adapter's $fetch returns ISO strings, like BackendAuthClient._request", async () => {
    // Upstream revives ISO-8601 into Dates. This passthrough and
    // BackendAuthClient._request are documented to have identical semantics, so they
    // must agree on the shape of a timestamp.
    const createdAt = '2026-09-25T10:11:12.000Z'
    const fetchImpl = mockAuthServer({
      '/list-sessions': () => jsonResponse([{ id: 's1', createdAt }]),
    })

    const auth = createAuthClient({
      baseURL: AUTH_URL,
      fetch: fetchImpl as unknown as typeof fetch,
      fetchOnInit: false,
    })
    const body = (await auth.$fetch('/list-sessions')) as Array<Record<string, unknown>>

    expect(typeof body[0].createdAt).toBe('string')
    expect(body[0].createdAt).toBe(createdAt)
  })
})
