---
"@aws-amplifygen3/adapter-nextjs": patch
---

Pass the request body to middleware. The middleware runtime built its `Request` without the body, so `request.text()`, `request.json()` and `request.arrayBuffer()` returned nothing for a POST, PUT or PATCH request even though the manifest sets `includeBody` for the middleware compute. GET and HEAD requests are unchanged.
