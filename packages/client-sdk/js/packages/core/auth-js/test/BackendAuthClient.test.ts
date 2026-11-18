import { startAuthentication } from '@simplewebauthn/browser'
import { startRegistration } from '@simplewebauthn/browser'
import { afterEach } from 'vitest'
import { beforeEach } from 'vitest'
import { describe } from 'vitest'
import { expect } from 'vitest'
import { it } from 'vitest'
import { type Mock } from 'vitest'
import { test } from 'vitest'
import { vi } from 'vitest'

import BackendAuthClient from '../src/BackendAuthClient'
import { PENDING_SIGN_IN_WAIT_MS } from '../src/BackendAuthClient'
import { AuthError } from '../src/lib/errors'
import { AuthPluginNotEnabledError } from '../src/lib/errors'
import { isAuthRetryableFetchError } from '../src/lib/errors'
import { LOCALE_HEADER } from '../src/lib/locale'
import { AUTH_URL } from './helpers/mock-auth-server'
import { cloudFrontErrorPage } from './helpers/mock-auth-server'
import { type FetchCall } from './helpers/mock-auth-server'
import { FUTURE_EXP } from './helpers/mock-auth-server'
import { jsonResponse } from './helpers/mock-auth-server'
import { makeJwt } from './helpers/mock-auth-server'
import { mockAuthServer } from './helpers/mock-auth-server'

// Mock the browser ceremony so the passkey suite is backend-free and never
// touches `navigator.credentials`. The client imports these two functions and
// `WebAuthnError`; the fake `WebAuthnError` mirrors the real class's `{ code }`
// so `instanceof` and the error mapping behave the same.
vi.mock('@simplewebauthn/browser', () => ({
  startRegistration: vi.fn(),
  startAuthentication: vi.fn(),
  WebAuthnError: class WebAuthnError extends Error {
    code: string
    constructor(opts: { code: string; message?: string }) {
      super(opts.message ?? opts.code)
      this.name = 'WebAuthnError'
      this.code = opts.code
    }
  },
}))

const mockStartRegistration = startRegistration as Mock
const mockStartAuthentication = startAuthentication as Mock


function makeClient(fetchImpl: Mock, overrides: Record<string, unknown> = {}) {
  return new BackendAuthClient({
    url: AUTH_URL,
    fetch: fetchImpl as unknown as typeof fetch,
    storageKey: 'backend-test-auth-token',
    ...overrides,
  })
}

// `GET /auth/get-session` reporting a live cookie session: getSession checks it before minting a JWT.
const SIGNED_IN = {
  '/get-session': () => jsonResponse({ session: { id: 's-1' }, user: { id: 'user-1' } }),
}

