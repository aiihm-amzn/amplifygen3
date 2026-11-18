// Local-backend signing inputs, shared so the data client's `resolveCredentials`
// (@aws-amplifygen3/backend-client-js) and this package's `createServerAdmin` sign local
// `service_role` requests identically. The Node default credential chain lives in
// `node-credential-chain.ts`, reachable only from the `/server` entry.

import type { AwsCredentialsProvider } from './types'

/**
 * The SigV4 signing region for a LOCAL backend (`aws amplifygen3 local run`). A local gateway
 * checks only that a request is SigV4-signed, never the signature or its scope, so any valid region
 * works; it is fixed because a loopback host carries no region label and the ambient region may be
 * unset.
 */
export const LOCAL_SIGNING_REGION = 'us-east-1'

/**
 * Fixed placeholder credentials for signing requests to a LOCAL backend. A local gateway has no IAM
 * to verify a signature against: a SigV4-signed request is `service_role` on the trust of its
 * loopback-only publish, exactly as on a deployed backend a signed request is `service_role`. So
 * local service code needs no AWS credentials, and these are not credentials anywhere else.
 */
export const localPlaceholderCredentialsProvider: AwsCredentialsProvider = async () => ({
  accessKeyId: 'LOCALDEVPLACEHOLDER',
  secretAccessKey: 'local-dev-placeholder',
})
