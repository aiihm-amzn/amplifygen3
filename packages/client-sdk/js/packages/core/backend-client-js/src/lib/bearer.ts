/**
 * Parsing (NOT verification) of a customer bearer (JWT) token for the bearer scheme (any non-secret key).
 *
 * The SDK does not verify the token client-side — no signature check, no JWKS fetch, no OpenID
 * discovery. The data plane is the authority on whether a token is valid. Here we only decode the
 * token to read its details (claims) and to fail fast on something that is not a well-formed JWT.
 */

import { decodeJwsSegments } from './jws'

/** Raised when a bearer token is not a well-formed JWT (cannot be parsed). */
export class BearerTokenError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'BearerTokenError'
  }
}

/** The decoded (unverified) claims of a bearer JWT. Only the standard fields are typed. */
export interface BearerClaims {
  iss?: string
  sub?: string
  aud?: string | string[]
  exp?: number
  [claim: string]: unknown
}

/**
 * Decode a bearer JWT's header and claims WITHOUT verifying its signature. Throws
 * {@link BearerTokenError} when `token` is not a well-formed JWT (three dot-separated
 * base64url segments with JSON header/payload).
 */
export function parseBearerToken(token: string): {
  header: Record<string, unknown>
  claims: BearerClaims
} {
  const jws = decodeJwsSegments(token)
  switch (jws) {
    case 'segments':
      throw new BearerTokenError(
        'Bearer token is not a well-formed JWT (expected three dot-separated segments).'
      )
    case 'json':
      throw new BearerTokenError('Bearer token header/claims are not valid JSON.')
    case 'not-object':
      throw new BearerTokenError('Bearer token header/claims are not JSON objects.')
  }
  return { header: jws.header, claims: jws.claims }
}
