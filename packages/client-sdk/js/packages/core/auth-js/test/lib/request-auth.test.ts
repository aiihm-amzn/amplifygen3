import { afterEach } from 'vitest'
import { beforeEach } from 'vitest'
import { describe } from 'vitest'
import { expect } from 'vitest'
import { test } from 'vitest'
import { vi } from 'vitest'

import { type SignableRequest } from '../../src/lib/request-auth'
import { sigV4Scheme } from '../../src/lib/request-auth'
import type { AwsCredentialsProvider } from '../../src/lib/types'

/**
 * Golden SigV4 vectors for `sigV4Scheme`: fixed credentials, region, clock and request, so any
 * change to the hash or signer that alters a signature fails here rather than at the gateway.
 * The bodies cover each path the SHA-256 takes: a UTF-8 string, a string with multi-byte
 * characters, raw bytes, and no body.
 */
const CREDS: AwsCredentialsProvider = async () => ({
  accessKeyId: 'AKIDEXAMPLE',
  secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
  sessionToken: 'FQoDYXdzEXAMPLEsessiontoken',
})

const CREDENTIAL_SCOPE = 'Credential=AKIDEXAMPLE/20260102/us-east-2/amplifygen3/aws4_request'
const SIGNED_HEADERS =
  'SignedHeaders=apikey;host;x-amz-content-sha256;x-amz-date;x-amz-security-token'

const request = (method: string, body: unknown): SignableRequest => ({
  method,
  protocol: 'https:',
  hostname: 'b.example.com',
  path: '/rest/my%20table',
  query: { select: '*' },
  headers: { host: 'b.example.com', apikey: 'hpk_v1.example' },
  body,
})

const VECTORS: Array<
  [name: string, method: string, body: unknown, contentSha256: string, signature: string]
> = [
  [
    'JSON string body',
    'POST',
    JSON.stringify({ name: 'ada', tags: ['a', 'b'] }),
    '920a51499375e35717659603f5ce7bdeb9753af91e50fbd80f8a786a884f05f9',
    'db32e4bf9cba7d31e93e7b42560ff8ff3b0db86778549ef657f6f8c193df55bb',
  ],
  [
    'non-ASCII string body',
    'POST',
    JSON.stringify({ note: 'café \u{1F600} 中' }),
    'c623edb2b79e8116f6c20d946f0b829d676b919a39aa9ea9c50cd26f2f05a6c3',
    '8646b63580a035a090496c604c85fae153c47e8c60d20a5582d68fd0356b6d7f',
  ],
  [
    'binary body',
    'POST',
    new Uint8Array([0, 1, 2, 127, 128, 254, 255]),
    '7bb6463b30f9e301fed333cdf8960ca9497b602ccd8eeb46ae42693fdea15a4d',
    '23b3d16645f2a07bbd97cb9579de0c4b0c6effe631cc9977f475d00c6ebfd62d',
  ],
  [
    'GET with no body',
    'GET',
    undefined,
    'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    '1c5a1a459a452d78515273f0cbe9600ba70c8fd92c333d6f117b0ad8daf7495a',
  ],
]

describe('sigV4Scheme golden vectors', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-01-02T03:04:05.000Z'))
  })
  afterEach(() => vi.useRealTimers())

  test.each(VECTORS)('%s', async (_name, method, body, contentSha256, signature) => {
    const apply = await sigV4Scheme({ credentialsProvider: CREDS, region: 'us-east-2' })()
    const signed = await apply(request(method, body))
    expect(signed.headers['x-amz-content-sha256']).toBe(contentSha256)
    expect(signed.headers['authorization']).toBe(
      `AWS4-HMAC-SHA256 ${CREDENTIAL_SCOPE}, ${SIGNED_HEADERS}, Signature=${signature}`
    )
  })
})
