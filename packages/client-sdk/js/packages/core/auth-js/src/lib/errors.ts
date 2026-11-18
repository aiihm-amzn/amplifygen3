import { ErrorCode } from './error-codes'
import { WeakPasswordReasons } from './types'

/**
 * Base error thrown by the auth helpers.
 *
 * @example
 * ```ts
 * import { AuthError } from '@aws-amplifygen3/auth-js'
 *
 * throw new AuthError('Unexpected auth error', 500, 'unexpected')
 * ```
 */
export class AuthError extends Error {
  /**
   * Error code associated with the error. Most errors coming from
   * HTTP responses will have a code, though some errors that occur
   * before a response is received will not have one present. Such an
   * error's {@link AuthError.status} is `undefined`, except an
   * {@link AuthRetryableFetchError}, whose status is 0.
   */
  code: ErrorCode | (string & {}) | undefined

  /** HTTP status code that caused the error. */
  status: number | undefined

  /**
   * On a 429, the seconds the backend asks the caller to wait before retrying, when it said
   * (BetterAuth's `X-Retry-After`). Show it to the user ("try again in N seconds") rather than
   * retrying silently.
   */
  retryAfter: number | undefined

  /**
   * The backend's `x-request-id` for the request that failed, when the response carried one.
   * Give it to the backend's access logs to find the request. Undefined for an error raised
   * before a response arrived.
   */
  requestId: string | undefined

  protected __isAuthError = true

  constructor(
    message: string,
    status?: number,
    code?: string,
    retryAfter?: number,
    requestId?: string
  ) {
    super(message)
    this.name = 'AuthError'
    this.status = status
    this.code = code
    this.retryAfter = retryAfter
    this.requestId = requestId
  }

  toJSON(): {
    name: string
    message: string
    status: number | undefined
    code: ErrorCode | (string & {}) | undefined
    retryAfter?: number
    requestId?: string
  } {
    return {
      name: this.name,
      message: this.message,
      status: this.status,
      code: this.code,
      ...(this.retryAfter !== undefined && { retryAfter: this.retryAfter }),
      ...(this.requestId !== undefined && { requestId: this.requestId }),
    }
  }
}

export function isAuthError(error: unknown): error is AuthError {
  return typeof error === 'object' && error !== null && '__isAuthError' in error
}

/**
 * Error returned directly from the auth server's REST API.
 *
 * @example
 * ```ts
 * import { AuthApiError } from '@aws-amplifygen3/auth-js'
 *
 * throw new AuthApiError('Invalid credentials', 400, 'invalid_credentials')
 * ```
 */
export class AuthApiError extends AuthError {
  status: number

  constructor(message: string, status: number, code: string | undefined) {
    super(message, status, code)
    this.name = 'AuthApiError'
    this.status = status
    this.code = code
  }
}

export function isAuthApiError(error: unknown): error is AuthApiError {
  return isAuthError(error) && error.name === 'AuthApiError'
}

/**
 * Wraps non-standard errors so callers can inspect the root cause.
 *
 * @example
 * ```ts
 * import { AuthUnknownError } from '@aws-amplifygen3/auth-js'
 *
 * try {
 *   await someAuthCall()
 * } catch (err) {
 *   throw new AuthUnknownError('Auth failed', err)
 * }
 * ```
 */
export class AuthUnknownError extends AuthError {
  originalError: unknown

  constructor(message: string, originalError: unknown) {
    super(message)
    this.name = 'AuthUnknownError'
    this.originalError = originalError
  }
}

/**
 * Flexible error class used to create named auth errors at runtime.
 *
 * @example
 * ```ts
 * import { CustomAuthError } from '@aws-amplifygen3/auth-js'
 *
 * throw new CustomAuthError('My custom auth error', 'MyAuthError', 400, 'custom_code')
 * ```
 */
export class CustomAuthError extends AuthError {
  name: string
  status: number

  constructor(message: string, name: string, status: number, code: string | undefined) {
    super(message, status, code)
    this.name = name
    this.status = status
  }
}

/**
 * Error thrown when a caller invokes an auth surface whose BetterAuth plugin is
 * not enabled on the backend.
 *
 * The backend's auth server is configured declaratively (`backend.auth` in `amplify.jsonc`), and a
 * surface whose plugin that config does not enable is not served at all. So these
 * surfaces are not merely "not implemented yet" in this SDK — they cannot be turned on
 * without a change to the backend's own auth config.
 *
 * The method exists, and throws this, rather than being absent: a missing method
 * gives a caller `undefined is not a function`, whereas this names the plugin they
 * would need and keeps the surface discoverable for when the backend enables it.
 *
 * @example
 * ```ts
 * import { AuthPluginNotEnabledError } from '@aws-amplifygen3/auth-js'
 *
 * throw new AuthPluginNotEnabledError('signInWithOAuth', 'generic-oauth')
 * ```
 */
export class AuthPluginNotEnabledError extends CustomAuthError {
  /** The BetterAuth plugin that would have to be enabled server-side. */
  plugin: string

  constructor(operation: string, plugin: string) {
    super(
      `${operation} requires the BetterAuth "${plugin}" plugin, which is not enabled on this ` +
        `backend. The backend's auth config currently supports email/password only; enabling ` +
        `this surface needs a change to the auth server, not to this SDK.`,
      'AuthPluginNotEnabledError',
      501,
      undefined
    )
    this.plugin = plugin
  }
}