describe('BackendAuthClient', () => {
  describe('construction', () => {
    test('requires a url', () => {
      expect(() => new BackendAuthClient({} as any)).toThrow('BackendAuthClient requires a url.')
    })

    test('locale must be a language tag, so a typo fails here rather than on a request', () => {
      for (const locale of ['es_MX', 'english', ' es', 'e', 'es-', '', 42, null]) {
        expect(() => makeClient(mockAuthServer({}), { locale }), String(locale)).toThrow(TypeError)
      }
      for (const locale of ['es', 'pt-BR', 'zh-Hans-CN']) {
        expect(() => makeClient(mockAuthServer({}), { locale }), locale).not.toThrow()
      }
    })

    test('strips a trailing slash so paths do not double up', async () => {
      const fetchImpl = mockAuthServer({ ...SIGNED_IN, '/token': () => jsonResponse({ token: makeJwt({}) }) })
      const client = makeClient(fetchImpl, { url: `${AUTH_URL}/` })
      await client.getSession()
      // The better-auth fetch layer hands a custom `fetch` a `URL`, not a string,
      // so assert on its serialized form.
      expect((fetchImpl.mock.calls as FetchCall[]).map(([u]) => String(u))).toEqual([
        `${AUTH_URL}/get-session`,
        `${AUTH_URL}/token`,
      ])
    })
  })

  describe('sign-up', () => {
    test('posts to /sign-up/email and returns the resulting session', async () => {
      const token = makeJwt({ sub: 'user-1', email: 'a@example.com', name: 'A', exp: FUTURE_EXP })
      const fetchImpl = mockAuthServer({
        '/sign-up/email': () => jsonResponse({ token: 'ignored' }),
        '/token': () => jsonResponse({ token }),
      })
      const client = makeClient(fetchImpl)

      const { data, error } = await client.signUp({
        email: 'a@example.com',
        password: 'pw-12345678',
        name: 'A',
      })

      expect(error).toBeNull()
      expect(data.session?.access_token).toBe(token)
      expect(data.user?.id).toBe('user-1')
      expect(data.user?.email).toBe('a@example.com')

      const [, init] = fetchImpl.mock.calls[0] as FetchCall
      expect(init.method).toBe('POST')
      expect(JSON.parse(init.body)).toEqual({
        email: 'a@example.com',
        password: 'pw-12345678',
        name: 'A',
      })
    })

    test("defaults the required name to the email's local part", async () => {
      const fetchImpl = mockAuthServer({
        '/sign-up/email': () => jsonResponse({}),
        '/token': () => jsonResponse({ token: makeJwt({ sub: 'u', exp: FUTURE_EXP }) }),
      })
      await makeClient(fetchImpl).signUp({ email: 'ada@example.com', password: 'pw-12345678' })

      expect(JSON.parse((fetchImpl.mock.calls[0] as FetchCall)[1].body).name).toBe('ada')
    })

    test('forwards callbackURL, where the emailed verification link sends the user', async () => {
      const fetchImpl = mockAuthServer({
        '/sign-up/email': () => jsonResponse({}),
        '/token': () => jsonResponse({ token: makeJwt({ sub: 'u', exp: FUTURE_EXP }) }),
      })
      await makeClient(fetchImpl).signUp({
        email: 'ada@example.com',
        password: 'pw-12345678',
        callbackURL: 'https://app.example/verified',
      })

      expect(JSON.parse((fetchImpl.mock.calls[0] as FetchCall)[1].body)).toEqual({
        email: 'ada@example.com',
        password: 'pw-12345678',
        name: 'ada',
        callbackURL: 'https://app.example/verified',
      })
    })

    test('surfaces a server rejection as an error rather than throwing', async () => {
      const fetchImpl = mockAuthServer({
        '/sign-up/email': () =>
          jsonResponse({ message: 'Password too short', code: 'PASSWORD_TOO_SHORT' }, 400),
      })

      const { data, error } = await makeClient(fetchImpl).signUp({
        email: 'a@example.com',
        password: 'x',
      })

      expect(data.session).toBeNull()
      expect(error).toBeInstanceOf(AuthError)
      expect(error?.status).toBe(400)
      expect(error?.message).toBe('Password too short')
      expect(error?.code).toBe('PASSWORD_TOO_SHORT')
    })

    test('rejects missing credentials without calling the server', async () => {
      const fetchImpl = mockAuthServer({})
      const { error } = await makeClient(fetchImpl).signUp({ email: '', password: '' })

      expect(error).toBeInstanceOf(AuthError)
      expect(fetchImpl).not.toHaveBeenCalled()
    })
  })

  describe('sign-in', () => {
    test('signs in then exchanges the cookie for a JWT', async () => {
      const token = makeJwt({ sub: 'user-1', email: 'a@example.com', exp: FUTURE_EXP })
      const fetchImpl = mockAuthServer({
        '/sign-in/email': () => jsonResponse({}),
        '/get-session': () =>
          jsonResponse({
            session: { id: 's-1' },
            user: { id: 'user-1', email: 'a@example.com', name: 'Ada', twoFactorEnabled: false },
          }),
        '/token': () => jsonResponse({ token }),
      })

      const { data, error } = await makeClient(fetchImpl).signInWithPassword({
        email: 'a@example.com',
        password: 'pw-12345678',
      })

      expect(error).toBeNull()
      expect(data.session?.access_token).toBe(token)
      // The new session's user is the server record, not just the JWT claims.
      expect(data.user).toMatchObject({ id: 'user-1', name: 'Ada', twoFactorEnabled: false })
      // Sign-in is followed by the session read and the token exchange: the whole session model.
      expect((fetchImpl.mock.calls as FetchCall[]).map(([u]) => String(u))).toEqual([
        `${AUTH_URL}/sign-in/email`,
        `${AUTH_URL}/get-session`,
        `${AUTH_URL}/token`,
      ])
    })

    test('if the session read fails, sign-in still completes with the user from the JWT claims', async () => {
      const token = makeJwt({ sub: 'user-1', email: 'a@example.com', name: 'Ada', exp: FUTURE_EXP })
      const fetchImpl = mockAuthServer({
        '/sign-in/email': () => jsonResponse({}),
        '/get-session': () => jsonResponse({ message: 'unavailable' }, 503),
        '/token': () => jsonResponse({ token }),
      })

      const { data, error } = await makeClient(fetchImpl).signInWithPassword({
        email: 'a@example.com',
        password: 'pw-12345678',
      })

      expect(error).toBeNull()
      expect(data.session?.access_token).toBe(token)
      expect(data.user).toMatchObject({ id: 'user-1', email: 'a@example.com', name: 'Ada' })
      expect(data.user?.twoFactorEnabled).toBeUndefined()
    })

    test('reports an error when sign-in succeeds but no JWT can be minted', async () => {
      const fetchImpl = mockAuthServer({
        '/sign-in/email': () => jsonResponse({}),
        ...SIGNED_IN,
        '/token': () => jsonResponse({ error: 'no session' }, 401),
      })

      const { data, error } = await makeClient(fetchImpl).signInWithPassword({
        email: 'a@example.com',
        password: 'pw-12345678',
      })

      expect(data.session).toBeNull()
      expect(error).toBeInstanceOf(AuthError)
    })

    test('surfaces invalid credentials as an error', async () => {
      const fetchImpl = mockAuthServer({
        '/sign-in/email': () => jsonResponse({ message: 'Invalid email or password' }, 401),
      })

      const { error } = await makeClient(fetchImpl).signInWithPassword({
        email: 'a@example.com',
        password: 'wrong',
      })

      expect(error?.status).toBe(401)
      expect(error?.message).toBe('Invalid email or password')
    })

    test('a firewall in front of the backend blocking the sign-in is an error with code request_blocked', async () => {
      const fetchImpl = mockAuthServer({ '/sign-in/email': () => cloudFrontErrorPage() })

      const { data, error } = await makeClient(fetchImpl).signInWithPassword({
        email: 'a@example.com',
        password: 'pw-12345678',
      })

      expect(data.session).toBeNull()
      expect(error?.status).toBe(403)
      expect(error?.code).toBe('request_blocked')
      expect(error?.message).toContain('CloudFront request ID: cf-id-1==.')
    })

    test('a two-factor user gets twoFactorRedirect and the offered methods, not an error', async () => {
      const fetchImpl = mockAuthServer({
        '/sign-in/email': () => jsonResponse({ twoFactorRedirect: true, twoFactorMethods: ['totp', 'otp'] }),
      })
      const client = makeClient(fetchImpl)
      const events: string[] = []
      client.onAuthStateChange((e) => {
        events.push(e)
      })

      const { data, error } = await client.signInWithPassword({ email: 'a@example.com', password: 'pw-12345678' })

      expect(error).toBeNull()
      expect(data).toEqual({ user: null, session: null, twoFactorRedirect: true, twoFactorMethods: ['totp', 'otp'] })
      // No session yet, so no token exchange and no SIGNED_IN until a twoFactor.verify* call.
      expect((fetchImpl.mock.calls as FetchCall[]).map(([u]) => String(u))).toEqual([`${AUTH_URL}/sign-in/email`])
      expect(events).not.toContain('SIGNED_IN')
    })

    test('a two-factor redirect without a method list reports an empty list', async () => {
      const fetchImpl = mockAuthServer({
        '/sign-in/email': () => jsonResponse({ twoFactorRedirect: true }),
      })
      const { data, error } = await makeClient(fetchImpl).signInWithPassword({
        email: 'a@example.com',
        password: 'pw-12345678',
      })
      expect(error).toBeNull()
      expect(data.twoFactorRedirect).toBe(true)
      expect(data.twoFactorMethods).toEqual([])
    })
  })

  describe('locale', () => {
    /** The locale header of each request `fetchImpl` saw, in order. */
    const localeHeaders = (fetchImpl: Mock) =>
      (fetchImpl.mock.calls as FetchCall[]).map(([, init]) => new Headers(init?.headers).get(LOCALE_HEADER))

    test('every auth request carries it, on both request paths', async () => {
      const fetchImpl = mockAuthServer({
        ...SIGNED_IN,
        '/token': () => jsonResponse({ token: makeJwt({}) }),
        '/methods': () => jsonResponse({ locales: ['en', 'es'] }),
      })
      const client = makeClient(fetchImpl, { locale: 'es' })
      // getSession goes through BetterAuth's client; getMethods through the client's own request.
      await client.getSession()
      await client.getMethods()
      expect(localeHeaders(fetchImpl)).toEqual(['es', 'es', 'es'])
    })

    test('it wins over the same header in headers, in any letter case, and is sent once', async () => {
      for (const name of [LOCALE_HEADER, LOCALE_HEADER.toLowerCase(), 'X-AMPLIFYGEN3-LOCALE']) {
        const fetchImpl = mockAuthServer({ ...SIGNED_IN, '/token': () => jsonResponse({ token: makeJwt({}) }), '/methods': () => jsonResponse({}) })
        const client = makeClient(fetchImpl, { locale: 'zh', headers: { [name]: 'es' } })
        await client.getSession()
        await client.getMethods()
        expect(localeHeaders(fetchImpl), name).toEqual(['zh', 'zh', 'zh'])
      }
    })

    test('token mode carries it too, beside the session header', async () => {
      const fetchImpl = mockAuthServer({ '/methods': () => jsonResponse({}) })
      await makeClient(fetchImpl, { locale: 'es', authMode: 'token', sessionStore: 'memory' }).getMethods()
      expect(localeHeaders(fetchImpl)).toEqual(['es'])
    })

    test('unset, no locale header is sent and the backend reads the browser', async () => {
      const fetchImpl = mockAuthServer({ '/methods': () => jsonResponse({}) })
      await makeClient(fetchImpl).getMethods()
      expect(localeHeaders(fetchImpl)).toEqual([null])
    })

    test('getMethods reports the languages the backend serves', async () => {
      const fetchImpl = mockAuthServer({ '/methods': () => jsonResponse({ locales: ['de', 'en', 'es'] }) })
      const { data } = await makeClient(fetchImpl).getMethods()
      expect(data?.locales).toEqual(['de', 'en', 'es'])
    })
  })

  describe('a request with no response (offline, DNS, CORS)', () => {
    const offline = () =>
      vi.fn(async () => {
        throw new TypeError('fetch failed')
      })

    function expectNoResponse(error: AuthError | null) {
      expect(isAuthRetryableFetchError(error)).toBe(true)
      expect(error).toMatchObject({ status: 0, message: 'fetch failed' })
    }

    test('every public auth method resolves to { error } with status 0 instead of throwing', async () => {
      const client = makeClient(offline())
      const session = await client.getSession()
      expect(session.data.session).toBeNull()
      expectNoResponse(session.error)
      expectNoResponse((await client.getUser()).error)
      expectNoResponse((await client.signInWithPassword({ email: 'a@example.com', password: 'password123' })).error)
      expectNoResponse((await client.signUp({ email: 'a@example.com', password: 'password123' })).error)
      expectNoResponse((await client.getMethods()).error)
      expectNoResponse((await client.refreshSession()).error)
      expectNoResponse((await client.signOut()).error)
    })

    test('a timeout or an abort from a custom fetch is the same error', async () => {
      for (const name of ['TimeoutError', 'AbortError']) {
        const client = makeClient(
          vi.fn(async () => {
            throw new DOMException('stopped', name)
          })
        )
        const { error } = await client.getSession()
        expect(isAuthRetryableFetchError(error), name).toBe(true)
        expect(error?.status, name).toBe(0)
      }
    })

    test('a custom fetch that throws something else still throws it', async () => {
      const bug = new RangeError('custom fetch bug')
      const client = makeClient(
        vi.fn(async () => {
          throw bug
        })
      )
      await expect(client.getUser()).rejects.toBe(bug)
    })

    test('in token mode too', async () => {
      const client = makeClient(offline(), { authMode: 'token', sessionStore: 'memory' })
      expectNoResponse((await client.signInWithPassword({ email: 'a@example.com', password: 'password123' })).error)
      expectNoResponse((await client.getMethods()).error)
    })
  })

  describe('getMethods', () => {
    const METHODS = {
      emailAndPassword: {
        enabled: true,
        signUp: true,
        minPasswordLength: 8,
        maxPasswordLength: 128,
        requireEmailVerification: false,
        passwordReset: true,
      },
      social: [{ id: 'cognito', name: 'Cognito' }],
      oauth: [],
      magicLink: true,
      emailOtp: true,
      passkey: true,
      passkeyRelyingParty: { rpId: 'localhost', origins: ['http://localhost:3000'] },
      twoFactor: { totp: true, emailOtp: true },
      hostedUi: true,
    }

    test('reads GET /auth/methods, passkey relying party included', async () => {
      const fetchImpl = mockAuthServer({ '/methods': () => jsonResponse(METHODS) })

      const { data, error } = await makeClient(fetchImpl).getMethods()

      expect(error).toBeNull()
      expect(data).toEqual(METHODS)
      const [url, init] = fetchImpl.mock.calls[0] as FetchCall
      expect(String(url)).toBe(`${AUTH_URL}/methods`)
      expect(init.method ?? 'GET').toBe('GET')
    })

    test('a backend without the route comes back as an error, not a throw', async () => {
      const fetchImpl = mockAuthServer({ '/methods': () => jsonResponse({ message: 'not found' }, 404) })

      const { data, error } = await makeClient(fetchImpl).getMethods()

      expect(data).toBeNull()
      expect(error).toBeInstanceOf(AuthError)
      expect(error?.status).toBe(404)
    })
  })

  describe('passwordless (email OTP + magic link)', () => {
    test('signInWithOtp sends a sign-in OTP', async () => {
      const fetchImpl = mockAuthServer({
        '/email-otp/send-verification-otp': () => jsonResponse({ success: true }),
      })
      const { data, error } = await makeClient(fetchImpl).signInWithOtp({ email: 'a@example.com' })
      expect(error).toBeNull()
      expect(data).toEqual({ success: true })
      const [url, init] = (fetchImpl.mock.calls as FetchCall[])[0]
      expect(String(url)).toBe(`${AUTH_URL}/email-otp/send-verification-otp`)
      expect(JSON.parse(init.body)).toEqual({ email: 'a@example.com', type: 'sign-in' })
    })

    test('verifyOtp verifies the code then exchanges the cookie for a JWT', async () => {
      const token = makeJwt({ sub: 'user-1', email: 'a@example.com', exp: FUTURE_EXP })
      const fetchImpl = mockAuthServer({
        '/sign-in/email-otp': () => jsonResponse({}),
        '/get-session': () => jsonResponse({ session: { id: 's-1' }, user: { id: 'user-1', email: 'a@example.com' } }),
        '/token': () => jsonResponse({ token }),
      })
      const { data, error } = await makeClient(fetchImpl).verifyOtp({
        email: 'a@example.com',
        token: '123456',
      })
      expect(error).toBeNull()
      expect(data.session?.access_token).toBe(token)
      expect((fetchImpl.mock.calls as FetchCall[]).map(([u]) => String(u))).toEqual([
        `${AUTH_URL}/sign-in/email-otp`,
        `${AUTH_URL}/get-session`,
        `${AUTH_URL}/token`,
      ])
    })

    test('verifyOtp surfaces an invalid OTP as an error', async () => {
      const fetchImpl = mockAuthServer({
        '/sign-in/email-otp': () =>
          jsonResponse({ message: 'Invalid OTP', code: 'INVALID_OTP' }, 400),
      })
      const { data, error } = await makeClient(fetchImpl).verifyOtp({
        email: 'a@example.com',
        token: '000000',
      })
      expect(data.session).toBeNull()
      expect(error?.status).toBe(400)
    })

    test('signInWithMagicLink sends a magic link', async () => {
      const fetchImpl = mockAuthServer({
        '/sign-in/magic-link': () => jsonResponse({ status: true }),
      })
      const { data, error } = await makeClient(fetchImpl).signInWithMagicLink({
        email: 'a@example.com',
        callbackURL: '/welcome',
      })
      expect(error).toBeNull()
      expect(data).toEqual({ status: true })
      const [url, init] = (fetchImpl.mock.calls as FetchCall[])[0]
      expect(String(url)).toBe(`${AUTH_URL}/sign-in/magic-link`)
      expect(JSON.parse(init.body)).toEqual({ email: 'a@example.com', callbackURL: '/welcome' })
    })

    test('signInWithOAuth returns the provider authorization URL from /sign-in/social', async () => {
      const fetchImpl = mockAuthServer({
        '/sign-in/social': () => jsonResponse({ url: 'https://idp.example/authorize?c=1', redirect: true }),
      })
      const { data, error } = await makeClient(fetchImpl).signInWithOAuth({
        provider: 'cognito',
        callbackURL: '/welcome',
      })
      expect(error).toBeNull()
      expect(data).toEqual({ provider: 'cognito', url: 'https://idp.example/authorize?c=1' })
      const [url, init] = (fetchImpl.mock.calls as FetchCall[])[0]
      expect(String(url)).toBe(`${AUTH_URL}/sign-in/social`)
      expect(JSON.parse(init.body)).toEqual({ provider: 'cognito', callbackURL: '/welcome' })
    })

    test('signInWithOAuth surfaces a server error in { error }, not a throw', async () => {
      const fetchImpl = mockAuthServer({
        '/sign-in/social': () => jsonResponse({ message: 'provider not configured' }, 400),
      })
      const { data, error } = await makeClient(fetchImpl).signInWithOAuth({ provider: 'cognito' })
      expect(error).toBeInstanceOf(AuthError)
      expect(data).toEqual({ provider: 'cognito', url: null })
    })

    test('signInWithOAuth with no provider is a client-side error, no request', async () => {
      const fetchImpl = mockAuthServer({})
      const { error } = await makeClient(fetchImpl).signInWithOAuth({ provider: '' })
      expect(error).toBeInstanceOf(AuthError)
      expect(fetchImpl).not.toHaveBeenCalled()
    })

    test('signInWithOtp / verifyOtp return a phone-number plugin error (phone OTP off)', async () => {
      const c = makeClient(mockAuthServer({})) as any
      const send = await c.signInWithOtp({ phone: '+15550100' })
      expect(send.error).toMatchObject({ plugin: 'phone-number' })
      const verify = await c.verifyOtp({ phone: '+15550100', token: '1' })
      expect(verify.error).toMatchObject({ plugin: 'phone-number' })
    })
  })

  describe('session', () => {
    test('mints a JWT from the cookie session on first read', async () => {
      const token = makeJwt({ sub: 'user-1', exp: FUTURE_EXP })
      const fetchImpl = mockAuthServer({ ...SIGNED_IN, '/token': () => jsonResponse({ token }) })

      const { data, error } = await makeClient(fetchImpl).getSession()

      expect(error).toBeNull()
      expect(data.session?.access_token).toBe(token)
    })

    test('returns a null session (not an error) when there is no cookie session', async () => {
      const fetchImpl = mockAuthServer({
        '/get-session': () => jsonResponse(null),
        '/token': () => jsonResponse({}, 401),
      })

      const { data, error } = await makeClient(fetchImpl).getSession()

      // Signed-out is a normal state, so this must not surface as an error...
      expect(data.session).toBeNull()
      expect(error).toBeNull()
      // ...nor as a failed request: get-session answers 200, so /token is never asked.
      expect((fetchImpl.mock.calls as FetchCall[]).map(([u]) => String(u))).toEqual([`${AUTH_URL}/get-session`])
    })

    test('a failed get-session check falls back to the token exchange', async () => {
      const token = makeJwt({ sub: 'user-1', exp: FUTURE_EXP })
      const fetchImpl = mockAuthServer({
        '/get-session': () => jsonResponse({ message: 'unavailable' }, 503),
        '/token': () => jsonResponse({ token }),
      })

      const { data, error } = await makeClient(fetchImpl).getSession()

      expect(error).toBeNull()
      expect(data.session?.access_token).toBe(token)
    })

    test.each([401, 403])(
      'a get-session %i (the request was refused, e.g. a wrong apikey) is an error, not signed out',
      async (status) => {
        const fetchImpl = mockAuthServer({
          '/get-session': () => jsonResponse({ message: 'refused' }, status),
          '/token': () => jsonResponse({}, status),
        })

        const { data, error } = await makeClient(fetchImpl).getSession()

        expect(data.session).toBeNull()
        expect(error?.status).toBe(status)
        expect((fetchImpl.mock.calls as FetchCall[]).map(([u]) => String(u))).toEqual([
          `${AUTH_URL}/get-session`,
        ])
      }
    )

    test("the session's user is the server's record, two-factor flag included", async () => {
      const token = makeJwt({ sub: 'user-1', email: 'a@example.com', exp: FUTURE_EXP })
      const fetchImpl = mockAuthServer({
        '/get-session': () =>
          jsonResponse({
            session: { id: 's-1' },
            user: { id: 'user-1', email: 'a@example.com', name: 'Ada', emailVerified: true, twoFactorEnabled: true },
          }),
        '/token': () => jsonResponse({ token }),
      })

      const { data } = await makeClient(fetchImpl).getSession()

      expect(data.session?.access_token).toBe(token)
      expect(data.session?.user).toMatchObject({
        id: 'user-1',
        email: 'a@example.com',
        name: 'Ada',
        emailVerified: true,
        twoFactorEnabled: true,
      })
    })

    test('a session that ended between the two calls is still a null session', async () => {
      const fetchImpl = mockAuthServer({ ...SIGNED_IN, '/token': () => jsonResponse({}, 401) })

      const { data, error } = await makeClient(fetchImpl).getSession()

      expect(data.session).toBeNull()
      expect(error).toBeNull()
    })

    test('serves a cached unexpired session without re-hitting the server', async () => {
      const fetchImpl = mockAuthServer({
        ...SIGNED_IN,
        '/token': () => jsonResponse({ token: makeJwt({ sub: 'u', exp: FUTURE_EXP }) }),
      })
      const client = makeClient(fetchImpl)

      await client.getSession()
      await client.getSession()

      // get-session + token for the first read; the second is served from the cache.
      expect(fetchImpl).toHaveBeenCalledTimes(2)
    })

    test('re-mints when the cached JWT has expired', async () => {
      const expired = makeJwt({ sub: 'u', exp: Math.floor(Date.now() / 1000) - 60 })
      const fresh = makeJwt({ sub: 'u', exp: FUTURE_EXP })
      let call = 0
      const fetchImpl = mockAuthServer({
        ...SIGNED_IN,
        '/token': () => jsonResponse({ token: call++ === 0 ? expired : fresh }),
      })
      const client = makeClient(fetchImpl)

      await client.getSession()
      const { data } = await client.getSession()

      // Each read re-checks get-session and re-mints, since the first JWT came back expired.
      expect(fetchImpl).toHaveBeenCalledTimes(4)
      expect(data.session?.access_token).toBe(fresh)
    })

    test('carries no refresh token, because the backend issues none', async () => {
      const fetchImpl = mockAuthServer({
        '/token': () => jsonResponse({ token: makeJwt({ sub: 'u', exp: FUTURE_EXP }) }),
      })

      const { data } = await makeClient(fetchImpl).getSession()

      expect(data.session?.refresh_token).toBe('')
    })

    test('derives expires_at from the JWT exp claim', async () => {
      const fetchImpl = mockAuthServer({
        '/token': () => jsonResponse({ token: makeJwt({ sub: 'u', exp: FUTURE_EXP }) }),
      })

      const { data } = await makeClient(fetchImpl).getSession()

      expect(data.session?.expires_at).toBe(FUTURE_EXP)
      expect(data.session?.expires_in).toBeGreaterThan(0)
    })

    test('a re-read past the cached JWT expiry that finds no session emits SIGNED_OUT once', async () => {
      let alive = true
      const fetchImpl = mockAuthServer({
        '/get-session': () =>
          jsonResponse(alive ? { session: { id: 's-1' }, user: { id: 'user-1' } } : null),
        '/token': () =>
          jsonResponse({ token: makeJwt({ sub: 'u', exp: Math.floor(Date.now() / 1000) - 60 }) }),
      })
      const client = makeClient(fetchImpl)
      await client.getSession()
      const events: string[] = []
      client.onAuthStateChange((event) => {
        events.push(event)
      })

      alive = false
      expect((await client.getSession()).data.session).toBeNull()
      expect((await client.getSession()).data.session).toBeNull()

      expect(events).toEqual(['INITIAL_SESSION', 'SIGNED_OUT'])
    })

    test('a re-read past the cached JWT expiry whose session check fails is an error, not a sign-out', async () => {
      // The auth database is down: get-session fails, and the token exchange's own session lookup
      // reads that failure as no session.
      let dbDown = false
      const fetchImpl = mockAuthServer({
        '/get-session': () =>
          dbDown
            ? jsonResponse({ message: 'Internal Server Error' }, 500)
            : jsonResponse({ session: { id: 's-1' }, user: { id: 'user-1' } }),
        '/token': () =>
          dbDown
            ? jsonResponse({ message: 'Unauthorized' }, 401)
            : jsonResponse({
                token: makeJwt({ sub: 'u', exp: Math.floor(Date.now() / 1000) - 60 }),
              }),
      })
      const client = makeClient(fetchImpl)
      await client.getSession()
      const events: string[] = []
      client.onAuthStateChange((event) => {
        events.push(event)
      })

      dbDown = true
      const { error } = await client.getSession()
      dbDown = false

      expect(error?.status).toBe(500)
      expect((await client.getSession()).data.session).not.toBeNull()
      expect(events).toEqual(['INITIAL_SESSION'])
    })
  })

  describe('a session JWT the data plane refused (_sessionAfterRefusal)', () => {
    /** A backend whose cookie session the test ends, minting each of `mints` in turn. */
    function backend(mints: string[]) {
      const state = { alive: true, getSessionStatus: 200, tokenMints: 0 }
      const fetchImpl = mockAuthServer({
        '/get-session': () =>
          state.getSessionStatus !== 200
            ? jsonResponse({ message: 'refused' }, state.getSessionStatus)
            : jsonResponse(state.alive ? { session: { id: 's-1' }, user: { id: 'user-1' } } : null),
        '/token': () => {
          state.tokenMints++
          return state.alive ? jsonResponse({ token: mints.shift() }) : jsonResponse({}, 401)
        },
      })
      return { state, client: makeClient(fetchImpl) }
    }

    async function signedIn(mints: string[]) {
      const { state, client } = backend(mints)
      const held = (await client.getSession()).data.session?.access_token as string
      const events: string[] = []
      client.onAuthStateChange((event) => {
        events.push(event)
      })
      return {
        state,
        client,
        held,
        events,
        afterRefusal: (token: string) => (client as any)._sessionAfterRefusal(token),
      }
    }

    const A = makeJwt({ sub: 'user-1', n: 1, exp: FUTURE_EXP })
    const B = makeJwt({ sub: 'user-1', n: 2, exp: FUTURE_EXP })

    test('the session is gone: drops it, emits SIGNED_OUT once, and returns null', async () => {
      const { state, client, held, events, afterRefusal } = await signedIn([A])
      state.alive = false

      expect(await afterRefusal(held)).toBeNull()

      expect(events).toEqual(['INITIAL_SESSION', 'SIGNED_OUT'])
      expect((await client.getSession()).data.session).toBeNull()
    })

    test('the session is live: re-mints and returns the fresh session, with no SIGNED_OUT', async () => {
      const { client, held, events, afterRefusal } = await signedIn([A, B])

      expect((await afterRefusal(held))?.access_token).toBe(B)

      expect(events).toEqual(['INITIAL_SESSION'])
      expect((await client.getSession()).data.session?.access_token).toBe(B)
    })

    test('two refusals of one JWT share one re-mint, and neither signs out', async () => {
      const { state, held, events, afterRefusal } = await signedIn([A, B])

      const [first, second] = await Promise.all([afterRefusal(held), afterRefusal(held)])

      expect(first?.access_token).toBe(B)
      expect(second?.access_token).toBe(B)
      expect(state.tokenMints).toBe(2)
      expect(events).toEqual(['INITIAL_SESSION'])
    })

    test('two refusals of one JWT with the session gone emit SIGNED_OUT once', async () => {
      const { state, held, events, afterRefusal } = await signedIn([A])
      state.alive = false

      expect(await Promise.all([afterRefusal(held), afterRefusal(held)])).toEqual([null, null])

      expect(events).toEqual(['INITIAL_SESSION', 'SIGNED_OUT'])
    })

    test('a refusal of a JWT already replaced returns the current session without a request', async () => {
      const { state, held, events, afterRefusal } = await signedIn([A, B])
      await afterRefusal(held)

      expect((await afterRefusal(held))?.access_token).toBe(B)

      expect(state.tokenMints).toBe(2)
      expect(events).toEqual(['INITIAL_SESSION'])
    })

    test('a refused re-read (a wrong apikey) rejects, and does not sign out', async () => {
      const { state, held, events, afterRefusal } = await signedIn([A])
      state.getSessionStatus = 401

      await expect(afterRefusal(held)).rejects.toMatchObject({ status: 401 })

      expect(events).toEqual(['INITIAL_SESSION'])
    })

    test('a re-read whose session check fails (the auth database down) rejects, and does not sign out', async () => {
      const { state, client, held, events, afterRefusal } = await signedIn([A, B])
      state.getSessionStatus = 500
      state.alive = false

      await expect(afterRefusal(held)).rejects.toMatchObject({ status: 500 })

      expect(events).toEqual(['INITIAL_SESSION'])
      expect((await client.getSession()).data.session?.access_token).toBe(held)
    })

    test('a SIGNED_OUT listener that reads the session gets an answer', async () => {
      const { state, client, held, afterRefusal } = await signedIn([A])
      state.alive = false
      const read: Array<string | null> = []
      client.onAuthStateChange(async (event) => {
        if (event === 'SIGNED_OUT')
          read.push((await client.getSession()).data.session?.access_token ?? null)
      })

      expect(await afterRefusal(held)).toBeNull()

      expect(read).toEqual([null])
    })
  })

  describe('a session read while a sign-in is in flight waits for it', () => {
    /**
     * An auth server whose session cookie exists only once the sign-in call it is holding has
     * answered: `release()` lets that call (and so the cookie) through.
     */
    function slowSignInServer(signInPath: string) {
      const token = makeJwt({ sub: 'user-1', email: 'a@example.com', exp: FUTURE_EXP })
      let cookie = false
      let release!: () => void
      const held = new Promise<void>((resolve) => (release = resolve))
      const fetchImpl = mockAuthServer({
        [signInPath]: (async () => {
          await held
          cookie = true
          return jsonResponse({})
        }) as unknown as () => Response,
        '/get-session': () =>
          jsonResponse(
            cookie ? { session: { id: 's-1' }, user: { id: 'user-1', email: 'a@example.com' } } : null
          ),
        '/token': () => (cookie ? jsonResponse({ token }) : jsonResponse({}, 401)),
      })
      return { fetchImpl, token, release }
    }

    const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

    const credentials = { email: 'a@example.com', password: 'pw-12345678' }
    test.each([
      ['signUp', '/sign-up/email', (c: BackendAuthClient) => c.signUp(credentials)],
      ['signInWithPassword', '/sign-in/email', (c: BackendAuthClient) => c.signInWithPassword(credentials)],
      [
        'verifyOtp',
        '/sign-in/email-otp',
        (c: BackendAuthClient) => c.verifyOtp({ email: credentials.email, token: '123456' }),
      ],
    ])('getSession during %s returns the new session, not a signed-out one', async (_n, path, signIn) => {
      const { fetchImpl, token, release } = slowSignInServer(path)
      const client = makeClient(fetchImpl)

      const signingIn = signIn(client)
      await flush()
      // The data request a caller makes before awaiting the sign-in.
      const reading = client.getSession()
      await flush()
      release()

      const { data, error } = await reading
      expect(error).toBeNull()
      expect(data.session?.access_token).toBe(token)
      expect((await signingIn).data.session?.access_token).toBe(token)
      // The read waited instead of asking the server while signed out.
      const paths = (fetchImpl.mock.calls as FetchCall[]).map(([u]) => new URL(String(u)).pathname)
      expect(paths.filter((p) => p.endsWith('/get-session'))).toHaveLength(1)
    })

    test('a read started before a sign-in cannot clear the session the sign-in saved', async () => {
      const token = makeJwt({ sub: 'user-1', exp: FUTURE_EXP })
      let cookie = false
      let releaseRead!: () => void
      const readHeld = new Promise<void>((resolve) => (releaseRead = resolve))
      const fetchImpl = mockAuthServer({
        '/sign-in/email': () => {
          cookie = true
          return jsonResponse({})
        },
        // The first get-session (the early read) is held, and answers as of before the sign-in.
        '/get-session': (() => {
          if (!cookie) return readHeld.then(() => jsonResponse(null))
          return jsonResponse({ session: { id: 's-1' }, user: { id: 'user-1' } })
        }) as unknown as () => Response,
        '/token': () => jsonResponse({ token }),
      })
      const client = makeClient(fetchImpl)

      const early = client.getSession()
      await flush()
      await client.signInWithPassword({ email: 'a@example.com', password: 'pw-12345678' })
      releaseRead()

      // The early read answers with the newer session, and leaves it cached: the next read is
      // served from it, with no request.
      expect((await early).data.session?.access_token).toBe(token)
      const calls = fetchImpl.mock.calls.length
      expect((await client.getSession()).data.session?.access_token).toBe(token)
      expect(fetchImpl.mock.calls.length).toBe(calls)
    })

    test('a read started before a sign-out cannot return the session it dropped', async () => {
      const token = makeJwt({ sub: 'user-1', exp: Math.floor(Date.now() / 1000) - 60 })
      let releaseRead!: () => void
      const readHeld = new Promise<void>((resolve) => (releaseRead = resolve))
      let reads = 0
      const fetchImpl = mockAuthServer({
        // The read answers as of before the sign-out: still signed in.
        '/get-session': (() => {
          const live = () => jsonResponse({ session: { id: 's-1' }, user: { id: 'user-1' } })
          return reads++ === 0 ? live() : readHeld.then(live)
        }) as unknown as () => Response,
        '/token': () => jsonResponse({ token }),
        '/sign-out': () => jsonResponse({ success: true }),
      })
      const client = makeClient(fetchImpl)
      // An expired JWT, so the next read goes back to the server.
      await client.getSession()

      const reading = client.getSession()
      await new Promise((resolve) => setTimeout(resolve, 0))
      await client.signOut()
      releaseRead()

      expect((await reading).data.session).toBeNull()
    })

    test('a sign-out in another tab ends a read already out, even with nothing cached', async () => {
      let releaseRead!: () => void
      const readHeld = new Promise<void>((resolve) => (releaseRead = resolve))
      const fetchImpl = mockAuthServer({
        // The read answers as of before the other tab signed out: still signed in.
        '/get-session': (() =>
          readHeld.then(() =>
            jsonResponse({ session: { id: 's-1' }, user: { id: 'user-1' } })
          )) as unknown as () => Response,
        '/token': () => jsonResponse({ token: makeJwt({ sub: 'user-1', exp: FUTURE_EXP }) }),
      })
      const client = makeClient(fetchImpl)

      const reading = client.getSession()
      await flush()
      await (client as any)._onPeerAuthEvent({ type: 'SIGNED_OUT' })
      releaseRead()

      expect((await reading).data.session).toBeNull()
    })

    test('a read that fails after a sign-in finished answers with the new session', async () => {
      const token = makeJwt({ sub: 'user-1', exp: FUTURE_EXP })
      let cookie = false
      let releaseRead!: () => void
      const readHeld = new Promise<void>((resolve) => (releaseRead = resolve))
      const fetchImpl = mockAuthServer({
        '/sign-in/email': () => {
          cookie = true
          return jsonResponse({})
        },
        '/get-session': () => jsonResponse({ session: { id: 's-1' }, user: { id: 'user-1' } }),
        // The early read's exchange is held, then fails; the sign-in's own exchange succeeds.
        '/token': (() =>
          cookie
            ? jsonResponse({ token })
            : readHeld.then(() => jsonResponse({ message: 'unavailable' }, 500))) as unknown as () => Response,
      })
      const client = makeClient(fetchImpl)

      const early = client.getSession()
      await flush()
      await client.signInWithPassword({ email: 'a@example.com', password: 'pw-12345678' })
      releaseRead()

      const { data, error } = await early
      expect(error).toBeNull()
      expect(data.session?.access_token).toBe(token)
    })

    test('concurrent reads share one token exchange', async () => {
      const fetchImpl = mockAuthServer({
        ...SIGNED_IN,
        '/token': () => jsonResponse({ token: makeJwt({ sub: 'u', exp: FUTURE_EXP }) }),
      })
      const client = makeClient(fetchImpl)

      const [a, b, c] = await Promise.all([
        client.getSession(),
        client.getSession(),
        client.getSession(),
      ])

      expect(b.data.session?.access_token).toBe(a.data.session?.access_token)
      expect(c.data.session?.access_token).toBe(a.data.session?.access_token)
      expect(fetchImpl).toHaveBeenCalledTimes(2)
    })

    test('a signed-out read with no sign-in in flight does not wait', async () => {
      vi.useFakeTimers()
      try {
        const fetchImpl = mockAuthServer({ '/get-session': () => jsonResponse(null) })
        const { data } = await makeClient(fetchImpl).getSession()
        expect(data.session).toBeNull()
      } finally {
        vi.useRealTimers()
      }
    })

    test('a sign-in that never answers holds a read only up to the wait limit', async () => {
      vi.useFakeTimers()
      try {
        const fetchImpl = mockAuthServer({
          '/sign-in/email': (() => new Promise(() => {})) as unknown as () => Response,
          '/get-session': () => jsonResponse(null),
        })
        const client = makeClient(fetchImpl)
        void client.signInWithPassword({ email: 'a@example.com', password: 'pw-12345678' })

        let settled = false
        const reading = client.getSession().then((r) => {
          settled = true
          return r
        })
        await vi.advanceTimersByTimeAsync(PENDING_SIGN_IN_WAIT_MS - 1)
        expect(settled).toBe(false)
        await vi.advanceTimersByTimeAsync(1)

        expect((await reading).data.session).toBeNull()

        // The hung sign-in no longer counts: a later read does not wait at all.
        let later = false
        const again = client.getSession().then((r) => {
          later = true
          return r
        })
        await vi.advanceTimersByTimeAsync(0)
        expect(later).toBe(true)
        expect((await again).data.session).toBeNull()
      } finally {
        vi.useRealTimers()
      }
    })

    test('a SIGNED_IN listener that reads the session does not wait on its own sign-in', async () => {
      const token = makeJwt({ sub: 'user-1', exp: FUTURE_EXP })
      const fetchImpl = mockAuthServer({
        '/sign-in/email': () => jsonResponse({}),
        ...SIGNED_IN,
        '/token': () => jsonResponse({ token }),
      })
      const client = makeClient(fetchImpl)
      let seen: string | undefined
      client.onAuthStateChange(async (event) => {
        if (event === 'SIGNED_IN') seen = (await client.getSession()).data.session?.access_token
      })

      vi.useFakeTimers()
      try {
        // Under fake timers a wait would never end, so this resolving shows there was none.
        await client.signInWithPassword({ email: 'a@example.com', password: 'pw-12345678' })
      } finally {
        vi.useRealTimers()
      }
      expect(seen).toBe(token)
    })
  })

  describe('refreshSession', () => {
    test('re-exchanges the cookie rather than presenting a refresh token', async () => {
      const token = makeJwt({ sub: 'u', exp: FUTURE_EXP })
      const fetchImpl = mockAuthServer({ '/token': () => jsonResponse({ token }) })

      const { data, error } = await makeClient(fetchImpl).refreshSession()

      expect(error).toBeNull()
      expect(data.session?.access_token).toBe(token)
      const [, init] = fetchImpl.mock.calls[0] as FetchCall
      expect(init.method).toBe('GET')
      // No refresh grant: nothing is posted to obtain a new token. The better-auth
      // fetch layer spells an absent body `null` rather than omitting the key.
      expect(init.body ?? null).toBeNull()
    })

    test('errors when the cookie session is gone', async () => {
      const fetchImpl = mockAuthServer({
        '/get-session': () => jsonResponse(null),
        '/token': () => jsonResponse({}, 401),
      })

      const { data, error } = await makeClient(fetchImpl).refreshSession()

      expect(data.session).toBeNull()
      expect(error).toBeInstanceOf(AuthError)
    })
  })

  describe('getUser', () => {
    test('reads the server-authoritative /get-session', async () => {
      const fetchImpl = mockAuthServer({
        '/get-session': () =>
          jsonResponse({
            user: {
              id: 'user-1',
              email: 'a@example.com',
              name: 'Ada',
              emailVerified: true,
              createdAt: '2026-01-01T00:00:00Z',
            },
          }),
      })

      const { data, error } = await makeClient(fetchImpl).getUser()

      expect(error).toBeNull()
      expect(data.user?.id).toBe('user-1')
      expect(data.user?.email).toBe('a@example.com')
      expect(data.user?.name).toBe('Ada')
      expect(data.user?.emailVerified).toBe(true)
    })

    test('returns a null user when signed out', async () => {
      const fetchImpl = mockAuthServer({ '/get-session': () => jsonResponse({ user: null }) })

      const { data, error } = await makeClient(fetchImpl).getUser()

      expect(data.user).toBeNull()
      expect(error).toBeNull()
    })
  })

  describe('sign-out', () => {
    test('posts to /sign-out and clears the cached session', async () => {
      const fetchImpl = mockAuthServer({
        '/token': () => jsonResponse({ token: makeJwt({ sub: 'u', exp: FUTURE_EXP }) }),
        '/sign-out': () => jsonResponse({}),
      })
      const client = makeClient(fetchImpl)
      await client.getSession()

      const { error } = await client.signOut()

      expect(error).toBeNull()
      expect(
        (fetchImpl.mock.calls as FetchCall[]).some(([u]) => String(u) === `${AUTH_URL}/sign-out`)
      ).toBe(true)
    })

    test('still clears the local session when the server call fails', async () => {
      const fetchImpl = mockAuthServer({
        '/token': () => jsonResponse({ token: makeJwt({ sub: 'u', exp: FUTURE_EXP }) }),
        '/sign-out': () => jsonResponse({ message: 'boom' }, 500),
      })
      const client = makeClient(fetchImpl)
      await client.getSession()

      const { error } = await client.signOut()

      // The error is reported, but a client that cannot reach the server must not
      // keep believing it is signed in.
      expect(error).toBeInstanceOf(AuthError)
      expect(client['currentSession']).toBeNull()
    })

    test('offline, it reports status 0, clears the local session and emits SIGNED_OUT', async () => {
      const fetchImpl = mockAuthServer({
        '/token': () => jsonResponse({ token: makeJwt({ sub: 'u', exp: FUTURE_EXP }) }),
      })
      const client = makeClient(fetchImpl)
      await client.getSession()
      const events: string[] = []
      client.onAuthStateChange((event) => {
        events.push(event)
      })
      fetchImpl.mockImplementation(async () => {
        throw new TypeError('fetch failed')
      })

      const { error } = await client.signOut()

      expect(isAuthRetryableFetchError(error)).toBe(true)
      expect(error?.status).toBe(0)
      expect(client['currentSession']).toBeNull()
      expect(events).toContain('SIGNED_OUT')
    })
  })

  describe('onAuthStateChange', () => {
    test('emits INITIAL_SESSION with the cached session, without any network call', async () => {
      const fetchImpl = mockAuthServer({
        '/token': () => jsonResponse({ token: makeJwt({ sub: 'u', exp: FUTURE_EXP }) }),
      })
      const client = makeClient(fetchImpl)
      await client.getSession()
      fetchImpl.mockClear()
      const seen: Array<[string, string | undefined]> = []

      client.onAuthStateChange((event, session) => {
        seen.push([event, session?.access_token])
      })
      await new Promise((r) => setTimeout(r, 0))

      expect(seen[0][0]).toBe('INITIAL_SESSION')
      expect(seen[0][1]).toBeDefined()
      // Subscribing must not trigger I/O — it would fire on every client construction.
      expect(fetchImpl).not.toHaveBeenCalled()
    })

    test('emits INITIAL_SESSION as null when nothing is cached yet', async () => {
      const fetchImpl = mockAuthServer({})
      const seen: Array<[string, unknown]> = []

      makeClient(fetchImpl).onAuthStateChange((event, session) => {
        seen.push([event, session])
      })
      await new Promise((r) => setTimeout(r, 0))

      expect(seen).toEqual([['INITIAL_SESSION', null]])
      expect(fetchImpl).not.toHaveBeenCalled()
    })

    test('emits SIGNED_IN on sign-in and SIGNED_OUT on sign-out', async () => {
      const fetchImpl = mockAuthServer({
        '/sign-in/email': () => jsonResponse({}),
        '/token': () => jsonResponse({ token: makeJwt({ sub: 'u', exp: FUTURE_EXP }) }),
        '/sign-out': () => jsonResponse({}),
      })
      const client = makeClient(fetchImpl)
      const events: string[] = []
      client.onAuthStateChange((event) => {
        events.push(event)
      })
      await new Promise((r) => setTimeout(r, 0))

      await client.signInWithPassword({ email: 'a@example.com', password: 'pw-12345678' })
      await client.signOut()

      expect(events).toEqual(['INITIAL_SESSION', 'SIGNED_IN', 'SIGNED_OUT'])
    })

    test('emits TOKEN_REFRESHED on refreshSession', async () => {
      const fetchImpl = mockAuthServer({
        '/token': () => jsonResponse({ token: makeJwt({ sub: 'u', exp: FUTURE_EXP }) }),
      })
      const client = makeClient(fetchImpl)
      const events: string[] = []
      client.onAuthStateChange((event) => {
        events.push(event)
      })
      await new Promise((r) => setTimeout(r, 0))

      await client.refreshSession()

      expect(events).toContain('TOKEN_REFRESHED')
    })

    test('unsubscribe stops delivery', async () => {
      const fetchImpl = mockAuthServer({
        '/sign-in/email': () => jsonResponse({}),
        '/token': () => jsonResponse({ token: makeJwt({ sub: 'u', exp: FUTURE_EXP }) }),
      })
      const client = makeClient(fetchImpl)
      const events: string[] = []
      const {
        data: { subscription },
      } = client.onAuthStateChange((event) => {
        events.push(event)
      })
      await new Promise((r) => setTimeout(r, 0))
      subscription.unsubscribe()

      await client.signInWithPassword({ email: 'a@example.com', password: 'pw-12345678' })

      expect(events).not.toContain('SIGNED_IN')
    })

    test('a throwing listener does not break the caller', async () => {
      const fetchImpl = mockAuthServer({
        '/sign-in/email': () => jsonResponse({}),
        '/token': () => jsonResponse({ token: makeJwt({ sub: 'u', exp: FUTURE_EXP }) }),
      })
      const client = makeClient(fetchImpl)
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      client.onAuthStateChange(() => {
        throw new Error('listener blew up')
      })
      await new Promise((r) => setTimeout(r, 0))

      const { error } = await client.signInWithPassword({
        email: 'a@example.com',
        password: 'pw-12345678',
      })

      expect(error).toBeNull()
      warn.mockRestore()
    })
  })

  describe('cookie transport', () => {
    test("sends credentials: 'include' on every request", async () => {
      // The session cookie is HTTP-only; without this the browser never attaches it
      // and every call would look signed-out.
      const fetchImpl = mockAuthServer({
        '/sign-in/email': () => jsonResponse({}),
        '/token': () => jsonResponse({ token: makeJwt({ sub: 'u', exp: FUTURE_EXP }) }),
      })

      await makeClient(fetchImpl).signInWithPassword({
        email: 'a@example.com',
        password: 'pw-12345678',
      })

      expect(fetchImpl.mock.calls.length).toBeGreaterThan(0)
      for (const [, init] of fetchImpl.mock.calls as FetchCall[]) {
        expect(init.credentials).toBe('include')
      }
    })

    test('does not send an Authorization header of its own', async () => {
      // A Bearer here would make every /auth call look like a service-token request
      // and defeat cookie-based sign-in.
      const fetchImpl = mockAuthServer({
        '/token': () => jsonResponse({ token: makeJwt({ sub: 'u', exp: FUTURE_EXP }) }),
      })

      await makeClient(fetchImpl).getSession()

      const [, init] = fetchImpl.mock.calls[0] as FetchCall
      expect(Object.keys(init.headers).map((h) => h.toLowerCase())).not.toContain('authorization')
    })
  })

  describe('in-memory session', () => {
    /**
     * The JWT lives only in the client's memory: the cookie is the durable credential and the
     * JWT is re-minted from it, so a token at rest would be XSS exposure for no gain. Run in a
     * browser-shaped global (a `window` and a `localStorage`) so a regression to the inherited
     * supabase-js localStorage default would show up here.
     */
    test('never touches localStorage across sign-in, getSession and sign-out', async () => {
      const g = globalThis as { window?: unknown; localStorage?: unknown }
      const saved = { window: g.window, localStorage: g.localStorage }
      const localStorage = { getItem: vi.fn(), setItem: vi.fn(), removeItem: vi.fn() }
      g.window = globalThis
      g.localStorage = localStorage
      try {
        const fetchImpl = mockAuthServer({
          '/sign-in/email': () => jsonResponse({}),
          '/token': () => jsonResponse({ token: makeJwt({ sub: 'u', exp: FUTURE_EXP }) }),
          '/sign-out': () => jsonResponse({}),
        })
        const client = makeClient(fetchImpl, { crossTabSync: false })

        await client.signInWithPassword({ email: 'a@example.com', password: 'pw-12345678' })
        expect((await client.getSession()).data.session).not.toBeNull()
        await client.signOut()

        expect(localStorage.getItem).not.toHaveBeenCalled()
        expect(localStorage.setItem).not.toHaveBeenCalled()
        expect(localStorage.removeItem).not.toHaveBeenCalled()
      } finally {
        g.window = saved.window
        g.localStorage = saved.localStorage
        if (saved.window === undefined) delete g.window
        if (saved.localStorage === undefined) delete g.localStorage
      }
    })

    test('drops the cached session on sign-out, so the next getSession re-derives', async () => {
      const fetchImpl = mockAuthServer({
        '/token': () => jsonResponse({ token: makeJwt({ sub: 'u', exp: FUTURE_EXP }) }),
        '/sign-out': () => jsonResponse({}),
      })
      const client = makeClient(fetchImpl)
      await client.getSession()

      await client.signOut()

      expect(client['currentSession']).toBeNull()
    })
  })

  describe('cross-tab sync', () => {
    // BroadcastChannel delivers asynchronously, and the receiving tab then re-mints over fetch.
    const flush = () => new Promise((r) => setTimeout(r, 20))
    const g = globalThis as { window?: unknown }
    let savedWindow: unknown
    const tabs: BackendAuthClient[] = []

    beforeEach(() => {
      savedWindow = g.window
      // A browser-shaped global: the channel is only opened when a `window` exists.
      g.window = globalThis
    })

    afterEach(() => {
      for (const tab of tabs.splice(0)) tab['authChannel']?.close()
      if (savedWindow === undefined) delete g.window
      else g.window = savedWindow
      vi.restoreAllMocks()
    })

    /** One auth server whose cookie session both tabs share. */
    function sharedCookieServer(state: { signedIn: boolean }) {
      return () =>
        mockAuthServer({
          '/sign-in/email': () => {
            state.signedIn = true
            return jsonResponse({})
          },
          '/sign-out': () => {
            state.signedIn = false
            return jsonResponse({})
          },
          '/get-session': () =>
            jsonResponse(state.signedIn ? { session: { id: 's-1' }, user: { id: 'u' } } : null),
          '/token': () =>
            state.signedIn
              ? jsonResponse({ token: makeJwt({ sub: 'u', exp: FUTURE_EXP }) })
              : jsonResponse({ message: 'Unauthorized' }, 401),
        })
    }

    function openTab(fetchImpl: Mock, overrides: Record<string, unknown> = {}) {
      const tab = makeClient(fetchImpl, { storageKey: 'backend-xtab-test', ...overrides })
      tabs.push(tab)
      return tab
    }

    function tokenCalls(fetchImpl: Mock): number {
      return (fetchImpl.mock.calls as FetchCall[]).filter(([u]) => String(u).endsWith('/token'))
        .length
    }

    function cookieReads(fetchImpl: Mock): number {
      return (fetchImpl.mock.calls as FetchCall[]).filter(([u]) =>
        String(u).endsWith('/get-session')
      ).length
    }

    test('a sign-out in one tab signs the other out and drops its cached JWT', async () => {
      const server = sharedCookieServer({ signedIn: true })
      const fetchA = server()
      const fetchB = server()
      const a = openTab(fetchA)
      const b = openTab(fetchB)
      await a.getSession()
      await b.getSession()
      const events: string[] = []
      b.onAuthStateChange((event) => {
        events.push(event)
      })
      await flush()
      fetchB.mockClear()

      await a.signOut()
      await flush()

      expect(events).toEqual(['INITIAL_SESSION', 'SIGNED_OUT'])
      // The peer message only drops the cache; the next read goes back to the cookie.
      expect(cookieReads(fetchB)).toBe(0)
      const { data } = await b.getSession()
      expect(cookieReads(fetchB)).toBe(1)
      expect(data.session).toBeNull()
    })

    test('a sign-in in one tab makes the other re-mint from /token and emit SIGNED_IN', async () => {
      const server = sharedCookieServer({ signedIn: false })
      const fetchA = server()
      const fetchB = server()
      const a = openTab(fetchA)
      const b = openTab(fetchB)
      const events: Array<[string, string | undefined]> = []
      b.onAuthStateChange((event, session) => {
        events.push([event, session?.user.id])
      })
      await flush()

      await a.signInWithPassword({ email: 'a@example.com', password: 'pw-12345678' })
      await flush()

      expect(events).toEqual([
        ['INITIAL_SESSION', undefined],
        ['SIGNED_IN', 'u'],
      ])
      expect(tokenCalls(fetchB)).toBe(1)
      // B now serves its own freshly minted JWT from cache.
      expect((await b.getSession()).data.session?.user.id).toBe('u')
      expect(tokenCalls(fetchB)).toBe(1)
    })

    test('TOKEN_REFRESHED stays local', async () => {
      const server = sharedCookieServer({ signedIn: true })
      const a = openTab(server())
      const b = openTab(server())
      const events: string[] = []
      b.onAuthStateChange((event) => {
        events.push(event)
      })
      const post = vi.spyOn(BroadcastChannel.prototype, 'postMessage')

      await a.refreshSession()
      await flush()

      expect(post).not.toHaveBeenCalled()
      expect(events).toEqual(['INITIAL_SESSION'])
    })

    test('a session one tab finds gone signs out only that tab', async () => {
      const state = { signedIn: true }
      const server = sharedCookieServer(state)
      const a = openTab(server())
      const b = openTab(server())
      const held = (await a.getSession()).data.session?.access_token as string
      const aEvents: string[] = []
      a.onAuthStateChange((event) => {
        aEvents.push(event)
      })
      const bEvents: string[] = []
      b.onAuthStateChange((event) => {
        bEvents.push(event)
      })
      const post = vi.spyOn(BroadcastChannel.prototype, 'postMessage')

      state.signedIn = false
      expect(await (a as any)._sessionAfterRefusal(held)).toBeNull()
      await flush()

      expect(aEvents).toEqual(['INITIAL_SESSION', 'SIGNED_OUT'])
      expect(bEvents).toEqual(['INITIAL_SESSION'])
      expect(post).not.toHaveBeenCalled()
    })

    test('a message carries only the event name, never a token', async () => {
      const server = sharedCookieServer({ signedIn: false })
      const a = openTab(server())
      openTab(server())
      const post = vi.spyOn(BroadcastChannel.prototype, 'postMessage')

      await a.signInWithPassword({ email: 'a@example.com', password: 'pw-12345678' })
      await a.signOut()
      await flush()

      expect(post.mock.calls.map(([payload]) => payload)).toEqual([
        { type: 'SIGNED_IN' },
        { type: 'SIGNED_OUT' },
      ])
      for (const [payload] of post.mock.calls) {
        expect(Object.keys(payload as object)).toEqual(['type'])
      }
    })

    test('a peer event is not re-broadcast (no ping-pong)', async () => {
      const server = sharedCookieServer({ signedIn: false })
      const a = openTab(server())
      const b = openTab(server())
      const bEvents: string[] = []
      b.onAuthStateChange((event) => {
        bEvents.push(event)
      })
      const post = vi.spyOn(BroadcastChannel.prototype, 'postMessage')

      await a.signInWithPassword({ email: 'a@example.com', password: 'pw-12345678' })
      await flush()
      await a.signOut()
      await flush()

      // B heard both, but only A ever posted.
      expect(bEvents).toEqual(['INITIAL_SESSION', 'SIGNED_IN', 'SIGNED_OUT'])
      expect(post).toHaveBeenCalledTimes(2)
    })

    test('crossTabSync: false opens no channel and hears no peer', async () => {
      const server = sharedCookieServer({ signedIn: false })
      const a = openTab(server())
      const fetchB = server()
      const b = openTab(fetchB, { crossTabSync: false })
      const events: string[] = []
      b.onAuthStateChange((event) => {
        events.push(event)
      })

      await a.signInWithPassword({ email: 'a@example.com', password: 'pw-12345678' })
      await flush()

      expect(b['authChannel']).toBeNull()
      expect(events).toEqual(['INITIAL_SESSION'])
      expect(fetchB).not.toHaveBeenCalled()
    })

    test('close() stops a tab hearing its peers, and is idempotent', async () => {
      const server = sharedCookieServer({ signedIn: false })
      const a = openTab(server())
      const fetchB = server()
      const b = openTab(fetchB)
      const events: string[] = []
      b.onAuthStateChange((event) => {
        events.push(event)
      })

      b.close()
      b.close()
      await a.signInWithPassword({ email: 'a@example.com', password: 'pw-12345678' })
      await flush()

      expect(b['authChannel']).toBeNull()
      expect(events).toEqual(['INITIAL_SESSION'])
      expect(fetchB).not.toHaveBeenCalled()
    })

    test('no channel is opened outside a browser (no window)', () => {
      delete g.window
      const tab = openTab(mockAuthServer({}))
      expect(tab['authChannel']).toBeNull()
    })
  })

  describe('getJwks', () => {
    test('returns the key set', async () => {
      const fetchImpl = mockAuthServer({
        '/jwks': () => jsonResponse({ keys: [{ kid: 'k1', kty: 'oct' }] }),
      })

      const { data, error } = await makeClient(fetchImpl).getJwks()

      expect(error).toBeNull()
      expect(data?.keys).toHaveLength(1)
    })
  })

  describe('malformed responses', () => {
    test('treats a non-JSON error body as the message', async () => {
      const fetchImpl = vi.fn(
        async () =>
          ({
            ok: false,
            status: 502,
            text: async () => 'Bad Gateway',
          }) as unknown as Response
      )

      const { error } = await makeClient(fetchImpl as unknown as Mock).getSession()

      expect(error).toBeInstanceOf(AuthError)
      expect(error?.status).toBe(502)
    })

    test('an undecodable JWT still yields a session with empty claims', async () => {
      const fetchImpl = mockAuthServer({ '/token': () => jsonResponse({ token: 'not-a-jwt' }) })

      const { data, error } = await makeClient(fetchImpl).getSession()

      expect(error).toBeNull()
      expect(data.session?.access_token).toBe('not-a-jwt')
      expect(data.session?.user.id).toBe('')
    })
  })

  describe('ported surfaces the backend cannot serve', () => {
    // Each has a real BetterAuth analogue, but its plugin is not available to a
    // browser client on the backend. They are present and throw, so a caller gets an
    // error naming the plugin instead of "undefined is not a function".
    //
    // The `it.todo` entries below list the behaviours worth asserting once a plugin
    // is enabled server-side.
    const client = () => makeClient(mockAuthServer({})) as any

    test.each([
      ['signInWithIdToken', 'generic-oauth', { provider: 'github', token: 'id-token' }],
      ['signInWithSSO', 'sso', { domain: 'example.com' }],
      ['signInAnonymously', 'anonymous', undefined],
    ])('%s throws AuthPluginNotEnabledError for the %s plugin', async (method, plugin, arg) => {
      const call = client()[method](arg)
      await expect(call).rejects.toBeInstanceOf(AuthPluginNotEnabledError)
      await expect(call).rejects.toMatchObject({ plugin, status: 501 })
    })

    test('exchangeCodeForSession needs token mode, which a client outside a browser is not in', async () => {
      const { data, error } = await (client() as any).exchangeCodeForSession('auth-code')
      expect(data).toEqual({ session: null })
      expect(error).toMatchObject({ code: 'token_mode_required', status: 400 })
    })

    test('signInWithOtp returns a phone-number plugin error for a phone identifier', async () => {
      // Phone OTP is not enabled; the {data,error} contract surfaces it as an error, not a throw.
      const r = await (client() as any).signInWithOtp({ phone: '+15550100' })
      expect(r.error).toMatchObject({ plugin: 'phone-number' })
    })

    test.each([['admin', 'admin']])(
      'the %s group is present and every member throws',
      async (group, plugin) => {
        const api = client()[group]
        expect(api).toBeDefined()
        const members = Object.keys(api)
        expect(members.length).toBeGreaterThan(0)
        for (const member of members) {
          await expect(api[member]()).rejects.toMatchObject({
            name: 'AuthPluginNotEnabledError',
            plugin,
          })
        }
      }
    )

    // Implement alongside the plugin, not before: these describe behaviours to
    // assert, not signatures to preserve.
    // (The passkey entries + signInWithOAuth/identities.link are now implemented in the
    // "OAuth / social sign-in" suite below.)
    it.todo('signInWithOAuth: propagates scopes and queryParams')
    it.todo('exchangeCodeForSession: rejects a code whose verifier is missing or stale')
    it.todo('signInWithOtp: rejects when neither email nor phone is supplied')
    it.todo('verifyOtp: rejects an expired or already-consumed token')
    it.todo('admin.createUser / listUsers / deleteUser: round-trip a user')
    it.todo('admin.generateLink: issues a single-use link of the requested type')
  })

  describe('two-factor (TOTP)', () => {
    test('enable posts the password and returns totpURI + backupCodes', async () => {
      const fetchImpl = mockAuthServer({
        '/two-factor/enable': () =>
          jsonResponse({ totpURI: 'otpauth://totp/Example', backupCodes: ['aaa', 'bbb'] }),
      })
      const { data, error } = await makeClient(fetchImpl).twoFactor.enable({
        password: 'pw-12345678',
      })
      expect(error).toBeNull()
      expect(data?.totpURI).toBe('otpauth://totp/Example')
      expect(data?.backupCodes).toEqual(['aaa', 'bbb'])
      const body = JSON.parse((fetchImpl.mock.calls[0] as FetchCall)[1].body)
      expect(body.password).toBe('pw-12345678')
    })

    test('getTotpUri posts to /two-factor/get-totp-uri', async () => {
      const fetchImpl = mockAuthServer({
        '/two-factor/get-totp-uri': () => jsonResponse({ totpURI: 'otpauth://x' }),
      })
      const { data } = await makeClient(fetchImpl).twoFactor.getTotpUri({ password: 'pw-12345678' })
      expect(data?.totpURI).toBe('otpauth://x')
    })

    test('disable posts to /two-factor/disable', async () => {
      const fetchImpl = mockAuthServer({ '/two-factor/disable': () => jsonResponse({ status: true }) })
      const { data, error } = await makeClient(fetchImpl).twoFactor.disable({ password: 'pw-12345678' })
      expect(error).toBeNull()
      expect(data?.status).toBe(true)
    })

    test('generateBackupCodes returns the fresh codes', async () => {
      const fetchImpl = mockAuthServer({
        '/two-factor/generate-backup-codes': () =>
          jsonResponse({ status: true, backupCodes: ['x1', 'y2'] }),
      })
      const { data } = await makeClient(fetchImpl).twoFactor.generateBackupCodes({
        password: 'pw-12345678',
      })
      expect(data?.backupCodes).toEqual(['x1', 'y2'])
    })

    test('verifyTotp establishes the session and emits SIGNED_IN', async () => {
      const token = makeJwt({ sub: 'u1', exp: FUTURE_EXP })
      const fetchImpl = mockAuthServer({
        '/two-factor/verify-totp': () => jsonResponse({ token }),
        '/token': () => jsonResponse({ token }),
      })
      const client = makeClient(fetchImpl)
      const events: string[] = []
      client.onAuthStateChange((e) => {
        events.push(e)
      })
      const { data, error } = await client.twoFactor.verifyTotp({ code: '123456', trustDevice: true })
      expect(error).toBeNull()
      expect(data.session?.access_token).toBe(token)
      expect(events).toContain('SIGNED_IN')
      const body = JSON.parse((fetchImpl.mock.calls[0] as FetchCall)[1].body)
      expect(body).toMatchObject({ code: '123456', trustDevice: true })
    })

    test('verifyBackupCode establishes the session', async () => {
      const token = makeJwt({ sub: 'u1', exp: FUTURE_EXP })
      const fetchImpl = mockAuthServer({
        '/two-factor/verify-backup-code': () => jsonResponse({ token }),
        '/token': () => jsonResponse({ token }),
      })
      const { data, error } = await makeClient(fetchImpl).twoFactor.verifyBackupCode({
        code: 'backup-1',
      })
      expect(error).toBeNull()
      expect(data.session?.access_token).toBe(token)
    })

    test('sendOtp posts to /two-factor/send-otp, with trustDevice only when given', async () => {
      const fetchImpl = mockAuthServer({
        '/two-factor/send-otp': () => jsonResponse({ status: true }),
      })
      const client = makeClient(fetchImpl)
      const sent = await client.twoFactor.sendOtp()
      expect(sent).toEqual({ data: { status: true }, error: null })
      expect(JSON.parse((fetchImpl.mock.calls[0] as FetchCall)[1].body)).toEqual({})
      await client.twoFactor.sendOtp({ trustDevice: true })
      expect(JSON.parse((fetchImpl.mock.calls[1] as FetchCall)[1].body)).toEqual({ trustDevice: true })
    })

    test('a send-otp failure (no email delivery) comes back as an error, not a throw', async () => {
      const fetchImpl = mockAuthServer({
        '/two-factor/send-otp': () => jsonResponse({ message: 'otp isn\'t configured', code: 'OTP_NOT_CONFIGURED' }, 400),
      })
      const { data, error } = await makeClient(fetchImpl).twoFactor.sendOtp()
      expect(data).toBeNull()
      expect(error).toBeInstanceOf(AuthError)
      expect(error?.status).toBe(400)
    })

    test('verifyOtp establishes the session and emits SIGNED_IN', async () => {
      const token = makeJwt({ sub: 'u1', exp: FUTURE_EXP })
      const fetchImpl = mockAuthServer({
        '/two-factor/verify-otp': () => jsonResponse({ token }),
        '/token': () => jsonResponse({ token }),
      })
      const client = makeClient(fetchImpl)
      const events: string[] = []
      client.onAuthStateChange((e) => {
        events.push(e)
      })
      const { data, error } = await client.twoFactor.verifyOtp({ code: '654321', trustDevice: false })
      expect(error).toBeNull()
      expect(data.session?.access_token).toBe(token)
      expect(events).toContain('SIGNED_IN')
      const body = JSON.parse((fetchImpl.mock.calls[0] as FetchCall)[1].body)
      expect(body).toEqual({ code: '654321', trustDevice: false })
    })

    test('verifyOtp with no code is a client-side error, not a request', async () => {
      const fetchImpl = mockAuthServer({})
      const { data, error } = await makeClient(fetchImpl).twoFactor.verifyOtp({ code: '' })
      expect(data.session).toBeNull()
      expect(error).toBeInstanceOf(AuthError)
      expect(fetchImpl).not.toHaveBeenCalled()
    })

    test('a wrong code comes back as an error, not a throw', async () => {
      const fetchImpl = mockAuthServer({
        '/two-factor/verify-totp': () =>
          jsonResponse({ message: 'invalid code', code: 'invalid_two_factor' }, 401),
      })
      const { data, error } = await makeClient(fetchImpl).twoFactor.verifyTotp({ code: '000000' })
      expect(data.session).toBeNull()
      expect(error).toBeInstanceOf(AuthError)
      expect(error?.status).toBe(401)
    })

    test('a missing password/code is a client-side error, not a request', async () => {
      const fetchImpl = mockAuthServer({})
      const enable = await makeClient(fetchImpl).twoFactor.enable({ password: '' })
      expect(enable.error).toBeInstanceOf(AuthError)
      const verify = await makeClient(fetchImpl).twoFactor.verifyTotp({ code: '' })
      expect(verify.error).toBeInstanceOf(AuthError)
      expect(fetchImpl).not.toHaveBeenCalled()
    })
  })

  describe('passkey (WebAuthn, passwordless)', () => {
    beforeEach(() => {
      mockStartRegistration.mockReset()
      mockStartAuthentication.mockReset()
    })

    const REG_OPTIONS = { challenge: 'reg-challenge', rp: { id: 'example.com', name: 'The backend' } }
    const AUTH_OPTIONS = { challenge: 'auth-challenge', rpId: 'example.com' }
    const REG_CREDENTIAL = { id: 'cred-1', rawId: 'cred-1', type: 'public-key', response: {} }
    const AUTH_CREDENTIAL = { id: 'cred-1', rawId: 'cred-1', type: 'public-key', response: {} }
    const PASSKEY_ROW = { id: 'pk-1', name: 'My Key', credentialID: 'cred-1', userId: 'u1' }

    test('register: options -> ceremony -> verify returns the new passkey', async () => {
      mockStartRegistration.mockResolvedValue(REG_CREDENTIAL)
      const fetchImpl = mockAuthServer({
        '/passkey/generate-register-options': () => jsonResponse(REG_OPTIONS),
        '/passkey/verify-registration': () => jsonResponse(PASSKEY_ROW),
      })
      const { data, error } = await makeClient(fetchImpl).passkey.register({ name: 'My Key' })
      expect(error).toBeNull()
      expect(data).toMatchObject({ id: 'pk-1', credentialID: 'cred-1' })
      // The ceremony was handed the server's creation options.
      expect(mockStartRegistration).toHaveBeenCalledWith({ optionsJSON: REG_OPTIONS })
      // The register-options GET carried the name as a query param, verify POSTed the credential + name.
      const urls = (fetchImpl.mock.calls as FetchCall[]).map(([u]) => String(u))
      // `%20`, not `+`: the better-auth fetch layer percent-encodes query values
      // rather than using `URLSearchParams`' form-encoding of a space.
      expect(urls[0]).toContain('/passkey/generate-register-options?name=My%20Key')
      const verifyBody = JSON.parse((fetchImpl.mock.calls[1] as FetchCall)[1].body)
      expect(verifyBody).toMatchObject({ response: REG_CREDENTIAL, name: 'My Key' })
    })

    test('startRegistration / verifyRegistration are the two-step split', async () => {
      const fetchImpl = mockAuthServer({
        '/passkey/generate-register-options': () => jsonResponse(REG_OPTIONS),
        '/passkey/verify-registration': () => jsonResponse(PASSKEY_ROW),
      })
      const client = makeClient(fetchImpl)
      const start = await client.passkey.startRegistration()
      expect(start.error).toBeNull()
      expect(start.data).toEqual(REG_OPTIONS)
      const verify = await client.passkey.verifyRegistration(REG_CREDENTIAL as any)
      expect(verify.error).toBeNull()
      expect(verify.data).toMatchObject({ id: 'pk-1' })
      // The two-step path drives the ceremony itself, so the client never calls it.
      expect(mockStartRegistration).not.toHaveBeenCalled()
    })

    test('signIn: options -> assertion -> verify establishes the session and emits SIGNED_IN', async () => {
      const token = makeJwt({ sub: 'u1', exp: FUTURE_EXP })
      mockStartAuthentication.mockResolvedValue(AUTH_CREDENTIAL)
      const fetchImpl = mockAuthServer({
        '/passkey/generate-authenticate-options': () => jsonResponse(AUTH_OPTIONS),
        '/passkey/verify-authentication': () => jsonResponse({ token }),
        '/token': () => jsonResponse({ token }),
      })
      const client = makeClient(fetchImpl)
      const events: string[] = []
      client.onAuthStateChange((e) => {
        events.push(e)
      })
      const { data, error } = await client.passkey.signIn()
      expect(error).toBeNull()
      expect(data.session?.access_token).toBe(token)
      expect(events).toContain('SIGNED_IN')
      expect(mockStartAuthentication).toHaveBeenCalledWith({ optionsJSON: AUTH_OPTIONS })
      const verifyBody = JSON.parse(
        (fetchImpl.mock.calls.find(([u]) => String(u).endsWith('/passkey/verify-authentication')) as FetchCall)[1]
          .body
      )
      expect(verifyBody).toEqual({ response: AUTH_CREDENTIAL })
    })

    test('list returns the user passkeys from /passkey/list-user-passkeys', async () => {
      const fetchImpl = mockAuthServer({
        '/passkey/list-user-passkeys': () => jsonResponse([PASSKEY_ROW, { id: 'pk-2' }]),
      })
      const { data, error } = await makeClient(fetchImpl).passkey.list()
      expect(error).toBeNull()
      expect(data.passkeys).toHaveLength(2)
      expect(data.passkeys[0]).toMatchObject({ id: 'pk-1' })
    })

    test('delete posts the id to /passkey/delete-passkey', async () => {
      const fetchImpl = mockAuthServer({
        '/passkey/delete-passkey': () => jsonResponse({ status: true }),
      })
      const { data, error } = await makeClient(fetchImpl).passkey.delete('pk-1')
      expect(error).toBeNull()
      expect(data?.status).toBe(true)
      const body = JSON.parse((fetchImpl.mock.calls[0] as FetchCall)[1].body)
      expect(body).toEqual({ id: 'pk-1' })
    })

    test('a server error on options comes back as an error, not a throw', async () => {
      const fetchImpl = mockAuthServer({
        '/passkey/generate-register-options': () =>
          jsonResponse({ message: 'not found', code: 'not_found' }, 404),
      })
      const { data, error } = await makeClient(fetchImpl).passkey.register()
      expect(data).toBeNull()
      expect(error).toBeInstanceOf(AuthError)
      expect(error?.status).toBe(404)
      // The ceremony is never reached when the options call fails.
      expect(mockStartRegistration).not.toHaveBeenCalled()
    })

    test('a cancelled browser ceremony (WebAuthnError) maps to a 400 error', async () => {
      const { WebAuthnError } = await vi.importMock<{
        WebAuthnError: new (opts: { code: string; message?: string }) => Error
      }>('@simplewebauthn/browser')
      mockStartAuthentication.mockRejectedValue(
        new WebAuthnError({ code: 'ERROR_CEREMONY_ABORTED', message: 'user cancelled' })
      )
      const fetchImpl = mockAuthServer({
        '/passkey/generate-authenticate-options': () => jsonResponse(AUTH_OPTIONS),
      })
      const { data, error } = await makeClient(fetchImpl).passkey.signIn()
      expect(data.session).toBeNull()
      expect(error).toBeInstanceOf(AuthError)
      expect(error?.status).toBe(400)
      expect(error?.code).toBe('ERROR_CEREMONY_ABORTED')
    })

    test('update posts the id and name to /passkey/update-passkey and returns the passkey', async () => {
      const fetchImpl = mockAuthServer({
        '/passkey/update-passkey': () => jsonResponse({ passkey: { ...PASSKEY_ROW, name: 'Work laptop' } }),
      })
      // Surrounding whitespace is trimmed before sending, as the contract says.
      const { data, error } = await makeClient(fetchImpl).passkey.update('pk-1', '  Work laptop  ')
      expect(error).toBeNull()
      expect(data).toMatchObject({ id: 'pk-1', name: 'Work laptop' })
      const body = JSON.parse((fetchImpl.mock.calls[0] as FetchCall)[1].body)
      expect(body).toEqual({ id: 'pk-1', name: 'Work laptop' })
    })

    test('update of a passkey the user does not own comes back as an error, not a throw', async () => {
      const fetchImpl = mockAuthServer({
        '/passkey/update-passkey': () =>
          jsonResponse({ message: 'Passkey not found', code: 'PASSKEY_NOT_FOUND' }, 404),
      })
      const { data, error } = await makeClient(fetchImpl).passkey.update('pk-other', 'Mine now')
      expect(data).toBeNull()
      expect(error).toBeInstanceOf(AuthError)
      expect(error?.status).toBe(404)
    })

    test('update with a missing id or a blank name is a client-side error, not a request', async () => {
      const fetchImpl = mockAuthServer({})
      const client = makeClient(fetchImpl)
      expect((await client.passkey.update('', 'Laptop')).error).toBeInstanceOf(AuthError)
      expect((await client.passkey.update('pk-1', '   ')).error).toBeInstanceOf(AuthError)
      expect(fetchImpl).not.toHaveBeenCalled()
    })

    test('delete with a missing id is a client-side error, not a request', async () => {
      const fetchImpl = mockAuthServer({})
      const { error } = await makeClient(fetchImpl).passkey.delete('')
      expect(error).toBeInstanceOf(AuthError)
      expect(fetchImpl).not.toHaveBeenCalled()
    })
  })

  describe('identities (linked accounts: list / unlink)', () => {
    test('list returns the user accounts from /list-accounts', async () => {
      const fetchImpl = mockAuthServer({
        '/list-accounts': () =>
          jsonResponse([
            { id: 'acc1', providerId: 'credential', accountId: 'u1', scopes: [] },
          ]),
      })
      const { data, error } = await makeClient(fetchImpl).identities.list()
      expect(error).toBeNull()
      expect(data.accounts).toHaveLength(1)
      expect(data.accounts[0]).toMatchObject({ id: 'acc1', providerId: 'credential' })
    })

    test('unlink posts the accountId to /unlink-account', async () => {
      const fetchImpl = mockAuthServer({ '/unlink-account': () => jsonResponse({ status: true }) })
      const { data, error } = await makeClient(fetchImpl).identities.unlink({ accountId: 'acc1' })
      expect(error).toBeNull()
      expect(data.success).toBe(true)
      const body = JSON.parse((fetchImpl.mock.calls[0] as FetchCall)[1].body)
      expect(body).toEqual({ accountId: 'acc1' })
    })

    test('unlinking the only account comes back as an error, not a throw', async () => {
      const fetchImpl = mockAuthServer({
        '/unlink-account': () =>
          jsonResponse({ message: 'cannot unlink last account', code: 'failed_to_unlink_last_account' }, 400),
      })
      const { data, error } = await makeClient(fetchImpl).identities.unlink({ accountId: 'acc1' })
      expect(data.success).toBe(false)
      expect(error).toBeInstanceOf(AuthError)
      expect(error?.status).toBe(400)
    })

    test('a missing accountId is a client-side error, no request', async () => {
      const fetchImpl = mockAuthServer({})
      const { error } = await makeClient(fetchImpl).identities.unlink({ accountId: '' })
      expect(error).toBeInstanceOf(AuthError)
      expect(fetchImpl).not.toHaveBeenCalled()
    })

    test('link returns the provider authorization URL from /link-social', async () => {
      const fetchImpl = mockAuthServer({
        '/link-social': () => jsonResponse({ url: 'https://idp.example/authorize?x=1', redirect: true }),
      })
      const { data, error } = await makeClient(fetchImpl).identities.link({ provider: 'cognito' })
      expect(error).toBeNull()
      expect(data.url).toBe('https://idp.example/authorize?x=1')
    })

    test('link with no provider is a client-side error, no request', async () => {
      const fetchImpl = mockAuthServer({})
      const { data, error } = await makeClient(fetchImpl).identities.link({ provider: '' })
      expect(error).toBeInstanceOf(AuthError)
      expect(data.url).toBeNull()
      expect(fetchImpl).not.toHaveBeenCalled()
    })
  })

  describe('mail-dependent account flows', () => {
    test('resetPasswordForEmail POSTs to /request-password-reset with redirectTo', async () => {
      const fetchImpl = mockAuthServer({
        '/request-password-reset': () => jsonResponse({ status: true }),
      })
      const { data, error } = await makeClient(fetchImpl).resetPasswordForEmail('a@example.com', {
        redirectTo: 'https://app.example/reset',
      })
      expect(error).toBeNull()
      expect(data).toEqual({ status: true })
      const [url, init] = fetchImpl.mock.calls[0] as [unknown, any]
      expect(String(url)).toBe(`${AUTH_URL}/request-password-reset`)
      expect(init.method).toBe('POST')
      expect(JSON.parse(init.body)).toEqual({
        email: 'a@example.com',
        redirectTo: 'https://app.example/reset',
      })
    })

    test('resetPasswordForEmail requires an email', async () => {
      const fetchImpl = mockAuthServer({})
      const { error } = await makeClient(fetchImpl).resetPasswordForEmail('')
      expect(error).toBeInstanceOf(AuthError)
      expect(fetchImpl).not.toHaveBeenCalled()
    })

    test('resetPassword POSTs token + newPassword to /reset-password', async () => {
      const fetchImpl = mockAuthServer({ '/reset-password': () => jsonResponse({ status: true }) })
      const { error } = await makeClient(fetchImpl).resetPassword({
        token: 'reset-tok',
        newPassword: 'pw-12345678',
      })
      expect(error).toBeNull()
      expect(JSON.parse((fetchImpl.mock.calls[0] as [unknown, any])[1].body)).toEqual({
        token: 'reset-tok',
        newPassword: 'pw-12345678',
      })
    })

    test('resetPassword requires a token and a new password', async () => {
      const fetchImpl = mockAuthServer({})
      const { error } = await makeClient(fetchImpl).resetPassword({ token: '', newPassword: '' })
      expect(error).toBeInstanceOf(AuthError)
      expect(fetchImpl).not.toHaveBeenCalled()
    })

    test('resendVerificationEmail POSTs to /send-verification-email', async () => {
      const fetchImpl = mockAuthServer({
        '/send-verification-email': () => jsonResponse({ status: true }),
      })
      const { error } = await makeClient(fetchImpl).resendVerificationEmail('a@example.com', {
        callbackURL: 'https://app.example/verified',
      })
      expect(error).toBeNull()
      expect(JSON.parse((fetchImpl.mock.calls[0] as [unknown, any])[1].body)).toEqual({
        email: 'a@example.com',
        callbackURL: 'https://app.example/verified',
      })
    })

    test('resendVerificationEmail requires an email', async () => {
      const fetchImpl = mockAuthServer({})
      const { error } = await makeClient(fetchImpl).resendVerificationEmail('')
      expect(error).toBeInstanceOf(AuthError)
      expect(fetchImpl).not.toHaveBeenCalled()
    })

    test('changeEmail POSTs newEmail to /change-email', async () => {
      const fetchImpl = mockAuthServer({ '/change-email': () => jsonResponse({ status: true }) })
      const { error } = await makeClient(fetchImpl).changeEmail({
        newEmail: 'new@example.com',
        callbackURL: 'https://app.example/email-changed',
      })
      expect(error).toBeNull()
      expect(JSON.parse((fetchImpl.mock.calls[0] as [unknown, any])[1].body)).toEqual({
        newEmail: 'new@example.com',
        callbackURL: 'https://app.example/email-changed',
      })
    })

    test('changeEmail requires a new email', async () => {
      const fetchImpl = mockAuthServer({})
      const { error } = await makeClient(fetchImpl).changeEmail({ newEmail: '' })
      expect(error).toBeInstanceOf(AuthError)
      expect(fetchImpl).not.toHaveBeenCalled()
    })

    test('a server rejection surfaces as an error, not a throw', async () => {
      const fetchImpl = mockAuthServer({
        '/reset-password': () => jsonResponse({ message: 'Invalid token' }, 400),
      })
      const { data, error } = await makeClient(fetchImpl).resetPassword({
        token: 'bad',
        newPassword: 'pw-12345678',
      })
      expect(data).toBeNull()
      expect(error).toBeInstanceOf(AuthError)
      expect(error?.status).toBe(400)
    })
  })

  describe('first-person account management', () => {
    describe('changePassword', () => {
      test('posts current/new password to /change-password and returns the user', async () => {
        const token = makeJwt({ sub: 'user-1', email: 'a@example.com', name: 'A', exp: FUTURE_EXP })
        const fetchImpl = mockAuthServer({
          '/change-password': () =>
            jsonResponse({ token: 'ignored', user: { id: 'user-1', email: 'a@example.com', name: 'A' } }),
          '/token': () => jsonResponse({ token }),
        })

        const { data, error } = await makeClient(fetchImpl).changePassword({
          currentPassword: 'old-pw-12345678',
          newPassword: 'new-pw-12345678',
          revokeOtherSessions: true,
        })

        expect(error).toBeNull()
        expect(data.user?.id).toBe('user-1')
        const [url, init] = fetchImpl.mock.calls[0] as FetchCall
        expect(String(url)).toBe(`${AUTH_URL}/change-password`)
        expect(init.method).toBe('POST')
        expect(init.credentials).toBe('include')
        expect(JSON.parse(init.body)).toEqual({
          currentPassword: 'old-pw-12345678',
          newPassword: 'new-pw-12345678',
          revokeOtherSessions: true,
        })
      })

      test('omits revokeOtherSessions when not passed', async () => {
        const fetchImpl = mockAuthServer({
          '/change-password': () => jsonResponse({ token: 'x' }),
          '/token': () => jsonResponse({ token: makeJwt({ sub: 'u', exp: FUTURE_EXP }) }),
        })
        await makeClient(fetchImpl).changePassword({
          currentPassword: 'old-pw-12345678',
          newPassword: 'new-pw-12345678',
        })
        expect(JSON.parse((fetchImpl.mock.calls[0] as FetchCall)[1].body)).toEqual({
          currentPassword: 'old-pw-12345678',
          newPassword: 'new-pw-12345678',
        })
      })

      test('surfaces a wrong current password as an error, not a throw', async () => {
        const fetchImpl = mockAuthServer({
          '/change-password': () =>
            jsonResponse({ message: 'Unauthorized', code: 'UNAUTHORIZED' }, 401),
        })
        const { data, error } = await makeClient(fetchImpl).changePassword({
          currentPassword: 'wrong',
          newPassword: 'new-pw-12345678',
        })
        expect(data.user).toBeNull()
        expect(error).toBeInstanceOf(AuthError)
        expect(error?.status).toBe(401)
      })

      test('rejects missing passwords without calling the server', async () => {
        const fetchImpl = mockAuthServer({})
        const { error } = await makeClient(fetchImpl).changePassword({
          currentPassword: '',
          newPassword: '',
        })
        expect(error).toBeInstanceOf(AuthError)
        expect(fetchImpl).not.toHaveBeenCalled()
      })
    })

    describe('updateUser', () => {
      test('posts profile fields to /update-user and reads the user back', async () => {
        const fetchImpl = mockAuthServer({
          '/update-user': () => jsonResponse({ status: true }),
          '/get-session': () =>
            jsonResponse({ user: { id: 'user-1', email: 'a@example.com', name: 'Renamed' } }),
          '/token': () => jsonResponse({ token: makeJwt({ sub: 'user-1', exp: FUTURE_EXP }) }),
        })

        const { data, error } = await makeClient(fetchImpl).updateUser({ name: 'Renamed' })

        expect(error).toBeNull()
        expect(data.user?.name).toBe('Renamed')
        const [url, init] = fetchImpl.mock.calls[0] as FetchCall
        expect(String(url)).toBe(`${AUTH_URL}/update-user`)
        expect(init.method).toBe('POST')
        expect(JSON.parse(init.body)).toEqual({ name: 'Renamed' })
      })

      test('reflects an updated image in the returned user', async () => {
        const fetchImpl = mockAuthServer({
          '/update-user': () => jsonResponse({ status: true }),
          '/get-session': () =>
            jsonResponse({ user: { id: 'user-1', name: 'A', image: 'https://cdn/avatar.png' } }),
          '/token': () => jsonResponse({ token: makeJwt({ sub: 'user-1', exp: FUTURE_EXP }) }),
        })

        const { data, error } = await makeClient(fetchImpl).updateUser({
          image: 'https://cdn/avatar.png',
        })

        expect(error).toBeNull()
        expect(data.user?.image).toBe('https://cdn/avatar.png')
      })
    })

    describe('sessions', () => {
      test('listSessions returns the session array', async () => {
        const sessions = [
          { id: 's1', token: 't1', userId: 'u1', expiresAt: 'x', createdAt: 'x', updatedAt: 'x' },
          { id: 's2', token: 't2', userId: 'u1', expiresAt: 'x', createdAt: 'x', updatedAt: 'x' },
        ]
        const fetchImpl = mockAuthServer({ '/list-sessions': () => jsonResponse(sessions) })
        const { data, error } = await makeClient(fetchImpl).listSessions()
        expect(error).toBeNull()
        expect(data.sessions.map((s) => s.token)).toEqual(['t1', 't2'])
        expect((fetchImpl.mock.calls[0] as FetchCall)[1].method).toBe('GET')
      })

      test('revokeSession posts the token', async () => {
        const fetchImpl = mockAuthServer({ '/revoke-session': () => jsonResponse({ status: true }) })
        const { data, error } = await makeClient(fetchImpl).revokeSession({ token: 't1' })
        expect(error).toBeNull()
        expect(data.success).toBe(true)
        const [url, init] = fetchImpl.mock.calls[0] as FetchCall
        expect(String(url)).toBe(`${AUTH_URL}/revoke-session`)
        expect(JSON.parse(init.body)).toEqual({ token: 't1' })
      })

      test('revoking the current session clears the local session and emits SIGNED_OUT', async () => {
        let revoked = false
        const fetchImpl = mockAuthServer({
          '/revoke-session': () => {
            revoked = true
            return jsonResponse({ status: true })
          },
          // The cookie session is live and mints a JWT until it is revoked, then it is gone.
          '/get-session': () => (revoked ? jsonResponse(null) : SIGNED_IN['/get-session']()),
          '/token': () =>
            revoked
              ? jsonResponse({}, 401)
              : jsonResponse({ token: makeJwt({ sub: 'user-1', exp: FUTURE_EXP }) }),
        })
        const client = makeClient(fetchImpl)
        expect((await client.getSession()).data.session).not.toBeNull()
        const events: string[] = []
        client.onAuthStateChange((event) => {
          events.push(event)
        })

        const { data, error } = await client.revokeSession({ token: 't-current' })

        expect(error).toBeNull()
        expect(data.success).toBe(true)
        expect(events).toContain('SIGNED_OUT')
        expect((await client.getSession()).data.session).toBeNull()
      })

      test('revoking another session keeps the current one', async () => {
        const fetchImpl = mockAuthServer({
          '/revoke-session': () => jsonResponse({ status: true }),
          '/token': () => jsonResponse({ token: makeJwt({ sub: 'user-1', exp: FUTURE_EXP }) }),
        })
        const client = makeClient(fetchImpl)
        await client.getSession()
        const events: string[] = []
        client.onAuthStateChange((event) => {
          events.push(event)
        })

        const { error } = await client.revokeSession({ token: 't-other' })

        expect(error).toBeNull()
        expect(events).not.toContain('SIGNED_OUT')
        expect((await client.getSession()).data.session?.user.id).toBe('user-1')
      })

      /**
       * The third path through the post-revoke re-mint: the revoke landed but the
       * follow-up `/token` call failed on its own. The revoke must still report
       * success, the sign-out must NOT be announced (it was never confirmed, and the
       * revoked session may have been another device's), and the cached JWT must not
       * be kept: the next `getSession()` must re-derive rather than serve it.
       */
      test('a failed re-mint after revoke clears the cache without a false SIGNED_OUT', async () => {
        let revoked = false
        const fetchImpl = mockAuthServer({
          '/revoke-session': () => {
            revoked = true
            return jsonResponse({ status: true })
          },
          '/token': () =>
            revoked
              ? jsonResponse({ message: 'boom' }, 500)
              : jsonResponse({ token: makeJwt({ sub: 'user-1', exp: FUTURE_EXP }) }),
        })
        const client = makeClient(fetchImpl)
        await client.getSession()
        expect(client['currentSession']).not.toBeNull()
        const events: string[] = []
        client.onAuthStateChange((event) => {
          events.push(event)
        })

        const { data, error } = await client.revokeSession({ token: 't-current' })

        expect(error).toBeNull()
        expect(data.success).toBe(true)
        expect(events).not.toContain('SIGNED_OUT')
        expect(client['currentSession']).toBeNull()
      })

      test('revokeSession rejects a missing token without calling the server', async () => {
        const fetchImpl = mockAuthServer({})
        const { error } = await makeClient(fetchImpl).revokeSession({ token: '' })
        expect(error).toBeInstanceOf(AuthError)
        expect(fetchImpl).not.toHaveBeenCalled()
      })

      test('revokeOtherSessions posts to /revoke-other-sessions', async () => {
        const fetchImpl = mockAuthServer({
          '/revoke-other-sessions': () => jsonResponse({ status: true }),
        })
        const { data, error } = await makeClient(fetchImpl).revokeOtherSessions()
        expect(error).toBeNull()
        expect(data.success).toBe(true)
        expect(String((fetchImpl.mock.calls[0] as FetchCall)[0])).toBe(
          `${AUTH_URL}/revoke-other-sessions`
        )
      })

      test('revokeSessions clears the local session and emits SIGNED_OUT', async () => {
        const fetchImpl = mockAuthServer({
          '/revoke-sessions': () => jsonResponse({ status: true }),
        })
        const client = makeClient(fetchImpl)
        const events: string[] = []
        client.onAuthStateChange((event) => {
          events.push(event)
        })

        const { data, error } = await client.revokeSessions()

        expect(error).toBeNull()
        expect(data.success).toBe(true)
        expect(events).toContain('SIGNED_OUT')
      })

      test('revokeSessions clears the local session even when the server call fails', async () => {
        const fetchImpl = mockAuthServer({
          '/revoke-sessions': () => jsonResponse({ message: 'boom' }, 500),
          // getSession after a failed revoke must find no session.
          '/get-session': () => jsonResponse(null),
          '/token': () => jsonResponse({}, 401),
        })
        const client = makeClient(fetchImpl)
        const events: string[] = []
        client.onAuthStateChange((event) => {
          events.push(event)
        })

        const { data, error } = await client.revokeSessions()

        // Mirrors signOut: the request failed (error set, success false) but the
        // local session is dropped anyway and SIGNED_OUT still fires.
        expect(error).toBeInstanceOf(AuthError)
        expect(data.success).toBe(false)
        expect(events).toContain('SIGNED_OUT')
        expect((await client.getSession()).data.session).toBeNull()
      })
    })
  })

  /**
   * Upstream revives every ISO-8601-looking string into a `Date`, at every depth --
   * so an entity returned through `_request` would surface `Date`s where its public
   * type declares `string`. These use REAL ISO-8601 values on purpose: the older
   * tests around these endpoints use a placeholder like `'x'`, which the reviver
   * ignores, so they pass either way.
   */
  describe('timestamps stay strings on every entity, not just the user', () => {
    const CREATED = '2026-09-25T10:11:12.000Z'
    const UPDATED = '2026-09-25T10:11:13.000Z'
    const EXPIRES = '2026-09-26T10:11:12.000Z'

    test('listSessions returns ISO strings, not Dates', async () => {
      const fetchImpl = mockAuthServer({
        '/list-sessions': () =>
          jsonResponse([
            {
              id: 's1',
              token: 't1',
              userId: 'u1',
              expiresAt: EXPIRES,
              createdAt: CREATED,
              updatedAt: UPDATED,
            },
          ]),
      })

      const { data, error } = await makeClient(fetchImpl).listSessions()

      expect(error).toBeNull()
      const session = data.sessions[0]
      expect(typeof session.expiresAt).toBe('string')
      expect(typeof session.createdAt).toBe('string')
      expect(typeof session.updatedAt).toBe('string')
      expect(session.expiresAt).toBe(EXPIRES)
      expect(session.createdAt).toBe(CREATED)
      // The declared type promises a string, so string operations must work.
      expect(session.createdAt.slice(0, 10)).toBe('2026-09-25')
    })

    test('identities.list returns ISO strings, not Dates', async () => {
      const fetchImpl = mockAuthServer({
        '/list-accounts': () =>
          jsonResponse([
            {
              id: 'acc1',
              providerId: 'credential',
              accountId: 'u1',
              scopes: [],
              createdAt: CREATED,
              updatedAt: UPDATED,
            },
          ]),
      })

      const { data, error } = await makeClient(fetchImpl).identities.list()

      expect(error).toBeNull()
      expect(typeof data.accounts[0].createdAt).toBe('string')
      expect(data.accounts[0].createdAt).toBe(CREATED)
      expect(data.accounts[0].updatedAt).toBe(UPDATED)
    })

    test('passkey.list returns ISO strings, not Dates', async () => {
      const fetchImpl = mockAuthServer({
        '/passkey/list-user-passkeys': () =>
          jsonResponse([{ id: 'pk-1', createdAt: CREATED, updatedAt: UPDATED }]),
      })

      const { data, error } = await makeClient(fetchImpl).passkey.list()

      expect(error).toBeNull()
      expect(typeof data.passkeys[0].createdAt).toBe('string')
      expect(data.passkeys[0].createdAt).toBe(CREATED)
      expect(data.passkeys[0].updatedAt).toBe(UPDATED)
    })

    test('a nested timestamp is normalized too, and a non-date value is untouched', async () => {
      const fetchImpl = mockAuthServer({
        '/list-sessions': () =>
          jsonResponse([
            {
              id: 's1',
              token: 't1',
              userId: 'u1',
              expiresAt: EXPIRES,
              createdAt: CREATED,
              updatedAt: UPDATED,
              // Not part of UserSession; proves the walk reaches nested values and
              // leaves non-timestamps alone rather than coercing them.
              device: { lastSeenAt: CREATED, label: 'laptop', trusted: true, uses: 3 },
            },
          ]),
      })

      const { data, error } = await makeClient(fetchImpl).listSessions()

      expect(error).toBeNull()
      const device = (data.sessions[0] as unknown as { device: Record<string, unknown> }).device
      expect(typeof device.lastSeenAt).toBe('string')
      expect(device.lastSeenAt).toBe(CREATED)
      expect(device.label).toBe('laptop')
      expect(device.trusted).toBe(true)
      expect(device.uses).toBe(3)
    })
  })
})
