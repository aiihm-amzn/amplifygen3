import { version } from './version'

export const DEFAULT_HEADERS = { 'X-Client-Info': `auth-js/${version}` }

export const BASE64URL_REGEX = /^([a-z0-9_-]{4})*($|[a-z0-9_-]{3}$|[a-z0-9_-]{2}$)$/i

/**
 * The backend's BetterAuth session cookie over plain HTTP (the local stack). The cookie is the
 * durable credential; it is exchanged for a short-lived JWT via `GET /auth/token`. See
 * {@link BackendAuthClient}.
 */
export const SESSION_COOKIE_NAME = 'amplifygen3.session_token'

/**
 * The same cookie over HTTPS on a backend that shares it across subdomains
 * (`crossSubDomainCookies`): BetterAuth prefixes the cookie with `__Secure-` when it sets the
 * `Secure` attribute, and a cookie with a `Domain` cannot be host-locked.
 */
export const SECURE_SESSION_COOKIE_NAME = '__Secure-amplifygen3.session_token'

/**
 * The session cookie host-locked (`__Host-`), the name a deployed backend sets. A browser keeps a
 * `__Host-` cookie only from the host that set it, so another site under the backend's parent
 * domain cannot set or shadow one.
 */
export const HOST_SESSION_COOKIE_NAME = '__Host-amplifygen3.session_token'

/**
 * Every session-cookie name, in the order a reader prefers them when more than one is present:
 * host-locked, then HTTPS, then plain.
 */
export const SESSION_COOKIE_NAMES = [HOST_SESSION_COOKIE_NAME, SECURE_SESSION_COOKIE_NAME, SESSION_COOKIE_NAME] as const
