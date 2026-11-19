// Contract test for the @aws-amplifygen3/postgrest-js shim: the CJS build must re-export
// the full public surface of the upstream @supabase/postgrest-js query builder,
// and the builder must be usable through the shim.
const assert = require('node:assert')
const postgrestjs = require('@aws-amplifygen3/postgrest-js')

assert(typeof postgrestjs.PostgrestClient === 'function')
assert(typeof postgrestjs.PostgrestQueryBuilder === 'function')
assert(typeof postgrestjs.PostgrestFilterBuilder === 'function')
assert(typeof postgrestjs.PostgrestTransformBuilder === 'function')
assert(typeof postgrestjs.PostgrestBuilder === 'function')
assert(typeof postgrestjs.default === 'object')
assert(typeof postgrestjs.default.PostgrestClient === 'function')
assert(typeof postgrestjs.default.PostgrestQueryBuilder === 'function')
assert(typeof postgrestjs.default.PostgrestFilterBuilder === 'function')
assert(typeof postgrestjs.default.PostgrestTransformBuilder === 'function')
assert(typeof postgrestjs.default.PostgrestBuilder === 'function')
assert(typeof postgrestjs.PostgrestError === 'function')

// A data-API error (a 4xx with a PostgREST JSON error body) must surface its
// fields on the result `error`. NOTE: on the default (non-throwing) path
// upstream returns the parsed error body as-is; `error instanceof PostgrestError`
// holds only on the `.throwOnError()` path. This package does not patch the default path
// to construct an instance: it re-exports upstream unchanged.
const { PostgrestClient } = postgrestjs

async function assertDataApiErrorFieldsSurface() {
  const errorBody = {
    code: 'PGRST301',
    details: 'RLS denied the insert',
    hint: 'Check your policies',
    message: 'permission denied for table t',
  }
  const mock400 = () =>
    Promise.resolve({
      ok: false,
      status: 400,
      statusText: 'Bad Request',
      headers: new Headers(),
      text: async () => JSON.stringify(errorBody),
    })
  const { error } = await new PostgrestClient('https://example.com', { fetch: mock400 })
    .from('t')
    .select()
  assert(error, 'a 4xx must surface an error')
  assert(error.message === errorBody.message, 'message must be preserved')
  assert(error.details === errorBody.details, 'details must be preserved')
  assert(error.hint === errorBody.hint, 'hint must be preserved')
  assert(error.code === errorBody.code, 'code must be preserved')
}

assertDataApiErrorFieldsSurface().catch((err) => {
  console.error(err)
  process.exit(1)
})
