// The AWS Node.js default credential chain, for server-side SigV4 signing. Shared by
// `createServerAdmin` (`/server`) and @aws-amplifygen3/db-js's connector so both resolve the
// ambient default the same way and surface the same error.
//
// Node-only, and reachable ONLY from the `/server` entry. Bundlers resolve a literal `import()`
// at build time even when it never runs, so exporting this from a browser entry pulls the AWS
// SDK's Node builtins (`node:fs`, ...) into every browser bundle (test/browser-entries.test.ts).

import type { AwsCredentialsProvider } from './types'

/**
 * Build an {@link AwsCredentialsProvider} backed by the standard AWS Node.js default credential
 * chain (`fromNodeProviderChain` from `@aws-sdk/credential-providers`: env vars,
 * `~/.aws/credentials`, IMDS, ECS/EKS container credentials, etc.).
 *
 * This is the "sign as the ambient identity, no AssumeRole" source: the signature makes the caller
 * `service_role` when its account owns the backend and it holds `amplifygen3:Connect`.
 *
 * The two failure modes — `@aws-sdk/credential-providers` not loading (a non-Node runtime, or a
 * bundle that stubs or drops it) and an empty chain (no ambient credentials resolvable) — are
 * wrapped in an actionable message naming the `context`, rather than surfacing a bare
 * `CredentialsProviderError` (or a raw module-not-found) that gives the caller nothing to act on.
 *
 * @param context - the caller surface, for the error message (e.g. `'createServerAdmin'`).
 */
export function defaultChainCredentialsProvider(context: string): AwsCredentialsProvider {
  // Build the underlying chain provider ONCE (lazily, on first use) and reuse it: its built-in
  // credential memoization + expiry-refresh only applies within a single instance, so a fresh
  // instance per request would re-walk the whole chain (incl. IMDS / container round-trips) every
  // time.
  let provider: AwsCredentialsProvider | undefined
  return async () => {
    if (!provider) {
      try {
        // Loaded on first use, so a server that never signs with the ambient chain never loads it.
        const { fromNodeProviderChain } = await import('@aws-sdk/credential-providers')
        provider = fromNodeProviderChain()
      } catch (cause) {
        throw new Error(
          `${context} needs AWS credentials to SigV4-sign its requests, but the ` +
            '`@aws-sdk/credential-providers` package could not be loaded. The default credential ' +
            'chain is Node-only; in other runtimes pass an explicit `awsCredentialsProvider`.',
          { cause }
        )
      }
    }
    try {
      return await provider()
    } catch (cause) {
      throw new Error(
        `${context} could not resolve AWS credentials from the default provider chain ` +
          '(env vars, shared config, IMDS, container credentials). Configure ambient credentials ' +
          'for the role this caller signs as, or pass an explicit `awsCredentialsProvider`.',
        { cause }
      )
    }
  }
}
