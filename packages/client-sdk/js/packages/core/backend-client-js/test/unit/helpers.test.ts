import { LOCAL_SIGNING_REGION } from '@aws-amplifygen3/auth-js'
import { localPlaceholderCredentialsProvider } from '@aws-amplifygen3/auth-js'
import { describe } from 'vitest'
import { expect } from 'vitest'
import { test } from 'vitest'
import { vi } from 'vitest'

import { DEFAULT_HEADERS } from '../../src/lib/constants'
import { BearerCredentials } from '../../src/lib/fetch'
import { SigV4Credentials } from '../../src/lib/fetch'
import * as helpers from '../../src/lib/helpers'
test('override setting defaults', async () => {
  const DEFAULT_GLOBAL_OPTIONS = {
    headers: DEFAULT_HEADERS,
  }

  const DEFAULT_DB_OPTIONS = {
    schema: 'public',
  }

  const DEFAULT_AUTH_OPTIONS = {
    crossTabSync: true,
  }

  const defaults = {
    db: DEFAULT_DB_OPTIONS,
    auth: DEFAULT_AUTH_OPTIONS,
    global: DEFAULT_GLOBAL_OPTIONS,
  }

  const crossTabSyncOption = false
  const options = {
    auth: {
      crossTabSync: crossTabSyncOption,
    },
  }
  const settings = helpers.applySettingDefaults(options, defaults)
  expect(settings.auth.crossTabSync).toBe(crossTabSyncOption)
  // Existing default properties should not be overwritten
  expect(settings.global.headers).toStrictEqual(DEFAULT_HEADERS)
  // Existing property values should remain constant
  expect(settings.db.schema).toBe(defaults.db.schema)
})

test('applySettingDefaults produces settings with no accessToken property', () => {
  const defaults = {
    db: { schema: 'public' },
    auth: { crossTabSync: true },
    global: { headers: {} },
  }

  const settings = helpers.applySettingDefaults({}, defaults)
  expect(settings).not.toHaveProperty('accessToken')
})

