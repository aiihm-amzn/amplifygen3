/**
 * Decoding (NOT verification) of a compact JWS (`header.payload.signature`): the segment split and
 * base64url JSON decode shared by the API-key parser (`apiKey.ts`) and the bearer-token parser
 * (`bearer.ts`). Neither checks the signature; the data plane is the authority.
 */

import { stringFromBase64URL } from '@aws-amplifygen3/auth-js'

/** A compact JWS whose header and payload decoded to JSON objects. */
export interface DecodedJws {
  header: Record<string, unknown>
  claims: Record<string, unknown>
  /** The signature segment, still base64url. May be empty. */
  signature: string
}

/**
 * Why a value is not a decodable compact JWS: not exactly three segments, a header or payload
 * that is not base64url JSON, or one that is JSON but not an object.
 */
export type JwsDecodeFailure = 'segments' | 'json' | 'not-object'

/**
 * Split `value` into its three segments and JSON-decode the header and payload, returning the
 * first failure in that order. An empty segment is not rejected here (an empty header or payload
 * fails as `json`); a caller that needs a non-empty signature checks it itself.
 */
export function decodeJwsSegments(value: string): DecodedJws | JwsDecodeFailure {
  const parts = value.split('.')
  if (parts.length !== 3) return 'segments'

  let header: unknown
  let claims: unknown
  try {
    header = JSON.parse(stringFromBase64URL(parts[0]))
    claims = JSON.parse(stringFromBase64URL(parts[1]))
  } catch {
    return 'json'
  }
  // `JSON.parse` succeeds on primitives (`123`, `"x"`, `null`) too; a JWS header and payload
  // must be JSON objects.
  if (!isJsonObject(header) || !isJsonObject(claims)) return 'not-object'
  return { header, claims, signature: parts[2] }
}

function isJsonObject(x: unknown): x is Record<string, unknown> {
  return typeof x === 'object' && x !== null && !Array.isArray(x)
}
