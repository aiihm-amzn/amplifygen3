/**
 * Reads a fetch response body: parsed JSON, the raw string when the body is not
 * JSON, or `null` when the body is empty. The error-status mapping is left to the
 * caller, since the auth and admin routes expose different error shapes.
 *
 * Used by the SigV4-signed `/server` admin path, which cannot go through the
 * better-auth client: those routes are authorized as `service_role` by the SigV4
 * signature ({@link sendSigned}), not by a BetterAuth session cookie. Every
 * cookie-session request instead goes through the upstream better-auth client (see
 * `lib/better-auth-client.ts`), which owns its own parsing.
 */
export async function parseResponseBody(response: Response): Promise<unknown> {
  const raw = await response.text()
  if (!raw) {
    return null
  }
  try {
    return JSON.parse(raw)
  } catch {
    return raw
  }
}
