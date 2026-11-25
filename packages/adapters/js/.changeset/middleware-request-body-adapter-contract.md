---
"@aws-amplifygen3/adapter-nextjs": patch
---

Pass the request body to Next.js-compiled middleware (the `{ request }` contract) as bytes instead of a stream. Middleware built for the edge runtime rejects a stream body without `duplex`, which made every POST, PUT or PATCH that reached it return 500.
