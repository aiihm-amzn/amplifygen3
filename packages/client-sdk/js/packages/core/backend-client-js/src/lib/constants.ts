// constants.ts
import { BackendAuthClientOptions } from './types'
import { version } from './version'

let JS_ENV: string
let JS_RUNTIME_VERSION: string | undefined
// @ts-expect-error Deno global is not typed in this build
if (typeof Deno !== 'undefined') {
  JS_ENV = 'deno'
  // @ts-expect-error Deno global is not typed in this build
  JS_RUNTIME_VERSION = Deno.version?.deno
} else if (typeof document !== 'undefined') {
  JS_ENV = 'web'
} else if (typeof navigator !== 'undefined' && navigator.product === 'ReactNative') {
  JS_ENV = 'react-native'
} else {
  JS_ENV = 'node'
  const _process = (globalThis as any)['process']
  JS_RUNTIME_VERSION = _process?.['version']?.replace(/^v/, '')
}

const _runtimeMeta = [`runtime=${JS_ENV}`]
if (JS_RUNTIME_VERSION) {
  _runtimeMeta.push(`runtime-version=${JS_RUNTIME_VERSION}`)
}

export const DEFAULT_HEADERS = {
  'X-Client-Info': `backend-client-js/${version}; ${_runtimeMeta.join('; ')}`,
}

/**
 * The backend's gateway path prefixes.
 *
 * These are deliberately explicit constants rather than inherited literals, because
 * the backend's REST contract is **unversioned at the gateway**: the gateway strips the
 * literal `/rest/` prefix and forwards the remainder to PostgREST verbatim. A
 * versioned prefix like `/rest/v1/widgets` would therefore reach PostgREST as
 * `/v1/widgets`, where `v1` is interpreted as a schema or relation name. There is
 * no `v1` and no `v2` namespace for `/rest` or `/auth`.
 */
export const REST_PATH = 'rest'
export const AUTH_PATH = 'auth'

/**
 * The environment variable `createClientFromEnv` reads the base URL from. Amplify
 * injects it into the runtime environment of an app with a backend.
 */
export const AMPLIFY_BACKEND_URL_ENV = 'AMPLIFY_BACKEND_URL'

/**
 * The environment variable `createClientFromEnv` reads the branch publishable key from. Amplify
 * injects it alongside the URL.
 */
export const AMPLIFY_BACKEND_PUBLISHABLE_KEY_ENV = 'AMPLIFY_BACKEND_PUBLISHABLE_KEY'
export const DEFAULT_GLOBAL_OPTIONS = {
  headers: DEFAULT_HEADERS,
}

export const DEFAULT_DB_OPTIONS = {
  // The backend exposes the `public` schema through PostgREST (the data plane sets
  // `PGRST_DB_SCHEMAS=public`) and that is where customer tables live -- matching
  // the upstream default, so a generic PostgREST client works unchanged. The
  // backend's internal schema (migrations ledger + auto-RLS machinery) is not
  // exposed. Override with `db.schema` for a different exposed schema.
  schema: 'public',
}

/**
 * This SDK's auth defaults.
 *
 * `autoRefreshToken`, `detectSessionInUrl`, and `flowType` are absent by design:
 * BetterAuth has no refresh grant to schedule and no redirect-based flow to detect
 * a session from. `persistSession` and `storage` are absent too: the cookie is the
 * durable credential and the JWT is re-minted from it on demand, so it is held in
 * memory only. Nothing needs a default here today; `storageKey` is filled in per
 * backend by `BackendClient`.
 */
export const DEFAULT_AUTH_OPTIONS: BackendAuthClientOptions = {}
