/**
 * PostgREST data-API client for the backend.
 *
 * This package re-exports the upstream @supabase/postgrest-js query builder verbatim: it
 * is backend-agnostic (the base URL is opaque and only PostgREST resource
 * segments are appended), so there is nothing backend-specific to fork here. This
 * module re-exports that package's public surface unchanged, preserving the
 * historical `@aws-amplifygen3/postgrest-js` entrypoint for existing consumers.
 *
 * The re-exports are enumerated (rather than `export *`) so the generated CJS
 * declaration keeps a normal named+default shape instead of an `export =`
 * assignment, which cannot coexist with a default export.
 *
 * backend-specific composition -- the `/rest` base path and the SigV4/apikey auth
 * scheme -- lives one layer up, in @aws-amplifygen3/backend-client-js.
 */
import { PostgrestBuilder } from '@supabase/postgrest-js'
import { PostgrestClient } from '@supabase/postgrest-js'
import { PostgrestError } from '@supabase/postgrest-js'
import { PostgrestFilterBuilder } from '@supabase/postgrest-js'
import { PostgrestQueryBuilder } from '@supabase/postgrest-js'
import { PostgrestTransformBuilder } from '@supabase/postgrest-js'

export {
  PostgrestClient,
  PostgrestQueryBuilder,
  PostgrestFilterBuilder,
  PostgrestTransformBuilder,
  PostgrestBuilder,
  PostgrestError,
}

export type {
  PostgrestResponse,
  PostgrestResponseFailure,
  PostgrestResponseSuccess,
  PostgrestSingleResponse,
  PostgrestMaybeSingleResponse,
  PostgrestClientOptions,
  UnstableGetResult,
} from '@supabase/postgrest-js'

export default {
  PostgrestClient,
  PostgrestQueryBuilder,
  PostgrestFilterBuilder,
  PostgrestTransformBuilder,
  PostgrestBuilder,
  PostgrestError,
}
