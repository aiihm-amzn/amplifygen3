/**
 * Data-plane signed transport.
 *
 * The transport and its pluggable auth schemes live in `@aws-amplifygen3/auth-js` (the lower package)
 * so both the data-plane client and `@aws-amplifygen3/auth-js/server`'s `createServerAdmin` send
 * service_role requests through one implementation without a circular dependency. This module
 * re-exports what `fetch.ts` and the existing tests import from `./sigv4`.
 */
export {
  sendSigned,
  sigV4Scheme,
  queryFromRawSearch,
  methodOf,
  resolveSignableBody,
} from '@aws-amplifygen3/auth-js'
