import { afterEach } from 'vitest'
import { beforeEach } from 'vitest'
import { describe } from 'vitest'
import { expect } from 'vitest'
import { test } from 'vitest'
import { vi } from 'vitest'

import { wrapFetchForNode } from '../../src/lib/node-fetch'

type Fetch = typeof fetch

const URL_A = 'https://backend-a.example.com'

/**
 * A fake fetch that records the headers each call receives and returns a response
 * whose `Set-Cookie` values come from `setCookiesPerCall` (the nth call yields the
 * nth entry, or none past the end). `getSetCookie` mirrors the Node 18+ response
 * API the wrapper reads.
 */
function fakeFetch(...setCookiesPerCall: string[][]): {
  fetch: Fetch
  calls: Headers[]
} {
  const calls: Headers[] = []
  const fetch = ((_input: unknown, init?: RequestInit) => {
    const setCookies = setCookiesPerCall[calls.length] ?? []
    calls.push(new Headers(init?.headers))
    return Promise.resolve({
      headers: { getSetCookie: () => setCookies },
    } as unknown as Response)
  }) as Fetch
  return { fetch, calls }
}

describe('wrapFetchForNode', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    // Default: install fakeFetch with no cookies so tests that don't care about
    // specific cookies still get a controlled underlying fetch.
    const { fetch } = fakeFetch()
    ;(global as unknown as { fetch: Fetch }).fetch = fetch
  })

  afterEach(() => {
    delete (global as unknown as { window?: unknown }).window
    global.fetch = originalFetch
  })

  describe('under Node (no browser window)', () => {
    test('injects the backend origin as Origin when none is set', async () => {
      const { fetch, calls } = fakeFetch()
      const wrapped = wrapFetchForNode(fetch, `${URL_A}/auth/sign-in/email`)!

      await wrapped('https://backend-a.example.com/auth/sign-in/email', { method: 'POST' })

      expect(calls[0].get('Origin')).toBe(URL_A)
    })

    test('does not override a caller-supplied Origin', async () => {
      const { fetch, calls } = fakeFetch()
      const wrapped = wrapFetchForNode(fetch, URL_A)!

      await wrapped('https://backend-a.example.com/auth/token', {
        headers: { Origin: 'https://app.example' },
      })

      expect(calls[0].get('Origin')).toBe('https://app.example')
    })

    test('captures Set-Cookie and resends it on the next request', async () => {
      const { fetch, calls } = fakeFetch(['amplifygen3.session_token=abc123; Path=/; HttpOnly'])
      const wrapped = wrapFetchForNode(fetch, URL_A)!

      // First request has no cookie to send; the response sets one.
      await wrapped(`${URL_A}/auth/sign-in/email`, { method: 'POST' })
      expect(calls[0].has('Cookie')).toBe(false)

      // Second request resends the stored cookie (the /auth/token exchange).
      await wrapped(`${URL_A}/auth/token`)
      expect(calls[1].get('Cookie')).toBe('amplifygen3.session_token=abc123')
    })

    test('does not override a caller-supplied Cookie', async () => {
      const { fetch, calls } = fakeFetch(['amplifygen3.session_token=abc123'])
      const wrapped = wrapFetchForNode(fetch, URL_A)!

      await wrapped(`${URL_A}/auth/sign-in/email`, { method: 'POST' })
      await wrapped(`${URL_A}/auth/token`, { headers: { Cookie: 'explicit=1' } })

      expect(calls[1].get('Cookie')).toBe('explicit=1')
    })

    test('clears a cookie the server expires (Max-Age=0 / empty value)', async () => {
      const { fetch, calls } = fakeFetch(
        ['amplifygen3.session_token=abc123'], // call 0 (sign-in) sets it
        ['amplifygen3.session_token=; Max-Age=0'] // call 1 (sign-out) clears it
      )
      const wrapped = wrapFetchForNode(fetch, URL_A)!

      await wrapped(`${URL_A}/auth/sign-in/email`, { method: 'POST' }) // stores the cookie
      await wrapped(`${URL_A}/auth/sign-out`, { method: 'POST' }) // resends, then clears
      expect(calls[1].get('Cookie')).toBe('amplifygen3.session_token=abc123')

      // The next request must carry no cookie — the jar dropped the expired one.
      await wrapped(`${URL_A}/rest/widgets`)
      expect(calls[2].has('Cookie')).toBe(false)
    })

    test('gives each wrapper its own jar so sessions never leak between clients', async () => {
      const a = fakeFetch(['amplifygen3.session_token=user-a'])
      const b = fakeFetch(['amplifygen3.session_token=user-b'])
      const wrappedA = wrapFetchForNode(a.fetch, URL_A)!
      const wrappedB = wrapFetchForNode(b.fetch, URL_A)!

      await wrappedA(`${URL_A}/auth/sign-in/email`, { method: 'POST' }) // A signs in
      await wrappedB(`${URL_A}/auth/token`) // B has signed in nothing

      // B's jar is empty — it must not carry A's session cookie.
      expect(b.calls[0].has('Cookie')).toBe(false)
    })

    test('uses the global fetch when no custom fetch is given', async () => {
      const globalFetch = vi
        .fn()
        .mockResolvedValue({ headers: { getSetCookie: () => [] } } as unknown as Response)
      ;(global as unknown as { fetch: Fetch }).fetch = globalFetch as unknown as Fetch

      const wrapped = wrapFetchForNode(undefined, URL_A)!
      await wrapped(`${URL_A}/auth/token`)

      expect(globalFetch).toHaveBeenCalledTimes(1)
      const passedInit = globalFetch.mock.calls[0][1] as RequestInit
      expect(new Headers(passedInit.headers).get('Origin')).toBe(URL_A)
    })

    test('leaves Origin unset when the base URL is unparseable', async () => {
      const { fetch, calls } = fakeFetch()
      const wrapped = wrapFetchForNode(fetch, 'not a url')!

      await wrapped('https://backend-a.example.com/auth/token')

      expect(calls[0].has('Origin')).toBe(false)
    })
  })

  describe('origin scoping (cross-origin credential-leak protection)', () => {
    const EVIL = 'https://evil.example'

    test('does not send the stored session cookie to a different origin', async () => {
      const { fetch, calls } = fakeFetch(['amplifygen3.session_token=abc123'])
      const wrapped = wrapFetchForNode(fetch, URL_A)!

      // Sign in to the backend: the jar captures the HTTP-only session cookie.
      await wrapped(`${URL_A}/auth/sign-in/email`, { method: 'POST' })
      // A later request to a DIFFERENT origin must not carry that cookie.
      await wrapped(`${EVIL}/steal`)

      expect(calls[1].has('Cookie')).toBe(false)
    })

    test('does not force the Origin on a request to a different origin', async () => {
      const { fetch, calls } = fakeFetch()
      const wrapped = wrapFetchForNode(fetch, URL_A)!

      await wrapped(`${EVIL}/steal`)

      expect(calls[0].has('Origin')).toBe(false)
    })

    test('ignores Set-Cookie from a cross-origin response so it cannot seed the jar', async () => {
      // Call 0 (cross-origin) tries to set a cookie; it must not be stored, so the
      // backend request on call 1 replays nothing.
      const { fetch, calls } = fakeFetch(['injected=evil'], [])
      const wrapped = wrapFetchForNode(fetch, URL_A)!

      await wrapped(`${EVIL}/set`)
      await wrapped(`${URL_A}/auth/token`)

      expect(calls[1].has('Cookie')).toBe(false)
    })

    test('scopes correctly when the input is a URL or Request object', async () => {
      const { fetch, calls } = fakeFetch(['amplifygen3.session_token=abc123'])
      const wrapped = wrapFetchForNode(fetch, URL_A)!

      await wrapped(`${URL_A}/auth/sign-in/email`, { method: 'POST' }) // store the cookie
      await wrapped(new URL(`${EVIL}/steal`)) // URL input, cross-origin
      await wrapped(new Request(`${EVIL}/steal2`)) // Request input, cross-origin

      expect(calls[1].has('Cookie')).toBe(false)
      expect(calls[2].has('Cookie')).toBe(false)
    })

    test('does not ingest Set-Cookie when a same-origin request redirected cross-origin', async () => {
      // Simulate fetch following a 302 to a foreign origin: the request URL is
      // the backend, but the FINAL response.url is cross-origin and carries a Set-Cookie.
      // The jar must not capture it (it would otherwise be replayed to the backend).
      const calls: Headers[] = []
      const fetch = ((_input: unknown, init?: RequestInit) => {
        calls.push(new Headers(init?.headers))
        return Promise.resolve({
          url: `${EVIL}/landed`,
          headers: { getSetCookie: () => ['injected=evil'] },
        } as unknown as Response)
      }) as Fetch
      const wrapped = wrapFetchForNode(fetch, URL_A)!

      await wrapped(`${URL_A}/auth/callback`) // same-origin request, redirected away
      await wrapped(`${URL_A}/auth/token`) // next backend request must carry no injected cookie

      expect(calls[1].has('Cookie')).toBe(false)
    })

    test('still attaches the cookie + Origin on a same-origin request with a path', async () => {
      const { fetch, calls } = fakeFetch(['amplifygen3.session_token=abc123'])
      const wrapped = wrapFetchForNode(fetch, URL_A)!

      await wrapped(`${URL_A}/auth/sign-in/email`, { method: 'POST' })
      await wrapped(`${URL_A}/rest/widgets`)

      expect(calls[1].get('Cookie')).toBe('amplifygen3.session_token=abc123')
      expect(calls[1].get('Origin')).toBe(URL_A)
    })
  })

  describe('in a browser', () => {
    test('returns the caller fetch unwrapped (browser manages Origin + cookies)', () => {
      ;(global as unknown as { window: unknown }).window = {}
      const custom = vi.fn() as unknown as Fetch

      expect(wrapFetchForNode(custom, URL_A)).toBe(custom)
    })
  })
})
