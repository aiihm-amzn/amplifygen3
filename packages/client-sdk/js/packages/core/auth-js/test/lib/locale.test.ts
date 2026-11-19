import { describe } from 'vitest'
import { expect } from 'vitest'
import { test } from 'vitest'
import { vi } from 'vitest'

import { LOCALE_HEADER } from '../../src/lib/locale'
import { withDefaultLocale } from '../../src/lib/locale'
import { withoutConfiguredLocale } from '../../src/lib/locale'

/** A fetch that records the locale header of each request it is handed. */
function recording() {
  const seen: Array<string | null> = []
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined))
    seen.push(headers.get(LOCALE_HEADER))
    return new Response('{}')
  })
  return { seen, fetch: fetch as unknown as typeof globalThis.fetch }
}

describe('withDefaultLocale', () => {
  test('adds the locale to a request that names none, under any init shape', async () => {
    const { seen, fetch } = recording()
    const send = withDefaultLocale(fetch, 'es')
    await send('https://b.example/auth/x')
    await send('https://b.example/auth/x', { headers: new Headers({ apikey: 'k' }) })
    await send('https://b.example/auth/x', { headers: [['apikey', 'k']] })
    await send(new Request('https://b.example/auth/x', { headers: { apikey: 'k' } }))
    expect(seen).toEqual(['es', 'es', 'es', 'es'])
  })

  test('a request that names a language keeps it, in any letter case, Request input included', async () => {
    const { seen, fetch } = recording()
    const send = withDefaultLocale(fetch, 'es')
    await send('https://b.example/auth/x', { headers: { 'x-amplifygen3-locale': 'zh' } })
    await send('https://b.example/auth/x', { headers: [['X-AMPLIFYGEN3-LOCALE', 'ja']] })
    await send(new Request('https://b.example/auth/x', { headers: { [LOCALE_HEADER]: 'pt-BR' } }))
    expect(seen).toEqual(['zh', 'ja', 'pt-BR'])
  })

  test('an empty per-call value names no language, so the configured one is sent', async () => {
    const { seen, fetch } = recording()
    await withDefaultLocale(fetch, 'es')('https://b.example/auth/x', { headers: { [LOCALE_HEADER]: '' } })
    expect(seen).toEqual(['es'])
  })

  test('keeps the rest of the request: method, body and other headers', async () => {
    const fetch = vi.fn(async () => new Response('{}'))
    await withDefaultLocale(fetch as unknown as typeof globalThis.fetch, 'es')('https://b.example/auth/x', {
      method: 'POST',
      body: '{"a":1}',
      headers: { apikey: 'k' },
    })
    const init = (fetch.mock.calls[0] as unknown as [string, RequestInit])[1]
    expect(init.method).toBe('POST')
    expect(init.body).toBe('{"a":1}')
    expect(new Headers(init.headers).get('apikey')).toBe('k')
  })

  test('unset, the fetch is returned unchanged; a non-tag throws', () => {
    const { fetch } = recording()
    expect(withDefaultLocale(fetch, undefined)).toBe(fetch)
    expect(() => withDefaultLocale(fetch, 'es_MX')).toThrow(TypeError)
  })
})

describe('withoutConfiguredLocale', () => {
  test('drops every spelling of the header when a locale is set, and nothing otherwise', () => {
    const headers = { apikey: 'k', 'x-amplifygen3-locale': 'es', 'X-AMPLIFYGEN3-LOCALE': 'zh' }
    expect(withoutConfiguredLocale(headers, 'ja')).toEqual({ apikey: 'k' })
    expect(withoutConfiguredLocale(headers, undefined)).toBe(headers)
  })
})
