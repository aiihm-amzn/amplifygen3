import { describe } from 'vitest'
import { expect } from 'vitest'
import { test } from 'vitest'
import { vi } from 'vitest'

import { createClient } from '../../src/index'
import { BEARER_REFUSED_ERROR_CODE } from '../../src/lib/fetch'
import { fetchWithAuth } from '../../src/lib/fetch'

const URL = 'https://b.example.com'
const KEY = 'hpk_v1.AAAB'

// A new-format publishable key: a compact JWS whose header names the key form's `kid`.
const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url')
const NEW_FORMAT_KEY = `${b64({ alg: 'HS256', kid: 'amplifygen3-apikey-hmac-v1' })}.${b64({
  'https://amplifygen3.aws/claims/apikey_type': 'publishable',
})}.c2ln`

const okFetch = () => vi.fn().mockResolvedValue(new Response('[]', { status: 200 }))

// Read the result through postgrest-js, as `backend.from(...)` does.
async function selectWith(options: Record<string, unknown>, key = KEY) {
  const fetch = okFetch()
  const client = createClient(URL, key, { global: { fetch }, ...options } as any)
  const result = await client.from('notes').select()
  return { result, fetch }
}

describe('a bearer token the client refuses', () => {
  test('a malformed token is a 401 the caller can read, not a status 0 network error', async () => {
    const { result, fetch } = await selectWith({ webTokenProvider: () => 'not-a-jwt' })
    expect(fetch).not.toHaveBeenCalled()
    expect(result.status).toBe(401)
    expect(result.error?.code).toBe(BEARER_REFUSED_ERROR_CODE)
    expect(result.error?.message).toMatch(/not sent/)
    expect(result.error?.message).toMatch(/not a valid JWT/)
  })

  test("the client's own publishable key as the bearer token says it belongs in apikey", async () => {
    const { result, fetch } = await selectWith({ webTokenProvider: () => KEY })
    expect(fetch).not.toHaveBeenCalled()
    expect(result.status).toBe(401)
    expect(result.error?.code).toBe(BEARER_REFUSED_ERROR_CODE)
    expect(result.error?.message).toMatch(/publishable key/)
    expect(result.error?.message).toMatch(/`apikey`/)
  })

  test('a new-format publishable key as the bearer token is refused the same way', async () => {
    // It is a well-formed JWS, so the JWT parse alone would let it through to a server 401.
    const { result, fetch } = await selectWith({ webTokenProvider: () => NEW_FORMAT_KEY })
    expect(fetch).not.toHaveBeenCalled()
    expect(result.error?.message).toMatch(/publishable key/)
  })

  test('the publishable key in a caller Authorization header (no credentials) is refused', async () => {
    const fetch = okFetch()
    const client = createClient(URL, KEY, {
      global: { fetch, headers: { Authorization: `Bearer ${KEY}` } },
    } as any)
    const result = await client.from('notes').select()
    expect(fetch).not.toHaveBeenCalled()
    expect(result.status).toBe(401)
    expect(result.error?.message).toMatch(/`apikey`/)
  })

  test('any other caller Authorization header keeps the bearer-conflict error', async () => {
    const fetch = okFetch()
    const client = createClient(URL, KEY, {
      global: { fetch, headers: { Authorization: 'Bearer some.other.token' } },
    } as any)
    const result = await client.from('notes').select()
    expect(fetch).not.toHaveBeenCalled()
    expect(result.error?.message).toMatch(/Bearer auth mode sets the `Authorization` header/)
  })

  // `createClient` always installs the session bearer, so the no-credentials path is reached only
  // through `fetchWithAuth` itself.
  describe('with no credentials', () => {
    const refusedOrSent = async (input: string | Request, init?: RequestInit) => {
      const fetch = okFetch()
      const response = await fetchWithAuth(KEY, fetch)(input, init)
      return { response, fetch }
    }

    test('the publishable key in init headers is refused', async () => {
      const { response, fetch } = await refusedOrSent(`${URL}/rest/notes`, {
        headers: { Authorization: `Bearer ${KEY}` },
      })
      expect(fetch).not.toHaveBeenCalled()
      expect(response.status).toBe(401)
      expect((await response.json()).message).toMatch(/`apikey`/)
    })

    test('the publishable key on a Request input is refused', async () => {
      const request = new Request(`${URL}/rest/notes`, {
        headers: { Authorization: `Bearer ${KEY}` },
      })
      const { response, fetch } = await refusedOrSent(request)
      expect(fetch).not.toHaveBeenCalled()
      expect(response.status).toBe(401)
      expect((await response.json()).code).toBe(BEARER_REFUSED_ERROR_CODE)
    })

    test('any other Authorization is sent unchanged', async () => {
      const request = new Request(`${URL}/rest/notes`, {
        headers: { Authorization: 'Bearer some.other.token' },
      })
      const { response, fetch } = await refusedOrSent(request)
      expect(fetch).toHaveBeenCalledOnce()
      expect(response.status).toBe(200)
    })
  })
})
