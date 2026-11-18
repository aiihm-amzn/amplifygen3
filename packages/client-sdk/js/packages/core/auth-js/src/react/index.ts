import { useSyncExternalStore } from 'react'

import { createAuthClient as createBaseAuthClient } from '../client/createAuthClient'
import type { AuthClientApi } from '../client/types'
import type { ClientOptions } from '../client/types'
import { INITIAL_SESSION_STATE } from '../core/session-store'
import { type SessionState } from '../core/session-store'
import { type Store } from '../core/session-store'

/**
 * The value {@link useSession} returns: the reactive {@link SessionState} plus a
 * `refetch` to force a re-read. Matches the shape better-auth's `useSession`
 * exposes (`{ data, isPending, isRefetching, error, refetch }`).
 */
export interface UseSessionResult extends SessionState {
  /**
   * Re-reads the session from the server. Never rejects: a failed read sets
   * `error` and keeps the prior `data`.
   */
  refetch: () => Promise<SessionState>
}

/**
 * The auth client returned by {@link createAuthClient} in the React entry point:
 * the full {@link AuthClientApi} plus a bound `useSession()` hook, so React users
 * get the familiar `const { data } = authClient.useSession()` shape.
 */
export interface ReactAuthClient extends AuthClientApi {
  useSession(): UseSessionResult
}

/**
 * Subscribes a React component to a session {@link Store} and returns the
 * live snapshot.
 *
 * Implemented with `useSyncExternalStore`, whose `getServerSnapshot` returns the
 * seeded {@link INITIAL_SESSION_STATE} — a stable, frozen reference — so the
 * server render and the first client render agree and hydration is safe. This is
 * the same mechanism better-auth's React `useSession` uses.
 *
 * Most callers use the bound hook on the client from {@link createAuthClient}
 * rather than calling this directly.
 *
 * @param store The reactive store (`authClient.$store`).
 * @param refetch The client's `refetch`, threaded through so the returned value
 * carries it (as better-auth's does).
 */
export function useSessionStore(
  store: Store<SessionState>,
  refetch: () => Promise<SessionState>
): UseSessionResult {
  const state = useSyncExternalStore(store.subscribe, store.get, () => INITIAL_SESSION_STATE)
  return { ...state, refetch }
}

/**
 * Creates an auth client with a bound React `useSession()` hook.
 *
 * Everything from the base {@link createAuthClient} (from `@aws-amplifygen3/auth-js/client`)
 * is present; this entry point additionally binds `useSession()` to the client's
 * store. React is an **optional peer dependency** — importing this subpath is what
 * pulls React in, so the core/client/server subpaths stay React-free.
 *
 * @example
 * ```tsx
 * import { isAuthRetryableFetchError } from '@aws-amplifygen3/auth-js'
 * import { createAuthClient } from '@aws-amplifygen3/auth-js/react'
 *
 * const authClient = createAuthClient({ baseURL: 'https://<backend>/auth' })
 *
 * function App() {
 *   const { data, isPending, likelySignedIn, error, refetch } = authClient.useSession()
 *   if (isPending) {
 *     // Before the first read settles, the stored session says which page to draw.
 *     if (likelySignedIn === false) return <SignIn />
 *     if (likelySignedIn === null) return <p>Loading…</p> // cookie mode: nothing to read
 *     return <Home user={null} /> // the read fills in the user, or switches to <SignIn />
 *   }
 *   if (!data && isAuthRetryableFetchError(error)) {
 *     return <button onClick={() => void refetch()}>Retry</button>
 *   }
 *   return data ? <Home user={data.user} /> : <SignIn />
 * }
 * ```
 *
 * `likelySignedIn` is read from local storage when the client is created, so a reload
 * draws the signed-in page at once instead of waiting on the session read; it is `null`
 * where the client cannot tell (cookie mode, whose session cookie is HTTP-only). The Retry
 * branch covers only a check that got no response. {@link SessionState} says what `error`
 * and `likelySignedIn` hold in each case.
 *
 * @param options See {@link ClientOptions}.
 */
export function createAuthClient(
  // No `adapter` here: this React surface IS an idiom adapter (better-auth plus
  // `useSession`), so accepting another would be contradictory. Omitting it also
  // keeps the base call's adapter type parameter unambiguous.
  options: Omit<ClientOptions, 'adapter'> = {}
): ReactAuthClient {
  // `<never>` asks for the DEFAULT better-auth surface explicitly. Without it the
  // adapter type parameter would infer `unknown` from the bare `ClientOptions`
  // annotation and the result would be typed `unknown`; this React wrapper always
  // builds the default idiom, so it says so.
  const client = createBaseAuthClient<never>(options)
  return {
    ...client,
    useSession: () => useSessionStore(client.$store, client.refetch),
  }
}

export default createAuthClient
