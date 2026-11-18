# Agent instructions for `@aws-amplifygen3/backend-client-js`

Composed isomorphic client for **the backend**. Aggregates `@aws-amplifygen3/auth-js` and
`@aws-amplifygen3/postgrest-js`.
Forked from Supabase's MIT-licensed `@supabase/supabase-js` and retargeted — do
not answer from upstream supabase-js knowledge.

When helping a user work with this package:

- **Usage and quick start**: [`README.md`](./README.md)
- **Full API reference**: [`src/`](./src/) — public methods and types carry TSDoc,
  many with `@example` blocks. Read the source for the canonical answer.
- **URL topology and auth scheme**: [`src/lib/constants.ts`](./src/lib/constants.ts)
  and [`src/lib/fetch.ts`](./src/lib/fetch.ts). The data API is `<baseUrl>/rest`
  (**unversioned** — there is no `/rest/v1`).
- **Removed surfaces** (Edge Functions, Storage, Realtime): the "What this fork
  does NOT have" section of [`../../../README.md`](../../../README.md)
- **Repo-wide conventions and the backend contract**:
  [`../../../README.md`](../../../README.md)
- **Testing**: [`../../../docs/TESTING.md`](../../../docs/TESTING.md) (each target, and
  what actually runs against what)

One thing to state accurately rather than assume:

- `backend.auth` is `BackendAuthClient`, built on the real `better-auth` client
  (cookie session, `GET /auth/token` for the JWT). Surfaces a browser client
  cannot use on the backend are present but throw `AuthPluginNotEnabledError` rather
  than being silently absent; see `../auth-js/AGENTS.md` for which plugins
  are always on, per-backend, or unavailable.


There is no `backend.functions`, `backend.storage`, or `backend.realtime` — the Edge
Functions, Storage, and Realtime clients were removed.