export function isAuthPluginNotEnabledError(error: any): error is AuthPluginNotEnabledError {
  return isAuthError(error) && error.name === 'AuthPluginNotEnabledError'
}

/**
 * Error thrown when an operation requires a session but none is present.
 *
 * Its `code` is usually undefined. In token mode, a sign-in or sign-up whose response did not
 * carry the cookies it set has code `token_mode_unsupported`: the backend's auth server predates
 * token mode, or a proxy drops the `X-AmplifyGen3-Set-Session` header.
 *
 * @example
 * ```ts
 * import { AuthSessionMissingError } from '@aws-amplifygen3/auth-js'
 *
 * throw new AuthSessionMissingError()
 * ```
 */
export class AuthSessionMissingError extends CustomAuthError {
  constructor(message = 'Auth session missing!', code?: string) {
    super(message, 'AuthSessionMissingError', 400, code)
  }
}

export function isAuthSessionMissingError(error: any): error is AuthSessionMissingError {
  return isAuthError(error) && error.name === 'AuthSessionMissingError'
}

/**
 * Error thrown when email/password credentials are invalid.
 *
 * @example
 * ```ts
 * import { AuthInvalidCredentialsError } from '@aws-amplifygen3/auth-js'
 *
 * throw new AuthInvalidCredentialsError('Email or password is incorrect')
 * ```
 */
export class AuthInvalidCredentialsError extends CustomAuthError {
  constructor(message: string) {
    super(message, 'AuthInvalidCredentialsError', 400, undefined)
  }
}

/**
 * Error thrown when a transient fetch issue occurs.
 *
 * `status` is the HTTP status, or 0 when the request got no response (offline, DNS,
 * CORS, a timeout or abort).
 *
 * @example
 * ```ts
 * import { AuthRetryableFetchError } from '@aws-amplifygen3/auth-js'
 *
 * throw new AuthRetryableFetchError('Service temporarily unavailable', 503)
 * ```
 */
export class AuthRetryableFetchError extends CustomAuthError {
  constructor(message: string, status: number) {
    super(message, 'AuthRetryableFetchError', status, undefined)
  }
}

export function isAuthRetryableFetchError(error: unknown): error is AuthRetryableFetchError {
  return isAuthError(error) && error.name === 'AuthRetryableFetchError'
}

/**
 * `err` as an {@link AuthRetryableFetchError} with status 0 when it is a request that got no
 * response: a fetch `TypeError` (offline, DNS, CORS), or a `TimeoutError` or `AbortError`.
 * `null` for anything else, an {@link AuthError} included. The thrown value is the error's
 * `cause`.
 *
 * It duck-types the name instead of using `instanceof`, so a `TypeError` from the realm a
 * sandbox or test environment takes `fetch` from still counts. It never throws: reading a
 * thrown value can (a getter, or `String()` of a null-prototype object), so a failed read
 * falls back to `Object.prototype.toString`.
 */
export function noResponseError(err: unknown): AuthRetryableFetchError | null {
  if (isAuthError(err)) return null
  let name: unknown
  let text: string
  try {
    const fields = (err ?? {}) as { name?: unknown; message?: unknown }
    name = fields.name
    text = typeof fields.message === 'string' ? fields.message : String(err)
  } catch {
    text = Object.prototype.toString.call(err)
  }
  if (name !== 'TypeError' && name !== 'TimeoutError' && name !== 'AbortError') return null
  const error = new AuthRetryableFetchError(text, 0)
  error.cause = err
  return error
}

/**
 * Error thrown when a supplied password is considered weak.
 *
 * @example
 * ```ts
 * import { AuthWeakPasswordError } from '@aws-amplifygen3/auth-js'
 *
 * throw new AuthWeakPasswordError('Password too short', 400, ['min_length'])
 * ```
 */
export class AuthWeakPasswordError extends CustomAuthError {
  /**
   * Reasons why the password is deemed weak.
   */
  reasons: WeakPasswordReasons[]

  constructor(message: string, status: number, reasons: WeakPasswordReasons[]) {
    super(message, 'AuthWeakPasswordError', status, 'weak_password')

    this.reasons = reasons
  }

  toJSON(): {
    name: string
    message: string
    status: number | undefined
    code: ErrorCode | (string & {}) | undefined
    reasons: WeakPasswordReasons[]
  } {
    return {
      ...super.toJSON(),
      reasons: this.reasons,
    }
  }
}

export function isAuthWeakPasswordError(error: unknown): error is AuthWeakPasswordError {
  return isAuthError(error) && error.name === 'AuthWeakPasswordError'
}

/**
 * Error thrown when a JWT cannot be verified or parsed.
 *
 * @example
 * ```ts
 * import { AuthInvalidJwtError } from '@aws-amplifygen3/auth-js'
 *
 * throw new AuthInvalidJwtError('Token signature is invalid')
 * ```
 */
export class AuthInvalidJwtError extends CustomAuthError {
  constructor(message: string) {
    super(message, 'AuthInvalidJwtError', 400, 'invalid_jwt')
  }
}
