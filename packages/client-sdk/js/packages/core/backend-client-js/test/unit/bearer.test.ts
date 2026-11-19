import { describe } from 'vitest'
import { expect } from 'vitest'
import { test } from 'vitest'

import { BearerTokenError } from '../../src/lib/bearer'
import { parseBearerToken } from '../../src/lib/bearer'

function b64url(obj: unknown): string {
  return Buffer.from(JSON.stringify(obj), 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=/g, '')
}

describe('parseBearerToken', () => {
  test('decodes header and claims without verifying the signature', () => {
    const token = `${b64url({ alg: 'ES256', kid: 'k1' })}.${b64url({ sub: 'u', iss: 'https://x' })}.sig`
    const { header, claims } = parseBearerToken(token)
    expect(header).toMatchObject({ alg: 'ES256', kid: 'k1' })
    expect(claims).toMatchObject({ sub: 'u', iss: 'https://x' })
  })

  test('throws on a token without three segments', () => {
    expect(() => parseBearerToken('not-a-jwt')).toThrow(BearerTokenError)
    expect(() => parseBearerToken('a.b')).toThrow(/well-formed JWT/)
  })

  test('decodes multi-byte UTF-8 claims', () => {
    const token = `${b64url({ alg: 'ES256' })}.${b64url({ name: 'Zo\u00eb \u65e5\u672c' })}.sig`
    expect(parseBearerToken(token).claims.name).toBe('Zo\u00eb \u65e5\u672c')
  })

  test('throws when a segment has a character outside the base64url alphabet', () => {
    const header = b64url({ alg: 'ES256', kid: 'k1' })
    const token = `${header.slice(0, 4)}!${header.slice(4)}.${b64url({ sub: 'u' })}.sig`
    expect(() => parseBearerToken(token)).toThrow(BearerTokenError)
  })

  test('throws when a segment is not valid JSON', () => {
    const token = `${b64url({ alg: 'none' })}.@@notbase64json@@.sig`
    expect(() => parseBearerToken(token)).toThrow(BearerTokenError)
  })
})
