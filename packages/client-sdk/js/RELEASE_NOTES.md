# JavaScript SDK release notes

## Unreleased

### Retry eligibility for writes

For both plain-fetch (anonymous/bearer) and SigV4 data requests, a `Retry-After`
header on a `502` or `504` response no longer authorizes resending a write
(POST/PATCH/DELETE). The original response is returned instead. A write may
still be retried on a `503` with a present `Retry-After` header, under the
backend gateway's marker contract for a request that did not commit.
Header presence controls eligibility; an empty or invalid `503` marker still
qualifies, with the transport's backoff determining the wait.
GET/HEAD retries on `502`/`503`/`504`, and retries on `429` for any method, remain eligible.

### Long server hints on plain fetch

For plain-fetch data requests, a readable `Retry-After` hint **over 20 seconds**
now returns the original response without waiting or resending. The hint is
not clamped. Exactly 20 seconds is allowed; shorter hints retain jittered
backoff as a minimum. Numeric and HTTP-date hints use the same ceiling.

SigV4 retains Smithy's own parser and bounded waiting policy, which can retry
for a hint over 20 seconds. The plain-fetch ceiling does not apply to SigV4.

### Shared parser export

`@aws-amplifygen3/auth-js` intentionally exports `parseRetryAfter` so
`backend-client-js` can reuse the parser through the public package entry point
rather than importing private source files. It is shared by auth error metadata
and plain-fetch data retries; SigV4 still uses Smithy's parser.
