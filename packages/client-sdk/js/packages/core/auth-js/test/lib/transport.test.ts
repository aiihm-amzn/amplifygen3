import { describe } from 'vitest'
import { expect } from 'vitest'
import { test } from 'vitest'

import { parseResponseBody } from '../../src/lib/transport'

function response(body: unknown, status: number): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () =>
      body === undefined ? '' : typeof body === 'string' ? body : JSON.stringify(body),
  } as unknown as Response
}

describe('parseResponseBody', () => {
  test('returns null for an empty body', async () => {
    await expect(parseResponseBody(response(undefined, 200))).resolves.toBeNull()
  })

  test('returns the parsed object for a valid JSON body', async () => {
    await expect(parseResponseBody(response({ a: 1, b: 'two' }, 200))).resolves.toEqual({
      a: 1,
      b: 'two',
    })
  })

  test('returns the raw string for a non-JSON text body', async () => {
    await expect(parseResponseBody(response('not json', 200))).resolves.toBe('not json')
  })
})