describe('resolveCredentials', () => {

  test('awsCredentialsProvider resolves to SigV4Credentials carrying the provider', () => {
    const provider = vi.fn()
    const creds = helpers.resolveCredentials(
      { awsCredentialsProvider: provider } as any,
      '',
      false,
    )
    expect(creds).toBeInstanceOf(SigV4Credentials)
    expect((creds as SigV4Credentials).provider).toBe(provider)
  })

  test('a local key with no provider resolves to no credentials (bare apikey = anon)', () => {
    // Local `anon` (hpk_v1.local) sends only the `apikey`. No `X-AmplifyGen3-Identity` is fabricated.
    expect(helpers.resolveCredentials({} as any, '', true)).toBeUndefined()
  })

  test('awsCredentialsProvider in local mode signs with the placeholder credentials, never the provider', async () => {
    // A local gateway checks only that a request is signed, so local service code needs no AWS
    // credentials: the same call works against a local and a deployed backend.
    const provider = vi.fn()
    const creds = helpers.resolveCredentials({ awsCredentialsProvider: provider } as any, '', true)
    expect(creds).toBeInstanceOf(SigV4Credentials)
    expect((creds as SigV4Credentials).provider).toBe(localPlaceholderCredentialsProvider)
    expect((creds as SigV4Credentials).region).toBe(LOCAL_SIGNING_REGION)
    await expect((creds as SigV4Credentials).provider()).resolves.toMatchObject({
      accessKeyId: 'LOCALDEVPLACEHOLDER',
    })
    expect(provider).not.toHaveBeenCalled()
  })

  test('no providers outside local mode resolves to no credentials', () => {
    expect(helpers.resolveCredentials({} as any, '', false)).toBeUndefined()
  })

  test('webTokenProvider in local mode resolves to a REQUIRED BearerCredentials (SigV4 unavailable locally)', () => {
    const tokenProvider = () => 'user-jwt'
    const creds = helpers.resolveCredentials({ webTokenProvider: tokenProvider } as any, '', true)
    expect(creds).toBeInstanceOf(BearerCredentials)
    expect((creds as BearerCredentials).tokenProvider).toBe(tokenProvider)
    expect((creds as BearerCredentials).optional).toBe(false)
  })

  test('a session in local mode (no webTokenProvider) resolves to an OPTIONAL BearerCredentials', async () => {
    const sessionTokenProvider = vi.fn().mockResolvedValue('session-jwt')
    const creds = helpers.resolveCredentials({} as any, '', true, { sessionTokenProvider })
    expect(creds).toBeInstanceOf(BearerCredentials)
    expect((creds as BearerCredentials).optional).toBe(true)
    await expect((creds as BearerCredentials).tokenProvider()).resolves.toBe('session-jwt')
  })

  // Build a bare-JWS new-format key with our alg+kid and the given claims (signature is a
  // placeholder; the client never verifies it).
  const makeNewFormatKey = (claims: Record<string, unknown>): string => {
    const b64url = (o: unknown) => Buffer.from(JSON.stringify(o), 'utf8').toString('base64url')
    const header = { alg: 'HS256', typ: 'JWT', kid: 'amplifygen3-apikey-hmac-v1' }
    return `${b64url(header)}.${b64url(claims)}.${b64url('sig')}`
  }
  const SECRET_ARN = 'arn:aws:iam::111122223333:role/AppService'

  test('a new-format secret key is refused, deployed or local, with or without a provider', () => {
    // Secret keys were removed: service_role is the SigV4 signature. A secret key is refused by
    // name rather than sent, so a caller learns what replaced it.
    const secretKey = makeNewFormatKey({
      jti: 'k-1',
      'https://amplifygen3.aws/claims/apikey_type': 'secret',
      iam_role_arn: SECRET_ARN,
      iss: 'https://api.example.com',
      aud: 'https://branch.example.com',
    })
    for (const local of [false, true]) {
      for (const settings of [{}, { awsCredentialsProvider: vi.fn() }]) {
        expect(() => helpers.resolveCredentials(settings as any, secretKey, local)).toThrow(
          /Secret API keys were removed/
        )
      }
    }
  })

  test('a role-less publishable key with no token source stays anon (undefined) outside local mode', () => {
    const pubKey = makeNewFormatKey({
      jti: 'k-2',
      'https://amplifygen3.aws/claims/apikey_type': 'publishable',
      iss: 'https://api.example.com',
      aud: 'https://branch.example.com',
    })
    expect(helpers.resolveCredentials({} as any, pubKey, false)).toBeUndefined()
  })

  test('a role-less publishable key + webTokenProvider resolves to a REQUIRED BearerCredentials (not SigV4)', () => {
    const tokenProvider = () => 'user-jwt'
    const pubKey = makeNewFormatKey({ 'https://amplifygen3.aws/claims/apikey_type': 'publishable' })
    const creds = helpers.resolveCredentials({ webTokenProvider: tokenProvider } as any, pubKey, false)
    expect(creds).toBeInstanceOf(BearerCredentials)
    expect((creds as BearerCredentials).tokenProvider).toBe(tokenProvider)
    expect((creds as BearerCredentials).optional).toBe(false)
  })

  test('a role-less publishable key + a session (no webTokenProvider) resolves to an OPTIONAL BearerCredentials', async () => {
    const sessionTokenProvider = vi.fn().mockResolvedValue('session-jwt')
    const pubKey = makeNewFormatKey({ 'https://amplifygen3.aws/claims/apikey_type': 'publishable' })
    const creds = helpers.resolveCredentials({} as any, pubKey, false, { sessionTokenProvider })
    expect(creds).toBeInstanceOf(BearerCredentials)
    expect((creds as BearerCredentials).optional).toBe(true)
    await expect((creds as BearerCredentials).tokenProvider()).resolves.toBe('session-jwt')
  })

  test('an UNPARSEABLE (legacy) key + a session resolves to an OPTIONAL BearerCredentials (role-less by default)', async () => {
    const sessionTokenProvider = vi.fn().mockResolvedValue('session-jwt')
    const creds = helpers.resolveCredentials({} as any, 'hpk_v1.legacy', false, { sessionTokenProvider })
    expect(creds).toBeInstanceOf(BearerCredentials)
    expect((creds as BearerCredentials).optional).toBe(true)
  })

})

