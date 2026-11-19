/**
 * Request-normalization helpers shared by this SDK's signed request transport.
 *
 * These are the byte-identity primitives: they reduce a fetch `input`/`init` to the exact
 * method, body bytes, and query the signed canonical request must reflect, so the signature
 * matches what is actually sent. They are pure (no AWS imports) and browser-safe; the signing
 * itself lives in {@link ../request-auth} (the pluggable auth scheme) and the send in
 * {@link ../signed-transport}. Kept in a shared module so both the data client
 * (`@aws-amplifygen3/backend-client-js`) and the server admin surface reuse one implementation.
 */

/**
 * Reduce a fetch `BodyInit` to the bytes SigV4 must hash. The payload hash is part of the
 * canonical request, so the value hashed here must be byte-identical to what `fetch`
 * ultimately sends, or the gateway's re-derivation will not match.
 *
 * Strings (the PostgREST data path JSON), byte buffers, and Blobs are supported. Streaming
 * bodies cannot be hashed without consuming them, so they are rejected with a clear error
 * rather than silently signing an empty payload.
 */
async function toSignableBody(
  body: BodyInit | null | undefined
): Promise<string | Uint8Array | undefined> {
  if (body == null) return undefined
  if (typeof body === 'string') return body
  if (body instanceof Uint8Array) return body
  if (body instanceof ArrayBuffer) return new Uint8Array(body)
  if (typeof URLSearchParams !== 'undefined' && body instanceof URLSearchParams) {
    return body.toString()
  }
  if (typeof Blob !== 'undefined' && body instanceof Blob) {
    return new Uint8Array(await body.arrayBuffer())
  }
  if (typeof FormData !== 'undefined' && body instanceof FormData) {
    // FormData cannot be SigV4-signed as-is:
    // `fetch` re-serializes FormData with a fresh multipart boundary, so the bytes we
    // hash here would differ from the bytes actually sent and the gateway would reject
    // the signature. Refuse loudly rather than ship a guaranteed-mismatching signature.
    // (Correct multipart signing -- serialize once and send those exact bytes with a
    // matching `Content-Type: multipart/form-data; boundary=...` -- is a follow-up.)
    throw new Error(
      'SigV4 signing does not support multipart/FormData bodies yet: fetch ' +
        're-serializes FormData with its own boundary, so the signed bytes would not ' +
        'match what is sent. Send a pre-serialized body (string / Uint8Array / Blob) ' +
        'with an explicit Content-Type instead.'
    )
  }
  throw new Error(
    'SigV4 signing does not support this request body type (e.g. a ReadableStream). ' +
      'Provide a string, Uint8Array, ArrayBuffer, Blob, or URLSearchParams body.'
  )
}

/** Percent-decode one raw query token, leaving it untouched if it is malformed. */
function safeDecode(token: string): string {
  try {
    return decodeURIComponent(token)
  } catch {
    // A malformed %-escape can't be decoded; sign the raw token so the signed value
    // still matches what was sent rather than throwing.
    return token
  }
}

/**
 * Build the query object SigV4 canonicalizes from the RAW query string, preserving repeated
 * keys.
 *
 * We must NOT route this through `URLSearchParams`: it form-decodes values (notably `+` ->
 * space), and `@smithy/signature-v4` then re-encodes them (space -> `%20`), while `fetch`
 * sends the URL's raw query where a literal `+` stays `+` and the gateway canonicalizes it per
 * SigV4 (`+` -> `%2B`). Signing the form-decoded params would therefore canonicalize to a
 * different string than the bytes actually sent, and the signature would be rejected. Parsing
 * the raw `url.search` and `decodeURIComponent`-ing each name/value matches SigV4's RFC-3986
 * semantics (`+` is a literal), so the signed and sent canonical query strings agree.
 * PostgREST also repeats query keys (multiple filters), so repeated keys are preserved.
 */
export function queryFromRawSearch(search: string): Record<string, string | string[]> {
  const query: Record<string, string | string[]> = {}
  const raw = search.startsWith('?') ? search.slice(1) : search
  if (raw === '') return query

  for (const pair of raw.split('&')) {
    if (pair === '') continue
    const eq = pair.indexOf('=')
    const name = safeDecode(eq === -1 ? pair : pair.slice(0, eq))
    const value = safeDecode(eq === -1 ? '' : pair.slice(eq + 1))

    const existing = query[name]
    if (existing === undefined) {
      query[name] = value
    } else if (Array.isArray(existing)) {
      existing.push(value)
    } else {
      query[name] = [existing, value]
    }
  }
  return query
}

/** Extract the request URL from a fetch `input`. */
export function urlOf(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input
  if (input instanceof URL) return input.href
  return input.url
}

/** True when the fetch `input` is a `Request` object (carrying its own method/body). */
export function isRequest(input: RequestInfo | URL): input is Request {
  return typeof Request !== 'undefined' && input instanceof Request
}

/**
 * The effective HTTP method that will be sent. `init.method` overrides a `Request` input's
 * method (fetch semantics); otherwise a `Request` input's own method wins, else `GET`.
 */
export function methodOf(input: RequestInfo | URL, init: RequestInit | undefined): string {
  if (init?.method) return init.method.toUpperCase()
  if (isRequest(input)) return input.method.toUpperCase()
  return 'GET'
}

/**
 * The effective request body to hash, considering BOTH `init` and a `Request` input. A caller
 * can pass a `Request` whose method/body live on the object rather than in `init`; signing only
 * `init` would hash a `GET`/empty payload while `fetch(input, ...)` sends the Request's real
 * body, yielding a signature the gateway rejects. `init.body` takes precedence (fetch
 * overrides), else the `Request` input's body is read via a clone so the original is left
 * intact for the actual send.
 */
export async function resolveSignableBody(
  input: RequestInfo | URL,
  init: RequestInit | undefined
): Promise<string | Uint8Array | undefined> {
  if (init?.body != null) return toSignableBody(init.body)
  if (isRequest(input)) {
    const buf = await input.clone().arrayBuffer()
    return buf.byteLength > 0 ? new Uint8Array(buf) : undefined
  }
  return undefined
}
