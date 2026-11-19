import type { ReactiveAuth } from '../core/reactive-auth'
import type { BetterAuthClient } from '../lib/better-auth-client'

/**
 * What an adapter is handed when the client is built.
 *
 * Every adapter layers an idiom over the SAME underlying pieces -- the upstream
 * better-auth client and this SDK's neutral reactive core -- so two adapters on one
 * backend cannot disagree about the session.
 */
export interface AdapterContext {
  /** The auth base URL, e.g. `https://<backend>/auth`. */
  url: string
  /** The upstream better-auth client every request is ultimately served by. */
  betterAuth: BetterAuthClient
  /** This SDK's framework-free reactive engine, shared with the React surface. */
  core: ReactiveAuth
  /** Headers configured for this client, already merged over the SDK defaults. */
  headers: Record<string, string>
  /** The resolved `fetch`, when the caller supplied one. */
  fetch?: typeof fetch
}

/**
 * An adapter factory: `createAuthClient({ baseURL, adapter: BetterAuthAdapter() })`.
 *
 * Deliberately a factory call rather than a bare value, matching
 * [`@neondatabase/auth`](https://www.npmjs.com/package/@neondatabase/auth), so an
 * adapter can take its own options without changing this signature.
 *
 * @typeParam TApi The public surface this adapter exposes. The client's return type
 * is the adapter's API, so it varies by adapter.
 */
export type AuthAdapter<TApi = unknown> = (context: AdapterContext) => TApi
