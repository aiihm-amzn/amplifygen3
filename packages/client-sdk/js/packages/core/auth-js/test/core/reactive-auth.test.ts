import { describe } from 'vitest'
import { expect } from 'vitest'
import { type Mock } from 'vitest'
import { test } from 'vitest'

import BackendAuthClient from '../../src/BackendAuthClient'
import { ReactiveAuth } from '../../src/core/reactive-auth'
import { AUTH_URL } from '../helpers/mock-auth-server'
import { FUTURE_EXP } from '../helpers/mock-auth-server'
import { jsonResponse } from '../helpers/mock-auth-server'
import { makeJwt } from '../helpers/mock-auth-server'
import { mockAuthServer } from '../helpers/mock-auth-server'

function makeCore(fetchImpl: Mock, overrides: Record<string, unknown> = {}) {
  return new ReactiveAuth({
    url: AUTH_URL,
    fetch: fetchImpl as unknown as typeof fetch,
    storageKey: 'backend-test-auth-token',
    // The node test env is "server" (no window), so no initial fetch or bridge
    // is scheduled regardless — this makes the intent explicit.
    fetchOnInit: false,
    ...overrides,
  })
}

describe('ReactiveAuth', () => {
  test('starts in the seeded pending state', () => {
    const core = makeCore(mockAuthServer({}))
    expect(core.getState()).toEqual({
      data: null,
      isPending: true,
      isRefetching: false,
      error: null,
      likelySignedIn: null,
    })
  })

  test('signInEmail updates the store to the signed-in session', async () => {
    const token = makeJwt({ sub: 'u1', email: 'a@example.com', exp: FUTURE_EXP })
    const core = makeCore(
      mockAuthServer({
        '/sign-in/email': () => jsonResponse({}),
        '/token': () => jsonResponse({ token }),
      })
    )

    const result = await core.signInEmail({ email: 'a@example.com', password: 'pw-12345678' })

    expect(result.error).toBeNull()
    const state = core.getState()
    expect(state.isPending).toBe(false)
    expect(state.data?.session.access_token).toBe(token)
    expect(state.data?.user.id).toBe('u1')
  })

  test('signUpEmail updates the store', async () => {
    const token = makeJwt({ sub: 'u2', exp: FUTURE_EXP })
    const core = makeCore(
      mockAuthServer({
        '/sign-up/email': () => jsonResponse({}),
        '/token': () => jsonResponse({ token }),
      })
    )

    await core.signUpEmail({ email: 'b@example.com', password: 'pw-12345678' })

    expect(core.getState().data?.user.id).toBe('u2')
  })

  test('signOut clears the store', async () => {
    const token = makeJwt({ sub: 'u1', exp: FUTURE_EXP })
    const core = makeCore(
      mockAuthServer({
        '/sign-in/email': () => jsonResponse({}),
        '/token': () => jsonResponse({ token }),
        '/sign-out': () => jsonResponse({}),
      })
    )
    await core.signInEmail({ email: 'a@example.com', password: 'pw-12345678' })
    expect(core.getState().data).not.toBeNull()

    await core.signOut()

    expect(core.getState().data).toBeNull()
    expect(core.getState().error).toBeNull()
  })

  test('a failed sign-in lands in state.error and leaves data null', async () => {
    const core = makeCore(
      mockAuthServer({
        '/sign-in/email': () => jsonResponse({ message: 'Invalid email or password' }, 401),
      })
    )

    const result = await core.signInEmail({ email: 'a@example.com', password: 'wrong' })

    expect(result.error).not.toBeNull()
    const state = core.getState()
    expect(state.data).toBeNull()
    expect(state.error?.message).toBe('Invalid email or password')
    expect(state.isPending).toBe(false)
  })

  test('refetch flips isPending only on the first load', async () => {
    const token = makeJwt({ sub: 'u1', exp: FUTURE_EXP })
    const core = makeCore(mockAuthServer({ '/token': () => jsonResponse({ token }) }))

    const states: Array<{ isPending: boolean; isRefetching: boolean }> = []
    core
      .getStore()
      .subscribe((s) => states.push({ isPending: s.isPending, isRefetching: s.isRefetching }))

    await core.refetch()
    // The first refetch (data === null) flips isPending true → then settles.
    expect(states[0]).toEqual({ isPending: true, isRefetching: false })
    expect(core.getState().data?.session.access_token).toBe(token)

    await core.refetch()
    // The second refetch (data present) uses isRefetching, not isPending.
    expect(states.some((s) => s.isRefetching)).toBe(true)
  })

  test('shares one underlying client when passed via options.client', async () => {
    const token = makeJwt({ sub: 'u1', exp: FUTURE_EXP })
    const fetchImpl = mockAuthServer({ '/token': () => jsonResponse({ token }) })
    const client = new BackendAuthClient({
      url: AUTH_URL,
      fetch: fetchImpl as unknown as typeof fetch,
    })
    const core = new ReactiveAuth({ client, fetchOnInit: false })

    expect(core.client).toBe(client)
    await core.getSession()
    expect(core.getState().data?.session.access_token).toBe(token)
  })
})
