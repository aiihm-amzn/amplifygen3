/**
 * How a caller credential is APPLIED to an outgoing backend data-plane request.
 *
 * This is the pluggable seam: the transport ({@link ../signed-transport}) owns building the
 * request and driving retry, and delegates "attach the caller credential" to a
 * {@link BackendAuthScheme}. Today the only scheme is SigV4 ({@link sigV4Scheme}); the seam is
 * here so another mechanism can be added as a new scheme, not a change to the transport.
 *
 * A scheme is an async factory that returns an {@link RequestAuthApplier}. The factory runs
 * once per send (so a scheme can do one-time setup -- e.g. SigV4 dynamic-imports the signer);
 * the applier runs once per attempt (so the credential is fresh on each retry, e.g. a new
 * `X-Amz-Date`). Each scheme does its OWN dynamic imports, so the AWS signing deps stay out of
 * bundles that never sign.
 */
import type { AwsCredentialsProvider } from './types'

/**
 * The minimal shape of the request a scheme mutates: a `@smithy/protocol-http` `HttpRequest`.
 * Kept structural so schemes need no value import of the smithy types.
 */
export interface SignableRequest {
  method: string
  protocol: string
  hostname: string
  port?: number
  path: string
  query: Record<string, string | string[] | null>
  headers: Record<string, string>
  body?: unknown
}

/** Applies a caller credential to a request, returning the request to send. Runs per attempt. */
export type RequestAuthApplier = (request: SignableRequest) => Promise<SignableRequest> | SignableRequest

/** A credential scheme: an async factory producing the per-attempt applier. */
export type BackendAuthScheme = () => Promise<RequestAuthApplier>

/**
 * The SigV4 signing name for a backend's data endpoint: `amplifygen3`, which the endpoint
 * authorizes as `amplifygen3:Connect` (not `execute-api`).
 */
const DATA_PLANE_SIGNING_SERVICE = 'amplifygen3'

/**
 * An AWS region id as a DNS label: `us-east-1`, `ap-southeast-4`, `us-gov-west-1`, `eusc-de-east-1`.
 * The direction word is required so a customer-chosen label that merely ends in a digit (a backend
 * named `my-service-2`, a personal-stack id) is not read as a region. A region spelled some other
 * way simply does not match, which falls back rather than signing for the wrong scope.
 */
const REGION_LABEL =
  /^[a-z]{2,4}(?:-[a-z]+)?-(?:north|south|east|west|central|northeast|northwest|southeast|southwest)-\d{1,2}$/

/**
 * The region the request's own host is served from, read off the host as a DNS label.
 *
 * Every deployed backend endpoint names its region in DNS (`api.<region>.<stage>....` for the
 * control plane, `<backend>.<region>.<stage>.backend....` for a data-plane backend), so the host
 * the request is going to IS the authority on the signing region: a signature scoped to any other
 * region is rejected as a credential-scope error. Returns undefined for a host that carries no
 * region label, so the caller can fall back rather than sign for a guessed region.
 *
 * Scanned RIGHT to left: the customer-chosen labels (the backend name) are left of the region and
 * everything right of it is the backend's own stage plus apex, so the rightmost match is the region
 * even for a backend that is itself named like one.
 */
function regionFromHost(hostname: string): string | undefined {
  return hostname
    .toLowerCase()
    .split('.')
    .reverse()
    .find((label) => REGION_LABEL.test(label))
}

/** `AWS_REGION`, then `AWS_DEFAULT_REGION`; undefined in a browser, where `process` is absent. */
function regionFromEnv(): string | undefined {
  if (typeof process === 'undefined') return undefined
  return process.env['AWS_REGION'] || process.env['AWS_DEFAULT_REGION'] || undefined
}

/**
 * Resolve the region to scope the signature to: an explicit `region`, else the request host's own
 * region, else the ambient AWS region. Throws when none of those yields one -- signing for a guessed region produces a credential-scope rejection on every call,
 * so failing loudly here is the only way the caller learns the cause.
 */
function resolveSigningRegion(explicit: string | undefined, hostname: string): string {
  const region = explicit ?? regionFromHost(hostname) ?? regionFromEnv()
  if (!region) {
    throw new Error(
      `Cannot determine the SigV4 signing region for ${hostname} -- the host carries no ` +
        'AWS region label and no ambient region is set. Pass `region` to `sigV4Scheme`, or set ' +
        'the `AWS_REGION` environment variable to the region the backend runs in.'
    )
  }
  return region
}

/**
 * AWS SigV4 auth: signs the request with the caller's AWS credentials (signing name `amplifygen3`
 * unless `service` names another).
 * The AWS signing deps are dynamic-imported here so they stay out of bundles that never sign.
 *
 * The signer is constructed per attempt rather than once, because the signing region is resolved
 * from the request being signed (see {@link resolveSigningRegion}); constructing it only stores
 * config, so this costs nothing beyond the signature itself.
 */
export function sigV4Scheme(opts: {
  credentialsProvider: AwsCredentialsProvider
  region?: string
  service?: string
}): BackendAuthScheme {
  return async () => {
    // sha256-js is pure JavaScript everywhere. Bundlers link this `import()` into every browser
    // app that reaches `createClient`, and `@aws-crypto/sha256-universal`'s ESM build imports a
    // named binding from a module its `browser` field maps to `false`, which fails a Rollup
    // (Vite 7) build. The cost: no native hashing (Node `crypto`, WebCrypto), about 10 ms per MB
    // of body per attempt on Node.
    const [{ SignatureV4 }, { Sha256 }] = await Promise.all([
      import('@smithy/signature-v4'),
      import('@aws-crypto/sha256-js'),
    ])
    return async (request) => {
      const signer = new SignatureV4({
        credentials: opts.credentialsProvider,
        region: resolveSigningRegion(opts.region, request.hostname),
        service: opts.service ?? DATA_PLANE_SIGNING_SERVICE,
        sha256: Sha256,
        // url.pathname is already percent-encoded (e.g. a `%20` in a path segment); the default
        // double-escapes it (`%20` -> `%2520`) so the signed canonical path no longer matches
        // the raw path sent. Disable so the signed path matches byte-for-byte.
        uriEscapePath: false,
      })
      return (await signer.sign(request as never)) as unknown as SignableRequest
    }
  }
}
