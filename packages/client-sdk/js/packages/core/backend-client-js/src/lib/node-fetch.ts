import { resolveFetch } from './fetch'
import { isBrowser } from './helpers'

type Fetch = typeof fetch

/** The base URL's origin (`https://host[:port]`), or null when unparseable. */
function originOf(backendUrl: string): string | null {
  try {
    return new URL(backendUrl).origin
  } catch {
    return null
  }
}

/** The absolute URL a fetch input targets, or null when it cannot be resolved. */
function requestUrlOf(input: RequestInfo | URL): string | null {
  if (typeof input === 'string') return input
  if (input instanceof URL) return input.href
  // A Request carries its URL as an absolute string.
  const url = (input as Request)?.url
  return typeof url === 'string' ? url : null
}

/** True when the request is bound for the backend origin. */
function targetsOrigin(input: RequestInfo | URL, origin: string | null): boolean {
  if (!origin) return false
  const url = requestUrlOf(input)
  if (!url) return false
  try {
    return new URL(url).origin === origin
  } catch {
    return false
  }
}

/**
 * Adds the two things a browser supplies implicitly on backend requests but Node's
 * `fetch` does not, so an idiomatic `createClient(url, key)` works in Node with no
 * caller-side glue:
 *
 * 1. **Origin header.** BetterAuth rejects every `/auth/*` request that arrives
 *    without an `Origin` (its CSRF protection returns `MISSING_OR_NULL_ORIGIN`). A
 *    browser always sends one; Node does not. Default it to the backend's own
 *    origin, which the auth server trusts.
 * 2. **Cookie jar.** BetterAuth's sign-in sets an HTTP-only session cookie that the
 *    SDK exchanges for a JWT at `GET /auth/token`. Node keeps no cookie store, so
 *    the cookie is never resent and sign-in fails with `AuthSessionMissingError`.
 *    An in-memory jar captures `Set-Cookie` on each response and resends the stored
 *    cookies on later requests.
 *
 * The jar lives on the returned closure, so it is scoped per wrapper: a fresh
 * client gets a fresh jar and sessions never leak between clients. Neither header
 * is forced when the caller already set it. Both are also scoped to the backend
 * ORIGIN: the cookie and the forced Origin are attached (and `Set-Cookie` is
 * ingested) only when the request targets the backend's own origin, so the
 * HTTP-only session cookie can never ride a request to a different origin. In a
 * browser both behaviors are the runtime's own responsibility (and `Origin` is a
 * forbidden header there), so the caller's fetch is returned unwrapped.
 *
 * @param customFetch The caller's `global.fetch`, or `undefined` to use the runtime's `fetch`.
 * @param backendUrl The base URL, whose origin becomes the default `Origin`.
 */
export function wrapFetchForNode(
  customFetch: Fetch | undefined,
  backendUrl: string
): Fetch | undefined {
  if (isBrowser()) {
    return customFetch
  }

  const baseFetch = resolveFetch(customFetch)
  const origin = originOf(backendUrl)
  const jar = new Map<string, string>()

  return async (input, init) => {
    const headers = new Headers(init?.headers)
    // Scope the session cookie and the forced Origin to requests bound for the
    // backend origin. One wrapper is shared across the auth and data fetches, so
    // gating here keeps the HTTP-only session cookie from ever riding a request to a
    // different origin -- a cross-origin redirect target, a caller-supplied
    // global.fetch, or a future multi-origin topology -- which would leak the
    // durable credential. All legitimate calls are same-origin (every
    // sub-client builds absolute URLs off the one baseUrl), so this is behaviour-
    // neutral for them.
    const sameOrigin = targetsOrigin(input, origin)
    if (sameOrigin && !headers.has('Origin')) {
      headers.set('Origin', origin as string)
    }
    if (sameOrigin && jar.size > 0 && !headers.has('Cookie')) {
      headers.set('Cookie', [...jar].map(([name, value]) => `${name}=${value}`).join('; '))
    }

    const response = await baseFetch(input, { ...init, headers })

    // Ingest Set-Cookie only when the FINAL response is from the backend origin.
    // fetch follows redirects internally (default redirect: 'follow'), so a
    // same-origin request that 302'd to a foreign origin returns THAT origin's
    // response -- `response.url` is the final URL after redirects. Gating on it
    // (not on the initial input) keeps a cross-origin redirect target from seeding
    // the jar that is later replayed to the backend. Fall back to the initial-origin
    // check when `response.url` is absent (a minimal fetch stub in a caller's tests).
    const finalUrl = (response as { url?: string } | undefined)?.url
    const responseFromBackend = finalUrl ? targetsOrigin(finalUrl, origin) : sameOrigin
    if (!responseFromBackend) {
      return response
    }
    // getSetCookie() returns each Set-Cookie value unfolded; stable on Node 18+
    // (this SDK requires Node >=22). Guard the whole access: a real Response always
    // has `headers`, but the base fetch may be a minimal stub in a caller's tests.
    const setCookies =
      (response?.headers as { getSetCookie?: () => string[] } | undefined)?.getSetCookie?.() ?? []
    for (const raw of setCookies) {
      const pair = raw.split(';', 1)[0]
      const eq = pair.indexOf('=')
      if (eq <= 0) continue
      const name = pair.slice(0, eq).trim()
      const value = pair.slice(eq + 1).trim()
      // An empty value (Max-Age=0 / an expired Expires) is the server clearing the
      // cookie, so drop it rather than storing an empty entry.
      if (value) jar.set(name, value)
      else jar.delete(name)
    }
    return response
  }
}
