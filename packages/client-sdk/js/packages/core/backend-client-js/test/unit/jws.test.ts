import { describe } from 'vitest'
import { expect } from 'vitest'
import { test } from 'vitest'

import { parseApiKey } from '../../src/lib/apiKey'
import { BearerTokenError } from '../../src/lib/bearer'
import { parseBearerToken } from '../../src/lib/bearer'

const b64url = (o: unknown) => Buffer.from(JSON.stringify(o), 'utf8').toString('base64url')
const rawB64url = (s: string) => Buffer.from(s, 'utf8').toString('base64url')

const HEADER = b64url({ alg: 'HS256', typ: 'JWT', kid: 'amplifygen3-apikey-hmac-v1' })
const CLAIMS = b64url({ 'https://amplifygen3.aws/claims/apikey_type': 'publishable' })
const SIG = b64url('sig')

/**
 * Both parsers decode the same compact JWS segments. Each row pins what each one does with the
 * same input: parseApiKey returns null for anything that is not a new-format key, while
 * parseBearerToken throws a BearerTokenError naming the first problem it hit.
 */
const VECTORS: Array<{
  name: string
  value: string
  apiKey: 'key' | null
  bearer: 'ok' | RegExp
}> = [
  { name: 'well-formed', value: `${HEADER}.${CLAIMS}.${SIG}`, apiKey: 'key', bearer: 'ok' },
  { name: 'empty signature', value: `${HEADER}.${CLAIMS}.`, apiKey: null, bearer: 'ok' },
  { name: 'empty header', value: `.${CLAIMS}.${SIG}`, apiKey: null, bearer: /not valid JSON/ },
  { name: 'empty claims', value: `${HEADER}..${SIG}`, apiKey: null, bearer: /not valid JSON/ },
  { name: 'empty string', value: '', apiKey: null, bearer: /well-formed JWT/ },
  { name: 'two segments', value: `${HEADER}.${CLAIMS}`, apiKey: null, bearer: /well-formed JWT/ },
  {
    name: 'four segments',
    value: `${HEADER}.${CLAIMS}.${SIG}.x`,
    apiKey: null,
    bearer: /well-formed JWT/,
  },
  {
    name: 'header is not JSON',
    value: `${rawB64url('{nope')}.${CLAIMS}.${SIG}`,
    apiKey: null,
    bearer: /not valid JSON/,
  },
  {
    name: 'header outside the base64url alphabet',
    value: `${HEADER}*.${CLAIMS}.${SIG}`,
    apiKey: null,
    bearer: /not valid JSON/,
  },
  {
    name: 'header is a JSON primitive',
    value: `${b64url(123)}.${CLAIMS}.${SIG}`,
    apiKey: null,
    bearer: /not JSON objects/,
  },
  {
    name: 'claims are a JSON array',
    value: `${HEADER}.${b64url(['a'])}.${SIG}`,
    apiKey: null,
    bearer: /not JSON objects/,
  },
  {
    name: 'claims are JSON null',
    value: `${HEADER}.${b64url(null)}.${SIG}`,
    apiKey: null,
    bearer: /not JSON objects/,
  },
]

describe('compact JWS segment decoding, shared by parseApiKey and parseBearerToken', () => {
  test.each(VECTORS)('$name', ({ value, apiKey, bearer }) => {
    if (apiKey === 'key') {
      expect(parseApiKey(value)).toEqual({ apikeyType: 'publishable', iamRoleArn: undefined })
    } else {
      expect(parseApiKey(value)).toBeNull()
    }

    if (bearer === 'ok') {
      expect(parseBearerToken(value).header).toMatchObject({ alg: 'HS256' })
    } else {
      expect(() => parseBearerToken(value)).toThrow(BearerTokenError)
      expect(() => parseBearerToken(value)).toThrow(bearer)
    }
  })
})
