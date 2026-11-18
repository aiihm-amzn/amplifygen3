# Agent instructions for `@aws-amplifygen3/db-js`

Server-side helper that turns a branch into Postgres connection credentials, for `pg`,
postgres.js and the ORMs built on them. A deployed branch is reached only through its Postgres
relay, from the connection the environment names, with an access token from AWS Sign-In's
`CreateOAuth2TokenWithIAM`, which it caches. For a local development stack it asks
the stack's gateway for the connection instead and makes no AWS call.

## The branch ARN

- **The ARN is the address.** It names the region, the account and the branch; the connector
  takes the Sign-In region from it, and checks only that shape. `AMPLIFY_BACKEND_BRANCH_ARN`
  supplies it when the caller does not. Only a branch ARN (`.../environment/<env>/branch/<name>`)
  is taken; the older backend branch ARN is gone on purpose, so don't add it back.
- **No direct connection.** The connector never calls `GenerateDatabaseAuthToken` or presigns
  anything (an RDS IAM token or a SigV4 connect URL); don't add either back. The only AWS call is
  the Sign-In mint below.

## The relay path

- **Chosen by the environment, never by an option.** `connector.ts` `RELAY_ENV` lists the
  connection variables (host, port, database name) the runtime is given from the backend's branch
  connection. Every misconfiguration throws at construction (none set, a missing or malformed
  variable, another `branchArn`, no `AMPLIFY_BACKEND_BRANCH_ARN`). Never derive the
  relay host in the SDK.
- **The Sign-In audience and endpoint default to AWS Sign-In's own** (`SIGNIN_AUDIENCE` at
  `signInEndpointFor`, in the branch ARN's region). Every Sign-In request is signed for the branch
  ARN's region, overrides too: Sign-In refuses a signature for another region. Do not read
  `AWS_REGION`.
  `SIGNIN_OVERRIDE_ENV` replaces both for a non-production stage: both or neither, and either one
  without the connection throws. Keep stage and zone names out of the SDK: the open-source export
  refuses them, so a non-production audience reaches the runtime only as an override.
- **The credential is a Sign-In access token** from `CreateOAuth2TokenWithIAM`
  (`POST <endpoint>/v1/token`, JSON `{grant_type: "client_credentials", resource}`, signing name
  `signin`, answering `access_token` and `expires_in` in seconds), sent through `sendSigned`.
  Errors carry their type in `X-Amzn-ErrorType`, the body's `__type`/`code`, or OAuth's `error`; an
  error built from a response carries its `x-amzn-requestid` as `requestId`, and its message ends
  with it. The user is always `amplify_admin`, which the relay accepts for any branch.
- `expiresAt` is measured from before the call, so the cache never outlives the real token.

## The local path

- **Local mode is the backend client's rule.** auth-js `isLocalMode(url, local)` decides it for the
  backend URL (`backendUrl`, or `BACKEND_URL_ENV`, `AMPLIFY_BACKEND_URL`), as backend-client-js
  `BackendClient` and auth-js `createServerAdmin` do. Do not add a second loopback test here: the
  `one-local-mode` lint rule (`eslint-rules/one-local-mode.mjs`) fails one. A non-loopback backend URL is a deployed backend's, and the connector does not use it.
- **The route it reads:** `GET <backendUrl>/mgmt/database-connection` on the local gateway,
  unsigned, through the global or injected `fetch`, bounded by `LOCAL_REQUEST_TIMEOUT_MS` through
  the fetch's signal (the Sign-In minter has no such bound yet: a `TODO` on `send`). It
  answers `{port, user, database, password}` with no `host`: Postgres is published on the
  gateway's host, so the connector uses the backend URL's hostname. Only the local dev engine
  serves it. A 404 is a stack older than the route (`LocalBackendOutdated`); any other non-2xx is
  `LocalBackendRefused` with the body's `message`, else its `error`, never parsed as an AWS error
  type. Change `connector.ts` `localSource` in the same increment as the route's shape.
- **One request per connector.** The answer is a second credential source next to the Sign-In
  minter: a fixed password, over a plaintext connection (`ssl: false`). Its `expiresAt` is the
  latest `Date`, so the shared cache keeps it; a failure is not cached. Plaintext `http:` is
  accepted only in local mode, whose two cases (a loopback host, `local: true`) are the ones auth-js
  `assertSecureTransport` exempts.
- **A branch and a local stack never mix.** Both at once, by any mix of options and variables,
  throw, so a deployment never connects to a local stack whose URL is baked into its bundle. Any
  relay variable counts as a branch. Never pick one silently.
- **The answer holds a password.** No error repeats a response body: `invalidResponse` names only
  the fields, and a refusal quotes only the body's message field.

## Rules

- **Server-only.** Every response is a database password. Never add a browser entry point, and
  never put a token in an error message or a log line.
- **Signing and transport are auth-js's.** AWS requests go through `sendSigned` + `sigV4Scheme`
  from `@aws-amplifygen3/auth-js`; do not build a second signer here. The unit suite mocks
  `sendSigned` at that boundary, since its signing and retries are covered by auth-js's own suite.
  The local stack's route is unsigned, so it is a plain `fetch`, tested against a loopback HTTP
  stub.
- **One token serves many connections.** The relay checks the token only when a connection opens, so
  `credentials()` caches it until `TOKEN_REFRESH_MARGIN_MS` before `expiresAt` and shares one
  in-flight call between concurrent callers. A failed call is never cached.
- **A short token is cached for half its life.** The service can be set to mint tokens far
  shorter than twice the margin, so the margin is `refreshMarginMs`: `TOKEN_REFRESH_MARGIN_MS`, or
  half the lifetime the token had left when it arrived, whichever is shorter, and never negative.
  By the local clock, the cache never serves a token at or past its `expiresAt`; the call that
  mints a token still returns it as it came.
- **The driver configs carry the pool defaults.** `pgConfig()` and `postgresJsOptions()` in
  `src/drivers.ts` set a small `max`, an idle timeout and a connect timeout, because every
  non-production branch of a backend shares one cluster's connection limit. They hand the driver
  a password function, never a string, so each new connection gets a current token.
- **The README recipes are code.** Each one is a file in `examples/src/` (the private
  `@aws-amplifygen3/db-js-examples` package), typechecked against the built package and each
  driver's and ORM's own types by the root `gate:typecheck`. Change a recipe in both places. `examples/`
  is outside the gate's `./packages/core/*` filter, so the gate runs it with its own `pnpm --filter`.
