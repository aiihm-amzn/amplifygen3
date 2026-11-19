import type { AuthError } from '../lib/errors'
import type { Session } from '../lib/types'
import type { User } from '../lib/types'

/**
 * The reactive session snapshot observed by framework adapters.
 *
 * Its shape deliberately mirrors better-auth's session atom
 * (`{ data, isPending, isRefetching, error }`) so that a component written
 * against better-auth's `useSession()` reads the same fields here, and so a
 * future swap of this hand-rolled store for `nanostores` is mechanical rather
 * than a shape change.
 *
 * - `data` is `null` when signed out or before a session read has succeeded, or
 *   `{ session, user }` when signed in. A `null` after a refetch that set `error`
 *   means the session is unknown, not signed out.
 *   `session` is the same {@link Session} `BackendAuthClient` returns (a JWT
 *   minted from the cookie via `GET /auth/token`); `user` is its `.user`.
 * - `isPending` is `true` before the first session fetch settles. On the server
 *   it stays `true` (see {@link isServer}) so the server render and the first
 *   client render agree and hydration is safe.
 * - `isRefetching` is `true` while a refetch is in flight but a prior value is
 *   still shown.
 * - `error` holds the last {@link AuthError}, or `null`. While the cached JWT is
 *   still valid, a refetch reuses it and reports no error, even offline. A refetch
 *   that needs a new JWT and fails keeps the prior `data` and sets `error`:
 *   - an error response: an `AuthError` with its HTTP status. A 401 or 403 is not
 *     an error: the refetch reports signed out.
 *   - no response (offline, DNS, CORS, a timeout or abort): an
 *     `AuthRetryableFetchError` with status 0.
 *   - any other thrown failure: an `AuthUnknownError`.
 * - `likelySignedIn` is whether this browser holds a session, known before any read
 *   (`BackendAuthClient.hasStoredSession`), so a page can render signed in at once and let
 *   the read confirm it. Before the first read settles: `true` when the session store holds a
 *   session (it may yet prove expired or revoked), `false` when it holds none (the read will
 *   report signed out), `null` when the client cannot tell (cookie mode, a `amplifygen3_code`
 *   sign-in still being exchanged, and on the server). Once a read settles it follows `data`:
 *   `true` signed in, `false` signed out; a failed read leaves it as it was. A rendering hint,
 *   never an authorization decision.
 */
export interface SessionState {
  data: { session: Session; user: User } | null
  isPending: boolean
  isRefetching: boolean
  error: AuthError | null
  likelySignedIn: boolean | null
}

/**
 * The minimal reactive container the framework adapters bind to.
 *
 * Intentionally the read/write/subscribe subset of a `nanostores` atom, so the
 * React adapter's `useSyncExternalStore` and any future vue/svelte/solid adapter
 * bind to this interface, not to a concrete implementation.
 */
export interface Store<T> {
  /** Returns the current value. */
  get(): T
  /** Replaces the value and synchronously notifies subscribers. */
  set(next: T): void
  /**
   * Registers a listener, invoked on every {@link Store.set}. Returns an
   * unsubscribe function. The listener is **not** called on subscribe — callers
   * read the current value with {@link Store.get} (this matches
   * `useSyncExternalStore`, which reads the snapshot itself).
   */
  subscribe(listener: (value: T) => void): () => void
}

/**
 * `true` when running outside a browser (Next.js RSC / middleware, Remix
 * loaders, Node). The reactive core uses this as its single SSR guard: no
 * automatic session fetch is scheduled on the server, and the store's server
 * snapshot is the seeded pending state.
 */
export const isServer = (): boolean => typeof window === 'undefined'

/**
 * The value both server and first-client render observe: signed-out shape with
 * `isPending: true`. Returning an identical, stable reference for the server
 * snapshot is what keeps `useSyncExternalStore` hydration-safe.
 */
export const INITIAL_SESSION_STATE: SessionState = Object.freeze({
  data: null,
  isPending: true,
  isRefetching: false,
  error: null,
  likelySignedIn: null,
})

/**
 * Creates a tiny self-contained reactive store.
 *
 * No external dependency (deliberately not `nanostores`): a runtime dep would
 * pull this package under the workspace's 7-day `minimumReleaseAge` gate and add
 * peer-dependency churn for a container this small. The {@link Store} interface
 * is the same read/write/subscribe subset a nanostores atom exposes, so swapping
 * the implementation later touches only this file.
 *
 * Listeners that throw are isolated: one bad subscriber does not stop the others
 * from being notified.
 *
 * @param initial The starting value.
 */
export function createStore<T>(initial: T): Store<T> {
  let value = initial
  const listeners = new Set<(value: T) => void>()

  return {
    get: () => value,
    set: (next: T) => {
      value = next
      for (const listener of listeners) {
        try {
          listener(value)
        } catch (e) {
          console.warn('@aws-amplifygen3/auth-js: session store listener threw', e)
        }
      }
    },
    subscribe: (listener: (value: T) => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}
