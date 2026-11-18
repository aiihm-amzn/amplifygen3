import { afterEach } from 'vitest'
import { beforeEach } from 'vitest'
import { describe } from 'vitest'
import { expect } from 'vitest'
import { type Mock } from 'vitest'
import { test } from 'vitest'

import BackendAuthClient from '../../src/BackendAuthClient'
import { createSupabaseCompatAuth } from '../../src/compat/supabase'
import { AuthPluginNotEnabledError } from '../../src/lib/errors'
import { AUTH_URL } from '../helpers/mock-auth-server'
import { type FetchCall } from '../helpers/mock-auth-server'
import { FUTURE_EXP } from '../helpers/mock-auth-server'
import { jsonResponse } from '../helpers/mock-auth-server'
import { makeJwt } from '../helpers/mock-auth-server'
import { mockAuthServer } from '../helpers/mock-auth-server'

function makeAuth(fetchImpl: Mock) {
  return createSupabaseCompatAuth({
    baseURL: AUTH_URL,
    fetch: fetchImpl as unknown as typeof fetch,
    fetchOnInit: false,
  })
}

describe('createSupabaseCompatAuth (skeleton)', () => {
  test('locale reaches the requests, as X-AmplifyGen3-Locale', async () => {
    const fetchImpl = mockAuthServer({
      '/sign-in/email': () => jsonResponse({ code: 'INVALID_EMAIL_OR_PASSWORD', message: 'x' }, 401),
    })
    const auth = createSupabaseCompatAuth({
      baseURL: AUTH_URL,
      fetch: fetchImpl as unknown as typeof fetch,
      fetchOnInit: false,
      locale: 'es',
    })
    await auth.signInWithPassword({ email: 'a@example.com', password: 'wrong-password' })
    const [, init] = fetchImpl.mock.calls[0] as FetchCall
    expect(new Headers(init?.headers).get('X-AmplifyGen3-Locale')).toBe('es')
  })

  test('served: signInWithPassword delegates to the core', async () => {
    const token = makeJwt({ sub: 'u1', email: 'a@example.com', exp: FUTURE_EXP })
    const auth = makeAuth(
      mockAuthServer({
        '/sign-in/email': () => jsonResponse({}),
        '/token': () => jsonResponse({ token }),
      })
    )

    const { data, error } = await auth.signInWithPassword({
      email: 'a@example.com',
      password: 'pw-12345678',
    })

    expect(error).toBeNull()
    expect(data.session?.access_token).toBe(token)
  })

  test('served: signUp maps options.data.name to the name field', async () => {
    const fetchImpl = mockAuthServer({
      '/sign-up/email': () => jsonResponse({}),
      '/token': () => jsonResponse({ token: makeJwt({ sub: 'u2', exp: FUTURE_EXP }) }),
    })

    await makeAuth(fetchImpl).signUp({
      email: 'b@example.com',
      password: 'pw-12345678',
      options: { data: { name: 'Bee' } },
    })

    const body = JSON.parse((fetchImpl.mock.calls[0] as any)[1].body)
    expect(body.name).toBe('Bee')
  })

  test('served: signUp maps options.emailRedirectTo to callbackURL, where the verification link sends the user', async () => {
    const fetchImpl = mockAuthServer({
      '/sign-up/email': () => jsonResponse({}),
      '/token': () => jsonResponse({ token: makeJwt({ sub: 'u2', exp: FUTURE_EXP }) }),
    })

    await makeAuth(fetchImpl).signUp({
      email: 'b@example.com',
      password: 'pw-12345678',
      options: { emailRedirectTo: 'https://app.example/verified' },
    })

    const body = JSON.parse((fetchImpl.mock.calls[0] as FetchCall)[1].body)
    expect(body.callbackURL).toBe('https://app.example/verified')
  })

  test('served: getSession / getUser / signOut work', async () => {
    const auth = makeAuth(
      mockAuthServer({
        '/token': () => jsonResponse({ token: makeJwt({ sub: 'u1', exp: FUTURE_EXP }) }),
        '/get-session': () => jsonResponse({ user: { id: 'u1', email: 'a@example.com' } }),
        '/sign-out': () => jsonResponse({}),
      })
    )

    expect((await auth.getSession()).data.session).not.toBeNull()
    expect((await auth.getUser()).data.user?.id).toBe('u1')
    expect((await auth.signOut()).error).toBeNull()
  })

  test('served: updateUser delegates to BackendAuthClient.updateUser', async () => {
    const fetchImpl = mockAuthServer({
      '/update-user': () => jsonResponse({ status: true }),
      '/get-session': () => jsonResponse({ user: { id: 'u1', email: 'a@example.com' } }),
      '/token': () => jsonResponse({ token: makeJwt({ sub: 'u1', exp: FUTURE_EXP }) }),
    })
    const { data, error } = await makeAuth(fetchImpl).updateUser({ name: 'New Name' })
    expect(error).toBeNull()
    expect(data.user?.id).toBe('u1')
    const body = JSON.parse((fetchImpl.mock.calls[0] as [unknown, any])[1].body)
    expect(body.name).toBe('New Name')
  })

  test('served: resetPasswordForEmail POSTs to /request-password-reset', async () => {
    const fetchImpl = mockAuthServer({
      '/request-password-reset': () => jsonResponse({ status: true }),
    })
    const { data, error } = await makeAuth(fetchImpl).resetPasswordForEmail('a@example.com', {
      redirectTo: 'https://app.example/reset',
    })
    expect(error).toBeNull()
    expect(data).toEqual({ status: true })
    const body = JSON.parse((fetchImpl.mock.calls[0] as [unknown, any])[1].body)
    expect(body).toEqual({ email: 'a@example.com', redirectTo: 'https://app.example/reset' })
  })

  test('served: signInWithOtp POSTs to /email-otp/send-verification-otp', async () => {
    const fetchImpl = mockAuthServer({
      '/email-otp/send-verification-otp': () => jsonResponse({ success: true }),
    })
    const { data, error } = await makeAuth(fetchImpl).signInWithOtp({ email: 'a@example.com' })
    expect(error).toBeNull()
    expect(data).toEqual({ success: true })
  })

  test('served: verifyOtp verifies then establishes the session', async () => {
    const token = makeJwt({ sub: 'u1', exp: FUTURE_EXP })
    const fetchImpl = mockAuthServer({
      '/sign-in/email-otp': () => jsonResponse({}),
      '/token': () => jsonResponse({ token }),
    })
    const { data, error } = await makeAuth(fetchImpl).verifyOtp({
      email: 'a@example.com',
      token: '123456',
    })
    expect(error).toBeNull()
    expect(data.session?.access_token).toBe(token)
  })

  test('served: verifyOtp for a two-factor user reports the second step, not a sign-in', async () => {
    const fetchImpl = mockAuthServer({
      '/sign-in/email-otp': () => jsonResponse({ twoFactorRedirect: true, twoFactorMethods: ['totp'] }),
    })
    const { data, error } = await makeAuth(fetchImpl).verifyOtp({
      email: 'a@example.com',
      token: '123456',
    })
    expect(error).toBeNull()
    expect(data.session).toBeNull()
    // Typed: the step is readable without a cast.
    expect(data.twoFactorRedirect).toBe(true)
    expect(data.twoFactorMethods).toEqual(['totp'])
  })

  test('signInWithOAuth maps { provider, options.redirectTo } to /sign-in/social and returns the URL', async () => {
    const fetchImpl = mockAuthServer({
      '/sign-in/social': () => jsonResponse({ url: 'https://idp.example/authorize', redirect: true }),
    })
    const { data, error } = await (makeAuth(fetchImpl) as any).signInWithOAuth({
      provider: 'cognito',
      options: { redirectTo: '/welcome' },
    })
    expect(error).toBeNull()
    expect(data).toEqual({ provider: 'cognito', url: 'https://idp.example/authorize' })
    const [url, init] = (fetchImpl.mock.calls as FetchCall[])[0]
    expect(String(url)).toContain('/sign-in/social')
    expect(JSON.parse(init.body)).toEqual({ provider: 'cognito', callbackURL: '/welcome' })
  })

  test('deferred methods throw AuthPluginNotEnabledError naming the plugin', async () => {
    const auth = makeAuth(mockAuthServer({})) as any
    const cases: Array<[string, string]> = [
      ['signInWithIdToken', 'generic-oauth'],
      ['signInWithSSO', 'sso'],
      ['signInAnonymously', 'anonymous'],
    ]
    for (const [method, plugin] of cases) {
      const promise = auth[method]()
      await expect(promise).rejects.toBeInstanceOf(AuthPluginNotEnabledError)
      await expect(promise).rejects.toMatchObject({ plugin })
    }
  })

  test('deferred groups: every mfa and admin member throws', async () => {
    const auth = makeAuth(mockAuthServer({})) as any
    for (const [group, plugin] of [
      ['mfa', 'two-factor'],
      ['admin', 'admin'],
    ] as const) {
      const members = Object.keys(auth[group])
      expect(members.length).toBeGreaterThan(0)
      for (const member of members) {
        await expect(auth[group][member]()).rejects.toMatchObject({ plugin })
      }
    }
  })

  describe('cross-tab sync', () => {
    const g = globalThis as { window?: unknown }
    let savedWindow: unknown
    let peer: BackendAuthClient | null = null
    const flush = () => new Promise((r) => setTimeout(r, 20))

    beforeEach(() => {
      savedWindow = g.window
      g.window = globalThis
    })

    afterEach(() => {
      peer?.close()
      peer = null
      if (savedWindow === undefined) delete g.window
      else g.window = savedWindow
    })

    function signedInServer() {
      return mockAuthServer({
        '/sign-in/email': () => jsonResponse({}),
        '/token': () => jsonResponse({ token: makeJwt({ sub: 'u', exp: FUTURE_EXP }) }),
      })
    }

    test('is off even when asked for: a peer sign-in on the same storageKey never reaches it', async () => {
      const fetchCompat = signedInServer()
      const auth = createSupabaseCompatAuth({
        baseURL: AUTH_URL,
        fetch: fetchCompat as unknown as typeof fetch,
        storageKey: 'backend-compat-xtab',
        crossTabSync: true,
      })
      const events: string[] = []
      const {
        data: { subscription },
      } = auth.onAuthStateChange((event) => {
        events.push(event)
      })
      peer = new BackendAuthClient({
        url: AUTH_URL,
        fetch: signedInServer() as unknown as typeof fetch,
        storageKey: 'backend-compat-xtab',
      })

      await peer.signInWithPassword({ email: 'a@example.com', password: 'pw-12345678' })
      await flush()

      expect(events).toEqual(['INITIAL_SESSION'])
      expect(fetchCompat).not.toHaveBeenCalled()
      subscription.unsubscribe()
    })
  })
})
