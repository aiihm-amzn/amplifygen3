# Backend Client SDK (JavaScript / TypeScript)

Isomorphic JavaScript/TypeScript client SDK for **the backend**, a Postgres-backed
application platform. The backend exposes a PostgREST data API and a
BetterAuth authentication service behind a single gateway host.

This repository is a **vendored fork of the [supabase-js](https://github.com/supabase/supabase-js)
monorepo**, retargeted at the backend. The SDK is licensed under Apache-2.0
([`LICENSE`](./LICENSE)); the upstream code it derives from is MIT-licensed, and
its copyright and license text are kept in [`NOTICE`](./NOTICE). Package names, URL topology, and auth model have been changed; large
parts of the upstream surface that have no backend equivalent have been deleted
(see "What this fork does NOT have" below).

## Packages

**Refer to packages by npm name**, which is also the pnpm `--filter` name.

| npm name (= `--filter` name) | Directory                                                            | What it is                                                                                                                                                                                                                     |
| ---------------------------- | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `@aws-amplifygen3/backend-client-js`        | [`packages/core/backend-client-js`](./packages/core/backend-client-js)       | Composed client. Wires auth + data together.                                                                                                                                                                                   |
| `@aws-amplifygen3/postgrest-js`     | [`packages/core/postgrest-js`](./packages/core/postgrest-js) | PostgREST query builder for the data API.                                                                                                                                                                                      |
| `@aws-amplifygen3/auth-js`          | [`packages/core/auth-js`](./packages/core/auth-js)           | Auth client (BetterAuth cookie session -> JWT), built on the real `better-auth` npm package pinned to the auth server's version. Adds better-auth-idiom, React `useSession`, and SSR surfaces via clean subpath specifiers (`/client`, `/react`, `/server`, `/core`, `/compat`) backed by a dual ESM+CJS build. Needs Node >= 22.12 (better-auth is pure ESM). |
| `@aws-amplifygen3/db-js`            | [`packages/core/db-js`](./packages/core/db-js)               | Server-only: short-lived Postgres credentials (through the Postgres relay) for a branch, for `pg`, postgres.js and ORMs built on them. |

The root pnpm package is `@aws-amplifygen3/backend-client-sdk-source` (private).

## The backend HTTP contract

Everything the SDK does resolves against a single backend base URL.

| Surface  | Path                                                          | Notes                                                                                                                                                                                                                 |
| -------- | ------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Data     | `<baseUrl>/rest/<table>`                                      | **Unversioned.** There is no `/rest/v1` and no `/rest/v2`. The gateway strips the literal `/rest/` and forwards the rest verbatim to PostgREST, so `/rest/v1/widgets` would resolve to a PostgREST schema named `v1`. |
| Auth     | `<baseUrl>/auth`                                              | BetterAuth. See the endpoint list below.                                                                                                                                                                              |

### Auth endpoints

`POST /auth/sign-up/email`, `POST /auth/sign-in/email`, `POST /auth/sign-out`,
`GET /auth/get-session`, `GET /auth/token` (exchanges the session cookie for a
JWT), `GET /auth/jwks`, `GET /auth/health`.

The session model is a **cookie session** (`__Host-amplifygen3.session_token` on a deployed
backend, `amplifygen3.session_token` locally) that you exchange for a short-lived
JWT via `GET /auth/token`. There is **no access/refresh token pair**, no refresh
grant, and no auto-refresh ticker. In a browser the client keeps the session itself and
sends it in a header (token mode, `auth.authMode`), so it works when the backend is
on another site than the app; see the auth-js README. Social and generic OAuth providers,
magic links, email OTP, two-factor, and passkeys are enabled per branch in its
auth config; a call to one the backend has not enabled returns an `error`. SSO,
anonymous sign-in, and phone OTP are not served.

### Roles and authorization

| Credential                                    | Gateway role    | Effect                                                                     |
| --------------------------------------------- | --------------- | -------------------------------------------------------------------------- |
| none, or publishable key (`apikey`)           | `anon`          | The publishable key is safe to embed in frontends. No-key anon is Aurora/Local only. |
| valid user JWT (Bearer)                       | `authenticated` | Subject to row-level security.                                             |
| SigV4-signed request (owner account, `amplifygen3:Connect`) | `service_role`  | Bypasses RLS. Server-side only; any `apikey` on it is ignored. |

End users always authenticate with a bearer JWT; SigV4 is for service callers only.

The publishable key is the `createClient` credential: the gateway
validates it and injects a minted `anon` JWT. For RLS bypass, SigV4-sign the request
(`createClient(url, { awsCredentialsProvider })`, with no key, or `createServerAdmin` from
`@aws-amplifygen3/auth-js/server`): the signature alone makes the caller `service_role`, locally as on a deployed backend (locally the SDK signs
with placeholder credentials). There are no secret keys.

Row-level security is the enforcement mechanism on the Aurora and Local engines.

### `service_role` without the SDK (curl, Postman)

- **Local backend (`aws amplifygen3 local run`).** The local gateway checks only that a request is SigV4-signed,
  not the signature or its scope, so any credentials, region and service name work:

  ```bash
  curl --aws-sigv4 "aws:amz:us-east-1:local" --user "local:local" \
    "http://localhost:3000/rest/widgets"
  ```

  In Postman, choose **AWS Signature** on the request's Authorization tab and enter any values.
  No `apikey` is needed; if you send one it must be `hpk_v1.local`, and any other value is refused
  with a 401.

- **Deployed backend.** Use the SDK (`awsCredentialsProvider`, or `createServerAdmin`): it signs
  for the scope the backend verifies, as a principal in the owning account with `amplifygen3:Connect`.
  No `apikey` is needed on a signed request.

### End-user authentication (bearer)

A signed-in user is sent as `Authorization: Bearer <token>` alongside the publishable key. The
token comes from `webTokenProvider`, or implicitly from the BetterAuth session when none is
given. The token is **not** verified client-side — the data plane validates it; the SDK only
parses it to fail fast on a malformed (non-JWT) value. There is no `authScheme` option, and a
user JWT is never federated into SigV4.

```js
// Token pulled implicitly from the BetterAuth session:
const backend = createClient('https://<backend-id>.backend.<domain>', '<publishable-key>')
await backend.auth.signIn.email({ email, password })
const { data } = await backend.from('widgets').select('*') // sent with Authorization: Bearer

// Or supply the JWT yourself:
const backend2 = createClient('https://<backend-id>.backend.<domain>', '<publishable-key>', {
  webTokenProvider: () => getSessionJwt(),
})
```

## Quick start

```bash
npm install @aws-amplifygen3/backend-client-js
```

```js
import { createClient } from '@aws-amplifygen3/backend-client-js'

// baseUrl is the backend gateway host. The SDK appends /rest and /auth itself —
// do not include a path. The second argument is the branch's publishable key:
// Amplify injects it as AMPLIFY_BACKEND_PUBLISHABLE_KEY,
// `aws amplifygen3 backend publishable-key` creates one for a deployed branch, and
// `aws amplifygen3 local run` prints the local one.
const backend = createClient('https://<backend-id>.backend.<domain>', '<publishable-key>')

const { data, error } = await backend.from('widgets').select('*')
```

For a standalone data-only client, skip the composed client:

```js
import { PostgrestClient } from '@aws-amplifygen3/postgrest-js'

// Send the publishable key yourself; a deployed backend refuses a request without one.
const rest = new PostgrestClient('https://<backend-id>.backend.<domain>/rest', {
  headers: { apikey: '<publishable-key>' },
})
```

## Building

From the repo root:

```bash
corepack enable
pnpm install
pnpm run release                              # build, typecheck, lint, test, pack
```

For inner-loop work, run package scripts with pnpm:

```bash
pnpm -r --filter './packages/core/*' run build                     # build every package
pnpm --filter @aws-amplifygen3/postgrest-js run build          # build one package

pnpm -r --filter './packages/core/*' run lint
pnpm -r --filter './packages/core/*' run typecheck
pnpm exec prettier --write .                                # Prettier write
pnpm exec prettier --check .
```

> `--filter` takes the full npm name (`@aws-amplifygen3/auth-js`, not the directory name `auth-js`).
> `pnpm -r ls --depth -1` lists the workspace packages.

### Registry tarballs

The last `release` step, `pnpm run pack:registry` (`scripts/pack-registry-tarballs.js`),
packs `auth-js`, `db-js`, `postgrest-js`, and `backend-client-js` into publish-ready tarballs
under `build/registry-tarballs/`, with a `manifest.json` (name, version, file, sha256).
They are published under their workspace names (`@aws-amplifygen3/auth-js`,
`@aws-amplifygen3/db-js`, `@aws-amplifygen3/postgrest-js`, `@aws-amplifygen3/backend-client-js`), with sibling
dependencies pinned to the packed versions, and each version is `0.0.0-h<content hash>`.
A registry uploads the tarballs as they are.

## Testing

See [`docs/TESTING.md`](./docs/TESTING.md). In short: every gating suite
(`@aws-amplifygen3/backend-client-js` unit tests, `@aws-amplifygen3/auth-js`, `@aws-amplifygen3/db-js`,
and the postgrest smoke test) is backend-free and runs anywhere; only
the `@aws-amplifygen3/backend-client-js` integration suites need a local Supabase CLI fixture stack
under Docker. No suite in this package talks to a real backend.

## What this fork does NOT have

Deleted relative to upstream supabase-js — do not look for them, and do not
reintroduce them without a backend-side surface to talk to:

- **Edge Functions** — the `functions-js` client, a `.functions` property on the
  client, `FunctionsHttpError`, `FunctionRegion`, and friends. The backend has no
  `/functions/*` route.
- **Storage and Realtime** — the storage-js and realtime-js clients, the
  `.storage` property, and `channel()` / `getChannels()` / `removeChannel()` /
  `removeAllChannels()`. The backend serves neither.
- **Release and publishing tooling.** No GitHub Actions, no npm/JSR publish, no
  canary/stable release flow, no dist-tags, no changelog
  automation, no commitlint/commitizen/husky, no `pnpm commit`. A release uploads
  the `pack:registry` tarballs.

## Documentation

- [`docs/TESTING.md`](./docs/TESTING.md) — what each suite needs and what it actually runs against
- Per-package READMEs: [client](./packages/core/backend-client-js/README.md) ·
  [postgrest](./packages/core/postgrest-js/README.md) ·
  [auth](./packages/core/auth-js/README.md)

TSDoc in `src/` is the canonical API reference for each package.

## Runtime support

`engines.node` is `>=22.12.0` for `backend-client-js`, `auth-js`, and `db-js`
(better-auth is pure ESM) and `>=22.0.0` for `postgrest-js`; `.nvmrc` pins Node 22. Modern browsers with native `fetch` are supported.

## Contributing

See [`CONTRIBUTING.md`](../../../CONTRIBUTING.md) for how to report bugs, propose features, and send pull
requests. This project follows the [Amazon Open Source Code of Conduct](../../../CODE_OF_CONDUCT.md).

## Security

See [`SECURITY.md`](../../../SECURITY.md). Report a potential security issue through the
[AWS vulnerability reporting page](https://aws.amazon.com/security/vulnerability-reporting/), not a
public GitHub issue.

## License

Apache-2.0 — see [`LICENSE`](./LICENSE). Derived from Supabase's MIT-licensed
supabase-js; its copyright and license text, and the other third-party
attributions, are in [`NOTICE`](./NOTICE).
