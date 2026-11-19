/**
 * Canonical CORS configuration for servers fronting this SDK.
 *
 * Exports the custom headers and methods the SDK sends so a fronting
 * server can allow them and avoid CORS preflight failures. The list is
 * maintained by hand (see `SDK_HEADERS` below): add a header here when the
 * SDK starts sending a new one.
 *
 * @example Basic usage
 * ```typescript
 * import { corsHeaders } from '@aws-amplifygen3/backend-client-js/cors'
 *
 * Deno.serve(async (req) => {
 *   if (req.method === 'OPTIONS') {
 *     return new Response('ok', { headers: corsHeaders })
 *   }
 *
 *   return new Response(
 *     JSON.stringify({ data: 'Hello' }),
 *     { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
 *   )
 * })
 * ```
 *
 * @module cors
 */

/**
 * All custom headers sent by the SDK.
 * These headers need to be included in CORS configuration to prevent preflight failures.
 *
 * Headers:
 * - authorization: Bearer token for authentication
 * - x-client-info: Library version information
 * - apikey: backend publishable key
 * - content-type: Standard HTTP content type
 * - x-retry-count: Retry attempt number sent by the data API client on retried requests
 */
const SDK_HEADERS = [
  'authorization',
  'x-client-info',
  'apikey',
  'content-type',
  'x-retry-count',
].join(', ')

/**
 * All HTTP methods used by the SDK
 */
const SDK_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'].join(', ')

/**
 * Type representing CORS headers as a record of header names to values
 */
export type CorsHeaders = Record<string, string>

/**
 * Default CORS headers.
 *
 * Includes all headers sent by the client libraries and allows all standard HTTP methods.
 * Use this for simple CORS configurations with wildcard origin.
 *
 * @example Basic usage
 * ```typescript
 * import { corsHeaders } from '@aws-amplifygen3/backend-client-js/cors'
 *
 * Deno.serve(async (req) => {
 *   if (req.method === 'OPTIONS') {
 *     return new Response('ok', { headers: corsHeaders })
 *   }
 *
 *   return new Response(
 *     JSON.stringify({ data: 'Hello' }),
 *     { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
 *   )
 * })
 * ```
 */
export const corsHeaders: CorsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': SDK_HEADERS,
  'Access-Control-Allow-Methods': SDK_METHODS,
}
