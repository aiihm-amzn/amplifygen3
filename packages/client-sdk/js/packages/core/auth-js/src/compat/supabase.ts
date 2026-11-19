import type { ClientOptions } from '../client/types'
import { ReactiveAuth } from '../core/reactive-auth'
import { gated } from '../lib/plugin-gate'
import { gatedGroup } from '../lib/plugin-gate'
import type { AuthChangeEvent } from '../lib/types'
import type { PasswordSignInData } from '../lib/types'
import type { Session } from '../lib/types'
import type { Subscription } from '../lib/types'
import type { User } from '../lib/types'

/**
 * The shape of the future full Supabase-compat auth surface (`supabase.auth.*`).
 *
 * @remarks
 * **Experimental / skeleton.** This interface *fixes the shape* of the
 * eventual `supabase-js`-drop-in wrapper so the wider design (one neutral core,
 * many idiom adapters) is settled now — but only the methods the backend already
 * serves are implemented. Everything else throws
 * {@link AuthPluginNotEnabledError}, consistent with {@link BackendAuthClient}.
 *
 * When the full wrapper is built it will be another thin adapter over the same
 * {@link ReactiveAuth} core the better-auth client and React hook use — not a
 * parallel reimplementation.
 *
 * @experimental This is the public type of the `@aws-amplifygen3/auth-js/compat`
 * subpath. It is intentionally NOT marked as an internal declaration, because
 * `stripInternal` would then erase it from the emitted declarations and leave
 * consumers of the subpath a typeless module.
 */
export interface SupabaseCompatAuth {
  /** Served: maps to `BackendAuthClient.signInWithPassword`. */
  signInWithPassword(credentials: {
    email: string
    password: string
  }): Promise<{ data: PasswordSignInData; error: unknown }>
  /**
   * Served: maps to `BackendAuthClient.signUp`; `options.emailRedirectTo` is its `callbackURL`,
   * where the emailed verification link sends the user.
   */
  signUp(credentials: {
    email: string
    password: string
    options?: { data?: { name?: string }; emailRedirectTo?: string }
  }): Promise<{ data: { user: User | null; session: Session | null }; error: unknown }>
  /** Served: maps to `BackendAuthClient.signOut`. */
  signOut(): Promise<{ error: unknown }>
  /** Served: maps to `BackendAuthClient.getSession`. */
  getSession(): Promise<{ data: { session: Session | null }; error: unknown }>
  /** Served: maps to `BackendAuthClient.getUser`. */
  getUser(): Promise<{ data: { user: User | null }; error: unknown }>
  /** Served: maps to `BackendAuthClient.refreshSession` (re-exchanges the cookie). */
  refreshSession(): Promise<{ data: { session: Session | null }; error: unknown }>
  /** Served: subscribes to auth-state changes via the underlying client. */
  onAuthStateChange(callback: (event: AuthChangeEvent, session: Session | null) => void): {
    data: { subscription: Subscription }
  }

  /** Served: sends a sign-in OTP — maps to `BackendAuthClient.signInWithOtp`. */
  signInWithOtp(credentials: {
    email: string
  }): Promise<{ data: Record<string, unknown> | null; error: unknown }>
  /**
   * Served: verifies an email OTP and signs in — maps to `BackendAuthClient.verifyOtp`. For a user
   * with two-factor on, a backend that asks for the second step after the code answers with it, as
   * `signInWithPassword` reports one: `session: null`, `twoFactorRedirect: true` and the
   * `twoFactorMethods`, with `error: null`. Check `data.twoFactorRedirect`, not only `error`.
   */
  verifyOtp(params: {
    email: string
    token: string
    type?: string
  }): Promise<{ data: PasswordSignInData; error: unknown }>
  /**
   * Served: maps to `BackendAuthClient.getRedirectResult`, read without a request. For a page that
   * loaded from an emailed link that stopped at the second factor, the step (`twoFactorRedirect`,
   * the `twoFactorMethods`) or, where it cannot be finished here, an error saying to sign in another
   * way; else `{ data: null, error: null }`.
   */
  getRedirectResult(): { data: PasswordSignInData | null; error: unknown }

  /**
   * Served (`generic-oauth`): maps to `BackendAuthClient.signInWithOAuth`
   * (`POST /auth/sign-in/social`). Returns the provider authorization `url` to redirect to
   * (no session inline); the auth server owns the callback + cookie. Served when the backend
   * configures a `plugins.genericOAuth` provider — otherwise the error is in `error`, not thrown.
   */
  signInWithOAuth(params: {
    provider: string
    options?: { redirectTo?: string }
  }): Promise<{ data: { provider: string; url: string | null }; error: unknown }>

  // --- Deferred: no backend analogue today; each throws AuthPluginNotEnabledError ---