// A publishable key that still carries an `iam_role_arn` (the retired `iam` identity federation) is
// an ordinary publishable key: end users are bearer-only, so its role is ignored.
describe('resolveCredentials — legacy iam publishable key (bearer, role ignored)', () => {
  const b64url = (o: unknown) => Buffer.from(JSON.stringify(o), 'utf8').toString('base64url')
  const KEY_ARN = 'arn:aws:iam::111122223333:role/AuthedUser'
  const iamPubKey = `${b64url({ alg: 'HS256', typ: 'JWT', kid: 'amplifygen3-apikey-hmac-v1' })}.${b64url(
    { 'https://amplifygen3.aws/claims/apikey_type': 'publishable', iam_role_arn: KEY_ARN }
  )}.${b64url('sig')}`

  test('+ webTokenProvider resolves to a REQUIRED BearerCredentials, not SigV4', () => {
    const tokenProvider = () => 'jwt'
    const creds = helpers.resolveCredentials({ webTokenProvider: tokenProvider } as any, iamPubKey, false)
    expect(creds).toBeInstanceOf(BearerCredentials)
    expect((creds as BearerCredentials).tokenProvider).toBe(tokenProvider)
    expect((creds as BearerCredentials).optional).toBe(false)
  })

  test('+ a session (no webTokenProvider) resolves to an OPTIONAL BearerCredentials', async () => {
    const sessionTokenProvider = vi.fn().mockResolvedValue('session-jwt')
    const creds = helpers.resolveCredentials({} as any, iamPubKey, false, { sessionTokenProvider })
    expect(creds).toBeInstanceOf(BearerCredentials)
    expect((creds as BearerCredentials).optional).toBe(true)
  })

  test('with no token source is anon (undefined)', () => {
    expect(helpers.resolveCredentials({} as any, iamPubKey, false)).toBeUndefined()
  })
})

describe('isLoopbackHost', () => {
  test.each([
    'localhost',
    'app.localhost',
    '127.0.0.1',
    '127.5.6.7',
    '::1',
    '0.0.0.0',
    'LOCALHOST',
  ])('%s is loopback', (h) => {
    expect(helpers.isLoopbackHost(h)).toBe(true)
  })

  test.each(['backend.example.com', '10.0.0.1', 'localhost.evil.com', '128.0.0.1', 'my-alias'])(
    '%s is NOT loopback',
    (h) => {
      expect(helpers.isLoopbackHost(h)).toBe(false)
    }
  )
})

describe('validateBackendUrl', () => {
  test.each([
    'https://backend.example.com',
    'http://localhost:5431',
    'http://app.localhost:5431',
    'http://127.0.0.1:5431',
    'http://[::1]:5431',
    'http://0.0.0.0:5431',
  ])('accepts %s', (u) => {
    expect(() => helpers.validateBackendUrl(u)).not.toThrow()
  })

  test.each(['http://backend.example.com', 'HTTP://10.0.0.1', 'http://localhost.evil.com'])(
    'rejects plaintext %s',
    (u) => {
      expect(() => helpers.validateBackendUrl(u)).toThrow(
        /Invalid backendUrl: plaintext http:\/\/ to non-loopback host/
      )
    }
  )

  test('`local: true` permits plaintext to an aliased local host; `local: false` does not', () => {
    expect(() => helpers.validateBackendUrl('http://my-local-alias:5431', true)).not.toThrow()
    expect(() => helpers.validateBackendUrl('http://my-local-alias:5431', false)).toThrow(
      /plaintext http:\/\//
    )
  })
})

describe('validateAuthProviders', () => {
  test('neither provider is allowed (key-derived flow)', () => {
    expect(() => helpers.validateAuthProviders({})).not.toThrow()
  })

  test('either provider alone is allowed', () => {
    expect(() => helpers.validateAuthProviders({ webTokenProvider: () => 'jwt' })).not.toThrow()
    expect(() => helpers.validateAuthProviders({ awsCredentialsProvider: vi.fn() })).not.toThrow()
  })

  test('both providers together are forbidden', () => {
    expect(() =>
      helpers.validateAuthProviders({ webTokenProvider: () => 'jwt', awsCredentialsProvider: vi.fn() })
    ).toThrow(/cannot be used together/)
  })
})
