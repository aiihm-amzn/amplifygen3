# `@aws-amplifygen3/postgrest-js`

Isomorphic JavaScript/TypeScript client for [PostgREST](https://postgrest.org)
with an ORM-like query interface. This is the data-API layer of the Backend Client
SDK.

The client is backend-agnostic: it treats its base URL as opaque and appends only
PostgREST's own segments. The backend runs **PostgREST 14.14**.

This package is a thin re-export of the MIT-licensed
[`@supabase/postgrest-js`](https://github.com/supabase/supabase-js/tree/master/packages/core/postgrest-js)
(pinned in `package.json`), consumed from the registry. The query builder is
backend-agnostic, so this SDK consumes it unchanged; the backend-specific pieces (the
`/rest` base path and the SigV4/apikey auth scheme) live in
[`@aws-amplifygen3/backend-client-js`](../backend-client-js/README.md). One consequence of tracking
upstream: on the default (non-throwing) path a query result's `error` is the
parsed PostgREST body, so `error instanceof PostgrestError` holds only on the
`.throwOnError()` path (stock supabase-js behaviour).

## Quick start

```bash
npm install @aws-amplifygen3/postgrest-js
```

Most callers should go through [`@aws-amplifygen3/backend-client-js`](../backend-client-js/README.md),
which constructs this client with the right base URL:

```js
const { data, error } = await backend.from('widgets').select('*')
```

Standalone:

```js
import { PostgrestClient } from '@aws-amplifygen3/postgrest-js'

// The data API is at <baseUrl>/rest — UNVERSIONED.
const postgrest = new PostgrestClient('https://<backend-id>.backend.<domain>/rest')

const { data, error } = await postgrest.from('widgets').select('*')
```

### The base URL must be `/rest`, not `/rest/v1`

The backend's gateway strips the literal `/rest/` prefix and forwards the remainder to
PostgREST verbatim. There is no `/rest/v1` and no `/rest/v2`:

```text
/rest/widgets      → PostgREST /widgets      ✅
/rest/v1/widgets   → PostgREST /v1/widgets   ❌ PostgREST reads `v1` as a schema name
```

### Authorization

This client sets no auth headers of its own — auth is injected by the caller (the
composed client wraps `fetch`). At the gateway, a request with no token is the
`anon` role (Aurora and Local engines only), a valid user JWT is `authenticated`
and subject to row-level security, and a SigV4-signed request (the composed client's
`awsCredentialsProvider`) is `service_role` and bypasses RLS. PostgREST reads the
`role` claim off the JWT the gateway forwards.

### Core operations

`select()`, `insert()`, `update()`, `upsert()`, `delete()`, and `rpc()`. Every
public method and type carries TSDoc — read [`src/`](./src/) for the canonical,
version-pinned reference.

### Custom `fetch`

```js
import { PostgrestClient } from '@aws-amplifygen3/postgrest-js'

const postgrest = new PostgrestClient('https://<backend-id>.backend.<domain>/rest', {
  fetch: (...args) => fetch(...args),
})
```

Other constructor options are `schema`, `headers`, `urlLengthLimit`, and `retry`. For a
per-request timeout, use `.abortSignal(AbortSignal.timeout(ms))` on the query.

## Development

Run from the monorepo root; `--filter` takes the npm name.

```bash
pnpm --filter @aws-amplifygen3/postgrest-js run build
pnpm --filter @aws-amplifygen3/postgrest-js run build:watch

pnpm --filter @aws-amplifygen3/postgrest-js run type-check        # tsc --noEmit
pnpm --filter @aws-amplifygen3/postgrest-js run typecheck         # tsc --build, as the gate runs it
pnpm --filter @aws-amplifygen3/postgrest-js run lint

pnpm --filter @aws-amplifygen3/postgrest-js run format
pnpm --filter @aws-amplifygen3/postgrest-js run format:check
```

### Testing

This package re-exports the pinned upstream `@supabase/postgrest-js`, so its only
test is the smoke check that the re-export loads in CommonJS and ESM and the
client constructs:

```bash
pnpm --filter @aws-amplifygen3/postgrest-js run test:smoke
```

## License

Apache-2.0; see [`../../../LICENSE`](../../../LICENSE). Derived from Supabase's
MIT-licensed `@supabase/postgrest-js`, whose copyright and license text are in
[`../../../NOTICE`](../../../NOTICE).
