# Agent instructions for `@aws-amplifygen3/postgrest-js`

Isomorphic PostgREST client for database operations (select, insert, update, upsert, delete, filters, RPC).

**This package is a thin re-export shim.** It consumes the upstream
`@supabase/postgrest-js` (pinned in `package.json`) from the registry and
re-exports its public surface verbatim under the `@aws-amplifygen3/postgrest-js`
entrypoint. There is no forked implementation here -- `src/index.ts` is the whole
package. The query builder is backend-agnostic (opaque base URL), so there is
nothing to fork at this layer; backend-specific composition (the `/rest` base path
and the SigV4/apikey auth scheme) lives one layer up in `@aws-amplifygen3/backend-client-js`.

When helping a user work with this package:

- **Usage and quick start**: [`README.md`](./README.md)
- **API reference**: the upstream `@supabase/postgrest-js` at the pinned version
  (its TSDoc / README). The behaviour the backend exposes is exactly that package's,
  unchanged.
- **Contract test**: `test/smoke.{cjs,mjs}` assert the shim re-exports the full
  public surface and that the builder works through it. There is no local unit or
  type test suite -- those are upstream's responsibility now.

For broader guidance -- the backend's URL topology, auth contract, roles
and RLS -- see the repo-root [`README.md`](../../../README.md).

To change the postgrest behaviour this SDK ships, bump the pinned
`@supabase/postgrest-js` version in `package.json` (and the vendored internal-type
copies in `../backend-client-js/src/lib/rest/types/common/`, which are not part of the
package's public exports). Do not re-fork the implementation into this package.