  /** Deferred (`generic-oauth` ID-token sign-in). */
  signInWithIdToken(params?: unknown): Promise<never>
  /** Deferred (`sso`). */
  signInWithSSO(params?: unknown): Promise<never>
  /** Deferred (`anonymous`; note the gateway `anon` role needs no auth call). */
  signInAnonymously(params?: unknown): Promise<never>
  /**
   * Served: maps to `BackendAuthClient.resetPasswordForEmail`
   * (`POST /auth/request-password-reset`). The server's `sendResetPassword` hook
   * delivers the reset mail when the email bridge is configured.
   */
  resetPasswordForEmail(
    email: string,
    options?: { redirectTo?: string }
  ): Promise<{ data: Record<string, unknown> | null; error: unknown }>
  /** Served: maps to `BackendAuthClient.updateUser` (profile `name` / `image`). */
  updateUser(attributes: {
    name?: string
    image?: string
  }): Promise<{ data: { user: User | null }; error: unknown }>
  /** Deferred (`two-factor`). */
  mfa: Record<string, (params?: unknown) => Promise<never>>
  /** Deferred (`admin`); admin is server-only (SigV4 `service_role`) — see `createServerAdmin` in `@aws-amplifygen3/auth-js/server`. */
  admin: Record<string, (params?: unknown) => Promise<never>>
}

/**
 * Builds the Supabase-compat skeleton over the neutral reactive core.
 *
 * @remarks
 * **Experimental.** Only the served methods work; the rest throw
 * {@link AuthPluginNotEnabledError}. A caller migrating from `supabase-js` today
 * should use {@link BackendAuthClient} directly — this exists to fix the wrapper's
 * shape, not to be a finished drop-in. See the `SupabaseCompatAuth` remarks.
 *
 * @experimental This is the public entry point of the
 * `@aws-amplifygen3/auth-js/compat` subpath. It is intentionally NOT marked as
 * an internal declaration, so `stripInternal` does not erase it from the emitted
 * declarations.
 */
export function createSupabaseCompatAuth(options: ClientOptions): SupabaseCompatAuth {
  const baseURL = options.baseURL ?? options.url
  if (!baseURL) {
    throw new Error('createSupabaseCompatAuth requires a baseURL (or url).')
  }
  const core = new ReactiveAuth({
    url: baseURL,
    fetch: options.fetch,
    headers: options.headers,
    storageKey: options.storageKey,
    locale: options.locale,
    // Cross-tab sync is forced off: SupabaseCompatAuth has no disposer, so a channel opened
    // here could never be closed. A caller that wants it uses createAuthClient.
    crossTabSync: false,
    // The compat surface delegates imperatively and never reads the reactive
    // store, so it must not pay for the mount-time fetch (which would otherwise
    // fire an unused /token request in the browser). fetchOnInit is forced off
    // here rather than passed through.
    fetchOnInit: false,
  })

  return {
    signInWithPassword: (credentials) => core.signInEmail(credentials),
    signUp: (credentials) =>
      core.signUpEmail({
        email: credentials.email,
        password: credentials.password,
        name: credentials.options?.data?.name,
        callbackURL: credentials.options?.emailRedirectTo,
      }),
    signOut: () => core.signOut(),
    getSession: () => core.getSession(),
    getUser: () => core.client.getUser(),
    refreshSession: () => core.client.refreshSession(),
    onAuthStateChange: (callback) => core.client.onAuthStateChange(callback),

    // Served: map supabase-js's `{ provider, options: { redirectTo } }` onto the backend's
    // `{ provider, callbackURL }`. Returns `{ data: { provider, url }, error }`.
    signInWithOAuth: (params) =>
      core.client.signInWithOAuth({ provider: params.provider, callbackURL: params.options?.redirectTo }),
    signInWithOtp: (credentials) => core.client.signInWithOtp({ email: credentials.email }),
    verifyOtp: (params) => core.client.verifyOtp({ email: params.email, token: params.token }),
    getRedirectResult: () => core.client.getRedirectResult(),
    signInWithIdToken: gated('signInWithIdToken', 'generic-oauth'),
    signInWithSSO: gated('signInWithSSO', 'sso'),
    signInAnonymously: gated('signInAnonymously', 'anonymous'),
    resetPasswordForEmail: (email, options) => core.client.resetPasswordForEmail(email, options),
    updateUser: (attributes) => core.client.updateUser(attributes),
    mfa: gatedGroup('mfa', 'two-factor', [
      'enroll',
      'challenge',
      'verify',
      'challengeAndVerify',
      'unenroll',
      'listFactors',
      'getAuthenticatorAssuranceLevel',
    ]),
    admin: gatedGroup('admin', 'admin', [
      'createUser',
      'listUsers',
      'getUserById',
      'updateUserById',
      'deleteUser',
      'inviteUserByEmail',
      'generateLink',
    ]),
  }
}
