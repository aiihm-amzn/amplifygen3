import { describe } from 'vitest'
import { expect } from 'vitest'
import { test } from 'vitest'

import { methodOf } from '../../src/lib/sigv4'
import { queryFromRawSearch } from '../../src/lib/sigv4'
import { resolveSignableBody } from '../../src/lib/sigv4'

/**
 * The SigV4 signer must reflect what `fetch(input, init)` actually sends. Because
 * `fetchWithAuth` returns a generic `Fetch`, the method and body can live on a
 * `Request` passed as `input` rather than in `init` — signing only `init` would hash
 * a `GET`/empty payload and produce a signature the gateway rejects. These cover that
 * normalization (the pure helpers, so no AWS signing deps are needed).
 */
describe('sigv4 request normalization', () => {
  describe('methodOf', () => {
    test('uses init.method when present', () => {
      expect(methodOf('https://x/y', { method: 'post' })).toBe('POST')
    })

    test('defaults to GET for a bare string input', () => {
      expect(methodOf('https://x/y', undefined)).toBe('GET')
    })

    test("reads a Request input's method when init omits it", () => {
      const req = new Request('https://x/y', { method: 'DELETE' })
      expect(methodOf(req, undefined)).toBe('DELETE')
    })

    test('init.method overrides a Request input (fetch semantics)', () => {
      const req = new Request('https://x/y', { method: 'DELETE' })
      expect(methodOf(req, { method: 'PUT' })).toBe('PUT')
    })
  })

  describe('resolveSignableBody', () => {
    const decode = (b: string | Uint8Array | undefined) =>
      typeof b === 'string' ? b : b ? new TextDecoder().decode(b) : undefined

    test('uses init.body when present', async () => {
      expect(await resolveSignableBody('https://x/y', { body: '{"a":1}' })).toBe('{"a":1}')
    })

    test('is undefined for a bodyless string request', async () => {
      expect(await resolveSignableBody('https://x/y', undefined)).toBeUndefined()
      expect(await resolveSignableBody('https://x/y', { method: 'GET' })).toBeUndefined()
    })

    test("reads a Request input's body when init omits it", async () => {
      const req = new Request('https://x/y', { method: 'POST', body: '{"hello":"world"}' })
      expect(decode(await resolveSignableBody(req, undefined))).toBe('{"hello":"world"}')
    })

    test('does not consume the original Request body (reads a clone)', async () => {
      const req = new Request('https://x/y', { method: 'POST', body: 'payload' })
      await resolveSignableBody(req, undefined)
      expect(req.bodyUsed).toBe(false)
      // The original is still readable by the actual fetch afterwards.
      expect(await req.text()).toBe('payload')
    })

    test('init.body takes precedence over a Request input body', async () => {
      const req = new Request('https://x/y', { method: 'POST', body: 'from-request' })
      expect(decode(await resolveSignableBody(req, { body: 'from-init' }))).toBe('from-init')
    })

    test('rejects FormData bodies with a clear multipart error', async () => {
      // fetch re-serializes FormData with a fresh
      // boundary so the signed bytes would not match what is sent. It must fail loudly.
      const fd = new FormData()
      fd.append('file', 'contents')
      await expect(resolveSignableBody('https://x/y', { body: fd })).rejects.toThrow(
        /multipart\/FormData/
      )
    })
  })

  describe('queryFromRawSearch', () => {
    test('preserves a literal + (does NOT form-decode it to a space)', () => {
      // The bug this guards: URLSearchParams would decode `+` -> space, so the signer
      // re-encodes it as %20 while fetch sends the raw `+` (canonicalized as %2B),
      // producing a mismatching signature. Parsing the raw search must keep the `+`.
      const url = new URL('https://x/rest/widgets?ts=2020-01-01T00:00:00+00:00')
      expect(queryFromRawSearch(url.search)).toEqual({ ts: '2020-01-01T00:00:00+00:00' })
    })

    test('percent-decodes %XX escapes (SigV4 RFC-3986 semantics)', () => {
      const url = new URL('https://x/rest/widgets?name=a%2Bb&city=New%20York')
      expect(queryFromRawSearch(url.search)).toEqual({ name: 'a+b', city: 'New York' })
    })

    test('preserves repeated keys as arrays (PostgREST filters)', () => {
      const url = new URL('https://x/rest/widgets?and=(a.gt.1)&and=(b.lt.2)&select=*')
      expect(queryFromRawSearch(url.search)).toEqual({
        and: ['(a.gt.1)', '(b.lt.2)'],
        select: '*',
      })
    })

    test('empty / no query yields an empty object', () => {
      expect(queryFromRawSearch('')).toEqual({})
      expect(queryFromRawSearch('?')).toEqual({})
    })
  })
})
