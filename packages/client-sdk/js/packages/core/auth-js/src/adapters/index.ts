/**
 * Idiom adapters over this SDK's one neutral auth core.
 *
 * **Every auth client this package exposes is an adapter** -- including the default
 * one. There is no privileged non-adapter path: `createAuthClient` builds its
 * surface by calling an adapter, defaulting to {@link BetterAuthAdapter}.
 *
 * ```ts
 * createAuthClient({ baseURL })                                   // BetterAuthAdapter (default)
 * createAuthClient({ baseURL, adapter: BetterAuthAdapter() })      // the same thing, explicitly
 * ```
 *
 * **Only one adapter is implemented, deliberately: better-auth.** The backend's auth
 * server IS better-auth, so that adapter is a thin naming layer over the upstream
 * client -- no protocol translation, nothing to keep in step by hand. An adapter for
 * a *different* auth protocol would have to map that protocol's request conventions
 * onto BetterAuth's, and those conventions are not defended by the type system or by
 * a green build; each one is a standing maintenance obligation discovered only by
 * review or by a bug in production. A `supabase-js`-compatible adapter was built and
 * then deliberately removed for exactly that reason.
 *
 * So: the adapter seam exists so a second idiom CAN be added without disturbing the
 * first, and the shape for doing it is fixed here ({@link AuthAdapter} +
 * {@link AdapterContext}). Adding one is a real cost, not a small one -- weigh it
 * against pointing callers at the better-auth surface, which is what the backend serves.
 *
 * An adapter that keeps session state of its own MUST mirror its transitions into
 * `context.core`, or the "two adapters cannot disagree about the session" property
 * that {@link AdapterContext} promises is false.
 */
export { BetterAuthAdapter } from './better-auth'
export type { AuthAdapter, AdapterContext } from './types'
