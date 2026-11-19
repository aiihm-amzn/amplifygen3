// Signing, retry and transport belong to auth-js's `sendSigned` (covered by its own suite), so
// it is replaced here and the tests assert what db-js hands it and does with its response. The
// local development stack's route is unsigned plain `fetch`, so a loopback HTTP stub answers it.
import type { IncomingHttpHeaders } from 'node:http'
import type { Server } from 'node:http'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { inspect } from 'node:util'

import { afterAll } from 'vitest'
import { afterEach } from 'vitest'
import { beforeEach } from 'vitest'
import { describe } from 'vitest'
import { expect } from 'vitest'
import { it } from 'vitest'
import { type MockedFunction } from 'vitest'
import { vi } from 'vitest'
vi.mock('@aws-amplifygen3/auth-js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@aws-amplifygen3/auth-js')>()
  return { ...actual, sendSigned: vi.fn(), sigV4Scheme: vi.fn(actual.sigV4Scheme) }
})

import type { SendSignedOptions } from '@aws-amplifygen3/auth-js'
import { sendSigned } from '@aws-amplifygen3/auth-js'
import { sigV4Scheme } from '@aws-amplifygen3/auth-js'

import { BACKEND_BRANCH_ARN_ENV } from '../src'
import { BACKEND_URL_ENV } from '../src'
import { createDatabaseConnector } from '../src'
import { DatabaseConnectorError } from '../src'
import { DatabaseConnectorOptions } from '../src'
import { TOKEN_REFRESH_MARGIN_MS } from '../src'

const sendSignedMock = sendSigned as MockedFunction<typeof sendSigned>
const sigV4SchemeMock = sigV4Scheme as MockedFunction<typeof sigV4Scheme>

const ARN = 'arn:aws:amplifygen3:us-east-1:123456789012:app/todo/environment/main/branch/feature-a'
const T0 = Date.UTC(2026, 9, 7, 12, 0, 0)
/** A Sign-In access token's lifetime, in seconds. */
const LIFETIME_S = 3600
/** Where {@link RELAY_ENV} sends the Sign-In call. */
const SIGNIN_TOKEN_URL = 'https://signin.us-east-1.example.com/v1/token'

const staticCredentials = async () => ({
  accessKeyId: 'AKIDEXAMPLE',
  secretAccessKey: 'secret',
  sessionToken: 'session',
})

function jsonResponse(status: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  })
}

/** A connector whose signed sends answer from `respond`, on a settable clock. */
function harness(
  respond: (call: number) => Response | Promise<Response>,
  overrides: Partial<DatabaseConnectorOptions> = {}
) {
  let clock = T0
  let calls = 0
  sendSignedMock.mockImplementation(async () => ({ response: await respond(++calls), attempts: 1 }))
  const connector = createDatabaseConnector({
    branchArn: ARN,
    awsCredentialsProvider: staticCredentials,
    now: () => clock,
    ...overrides,
  })
  return {
    connector,
    advance: (ms: number) => {
      clock += ms
    },
    now: () => clock,
  }
}

function lastSend(): SendSignedOptions {
  return sendSignedMock.mock.calls[sendSignedMock.mock.calls.length - 1][0]
}

const savedEnv = { ...process.env }

/** The relay connection plus both Sign-In overrides, as a preproduction stage injects them. */
const RELAY_ENV = {
  AMPLIFY_DATABASE_HOST: 'br-1a2b3c4d.shard-1.db.us-east-1.example.com',
  AMPLIFY_DATABASE_PORT: '5432',
  AMPLIFY_DATABASE_NAME: 'br-1a2b3c4d',
  AMPLIFY_DATABASE_SIGNIN_RESOURCE: 'relay.example.com',
  AMPLIFY_DATABASE_SIGNIN_ENDPOINT: 'https://signin.us-east-1.example.com/',
}

/** {@link RELAY_ENV} without the Sign-In overrides, as a production stage injects it. */
const NO_SIGNIN_OVERRIDES = {
  AMPLIFY_DATABASE_SIGNIN_RESOURCE: undefined,
  AMPLIFY_DATABASE_SIGNIN_ENDPOINT: undefined,
}

/** The relay variables, describing the branch {@link ARN} (or `arn`) names. */
function setRelayEnv(
  overrides: Partial<Record<keyof typeof RELAY_ENV, string | undefined>> = {},
  arn = ARN
) {
  process.env[BACKEND_BRANCH_ARN_ENV] = arn
  for (const [name, value] of Object.entries({ ...RELAY_ENV, ...overrides })) {
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
}

function signInBody(token: string, expiresInS = LIFETIME_S) {
  return { access_token: token, expires_in: expiresInS, token_type: 'Bearer' }
}

const LOCAL_PASSWORD = 's3cret-pw'

/** What a local development stack's database connection route answers. */
const LOCAL_CONNECTION = {
  port: 54322,
  user: 'amplify_admin',
  database: 'app',
  password: LOCAL_PASSWORD,
}

const stubs: Server[] = []

/**
 * A local development stack's gateway on a loopback port, answering each request with what
 * `respond` returns (a string body as text, anything else as JSON) and recording the request.
 */
async function localStack(
  respond: (call: number) => { status: number; body: unknown } = () => ({
    status: 200,
    body: LOCAL_CONNECTION,
  })
) {
  const requests: { method?: string; url?: string; headers: IncomingHttpHeaders }[] = []
  const server = createServer((req, res) => {
    requests.push({ method: req.method, url: req.url, headers: req.headers })
    const { status, body } = respond(requests.length)
    const text = typeof body === 'string'
    res.writeHead(status, { 'content-type': text ? 'text/plain' : 'application/json' })
    res.end(text ? body : JSON.stringify(body))
  })
  stubs.push(server)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, requests }
}

/**
 * A local stack's gateway that accepts every request and never finishes answering: with `status`,
 * it sends the headers and part of a body first.
 */
async function silentStack(status?: number) {
  const server = createServer((_req, res) => {
    if (status === undefined) return
    res.writeHead(status, { 'content-type': 'application/json' })
    res.write('{"port":')
  })
  stubs.push(server)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}

/** What `credentials()` rejects with for the local stack at `backendUrl`. */
async function localRejection(backendUrl: string): Promise<DatabaseConnectorError> {
  const err: unknown = await createDatabaseConnector({ backendUrl })
    .credentials()
    .then(
      () => undefined,
      (e: unknown) => e
    )
  expect(err).toBeInstanceOf(DatabaseConnectorError)
  return err as DatabaseConnectorError
}

/** {@link localRejection} for a stack that answers with `status` and `body`. */
async function localAnswerRejection(status: number, body: unknown) {
  return localRejection((await localStack(() => ({ status, body }))).url)
}

/** A `fetch` that answers the database connection route with {@link LOCAL_CONNECTION}. */
function localFetch() {
  return vi.fn<typeof fetch>(async () => jsonResponse(200, LOCAL_CONNECTION))
}

beforeEach(() => {
  sendSignedMock.mockReset()
  sigV4SchemeMock.mockClear()
  delete process.env[BACKEND_BRANCH_ARN_ENV]
  delete process.env[BACKEND_URL_ENV]
  delete process.env.AWS_REGION
  for (const name of Object.keys(RELAY_ENV)) delete process.env[name]
})

afterEach(async () => {
  await Promise.all(
    stubs.splice(0).map(
      (server) =>
        new Promise((resolve) => {
          server.closeAllConnections()
          server.close(resolve)
        })
    )
  )
})

afterAll(() => {
  process.env = savedEnv
})

describe('createDatabaseConnector', () => {
  beforeEach(() => setRelayEnv())

  it('sends a SigV4-signed Sign-In call through the fetch passed', async () => {
    const fetch = vi.fn() as unknown as typeof globalThis.fetch
    const h = harness(() => jsonResponse(200, signInBody('ASOA-tok-1')), { fetch })

    const creds = await h.connector.credentials()

    expect(Object.isFrozen(creds)).toBe(true)
    const send = lastSend()
    expect(send.input).toBe(SIGNIN_TOKEN_URL)
    expect(send.headers.get('accept')).toBe('application/json')
    expect(send.fetch).toBe(fetch)
    expect(sigV4SchemeMock).toHaveBeenCalledWith({
      credentialsProvider: staticCredentials,
      region: 'us-east-1',
      service: 'signin',
    })
    expect(send.authScheme).toBe(sigV4SchemeMock.mock.results[0].value)
  })

  it('serves one token to every caller until it nears expiry, then mints a new one', async () => {
    const h = harness((call) => jsonResponse(200, signInBody(`ASOA-tok-${call}`)))

    expect((await h.connector.credentials()).password).toBe('ASOA-tok-1')
    h.advance(LIFETIME_S * 1000 - TOKEN_REFRESH_MARGIN_MS - 1)
    expect((await h.connector.credentials()).password).toBe('ASOA-tok-1')
    expect(sendSignedMock).toHaveBeenCalledTimes(1)

    h.advance(1)
    expect((await h.connector.credentials()).password).toBe('ASOA-tok-2')
    expect(sendSignedMock).toHaveBeenCalledTimes(2)
  })

  // A token far shorter than twice the margin is served for half its life instead, so it is still
  // cached.
  it.each<[string, number, number]>([
    ['a 120 s token is served until the margin, which is also half its life', 120, 60_000],
    ['a 60 s token is served for 30 s, not zero', 60, 30_000],
    ['a 4 s token is served for 2 s', 4, 2_000],
    ['a 1 s token is served for 500 ms', 1, 500],
  ])('%s', async (_label, lifetimeS, servedForMs) => {
    const h = harness((call) => jsonResponse(200, signInBody(`ASOA-tok-${call}`, lifetimeS)))

    expect((await h.connector.credentials()).password).toBe('ASOA-tok-1')
    h.advance(servedForMs - 1)
    expect((await h.connector.credentials()).password).toBe('ASOA-tok-1')
    expect(sendSignedMock).toHaveBeenCalledTimes(1)

    h.advance(1)
    expect((await h.connector.credentials()).password).toBe('ASOA-tok-2')
    expect(sendSignedMock).toHaveBeenCalledTimes(2)
  })

  it('measures a token from when it was asked for, and serves it by what is left on arrival', async () => {
    const h = harness((call) => {
      // The response takes 1 s, so a 4 s token has 3 s left on arrival and is served for 1.5 s.
      h.advance(1_000)
      return jsonResponse(200, signInBody(`ASOA-tok-${call}`, 4))
    })

    const first = await h.connector.credentials()
    expect(first.expiresAt).toEqual(new Date(T0 + 4_000))
    h.advance(1_499)
    expect((await h.connector.credentials()).password).toBe('ASOA-tok-1')
    h.advance(1)
    expect((await h.connector.credentials()).password).toBe('ASOA-tok-2')
  })

  it.each([1, 2, 4, 30, 60, 119, 120, 121, 900, 3600])(
    'never serves a cached %i s token at or past its expiry',
    async (lifetimeS) => {
      const h = harness((call) => jsonResponse(200, signInBody(`ASOA-tok-${call}`, lifetimeS)))
      const step = Math.max(1, Math.floor((lifetimeS * 1000) / 200))

      for (let elapsed = 0; elapsed <= 3 * lifetimeS * 1000; elapsed += step) {
        const creds = await h.connector.credentials()
        expect(h.now()).toBeLessThan(creds.expiresAt.getTime())
        h.advance(step)
      }
    }
  )

  it('does not cache a token that expired before it arrived', async () => {
    const h = harness((call) => {
      // The response takes 5 s, longer than the token's 4 s life.
      h.advance(5_000)
      return jsonResponse(200, signInBody(`ASOA-tok-${call}`, 4))
    })

    expect((await h.connector.credentials()).password).toBe('ASOA-tok-1')
    expect((await h.connector.credentials()).password).toBe('ASOA-tok-2')
    expect(sendSignedMock).toHaveBeenCalledTimes(2)
  })

  it('shares one call among concurrent callers', async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    const h = harness(async () => {
      await gate
      return jsonResponse(200, signInBody('ASOA-tok-1'))
    })

    const pending = Array.from({ length: 10 }, () => h.connector.credentials())
    release()
    const all = await Promise.all(pending)

    expect(new Set(all.map((c) => c.password))).toEqual(new Set(['ASOA-tok-1']))
    expect(sendSignedMock).toHaveBeenCalledTimes(1)
  })

  it('does not cache a failure: the next call tries again', async () => {
    const h = harness((call) =>
      call === 1
        ? jsonResponse(403, { message: 'denied' }, { 'x-amzn-errortype': 'AccessDeniedException' })
        : jsonResponse(200, signInBody('ASOA-tok-2'))
    )

    const err = await h.connector.credentials().catch((e) => e)
    expect(err).toBeInstanceOf(DatabaseConnectorError)
    expect(err.errorType).toBe('AccessDeniedException')

    expect((await h.connector.credentials()).password).toBe('ASOA-tok-2')
  })

  it.each<[string, Record<string, string>, object, string]>([
    [
      'a header with a namespace and a suffix',
      { 'x-amzn-errortype': 'com.amazonaws.signin#ValidationException:http://example.com/' },
      {},
      'ValidationException',
    ],
    [
      'a body __type when the header is absent',
      {},
      { __type: 'com.amazonaws.signin#ThrottlingException:http://internal/' },
      'ThrottlingException',
    ],
    [
      'a body code when the header is absent',
      {},
      { code: 'InternalServerException' },
      'InternalServerException',
    ],
  ])('reads the error type from %s', async (_label, headers, body, expected) => {
    const h = harness(() => jsonResponse(400, body, headers))

    const err = await h.connector.credentials().catch((e) => e)

    expect(err.errorType).toBe(expected)
  })

  it('carries the response request id, and ends the message with it', async () => {
    const h = harness(() =>
      jsonResponse(
        403,
        { message: 'denied' },
        { 'x-amzn-errortype': 'AccessDeniedException', 'x-amzn-requestid': 'req-7f3c' }
      )
    )

    const err = await h.connector.credentials().catch((e) => e)

    expect(err.requestId).toBe('req-7f3c')
    expect(err.message).toMatch(/: denied .* \(request id: req-7f3c\)$/)
  })

  it.each<[string, Record<string, string>]>([
    ['no request id header', {}],
    ['an empty request id header', { 'x-amzn-requestid': '' }],
  ])('leaves requestId unset for a response with %s', async (_label, headers) => {
    const h = harness(() =>
      jsonResponse(403, {}, { 'x-amzn-errortype': 'AccessDeniedException', ...headers })
    )

    const err = await h.connector.credentials().catch((e) => e)

    expect(err.requestId).toBeUndefined()
    expect(err.message).not.toContain('request id')
  })

  it('reports an error with no type header or JSON body by its status', async () => {
    const h = harness(() => new Response('upstream timeout', { status: 504 }))

    const err = await h.connector.credentials().catch((e) => e)

    expect(err.errorType).toBe('UnknownError')
    expect(err.status).toBe(504)
  })

  it('wraps a failure that produced no response, keeping the original as the cause', async () => {
    const h = harness(() => jsonResponse(200, signInBody('ASOA-tok-2')))
    const transport = new TypeError('fetch failed')
    sendSignedMock.mockRejectedValueOnce(transport)

    const err = await h.connector.credentials().catch((e) => e)

    expect(err).toBeInstanceOf(DatabaseConnectorError)
    expect(err.errorType).toBe('RequestFailed')
    expect(err.status).toBe(0)
    expect(err.requestId).toBeUndefined()
    expect(err.cause).toBe(transport)
    expect((await h.connector.credentials()).password).toBe('ASOA-tok-2')
  })

  it('rejects a 2xx body that is not a token, with its request id', async () => {
    const h = harness(() =>
      jsonResponse(200, { access_token: 'ASOA-tok-1' }, { 'x-amzn-requestid': 'req-7f3c' })
    )

    const err = await h.connector.credentials().catch((e) => e)

    expect(err).toBeInstanceOf(DatabaseConnectorError)
    expect(err.errorType).toBe('InvalidResponse')
    expect(err.status).toBe(200)
    expect(err.requestId).toBe('req-7f3c')
    expect(err.message).toMatch(/ \(request id: req-7f3c\)$/)
    expect(err.message).not.toContain('ASOA-tok-1')
  })

  it.each([
    ['another service', ARN.replace(':amplifygen3:', ':rds:')],
    ['an app rather than a branch', 'arn:aws:amplifygen3:us-east-1:123456789012:app/todo'],
    ['no region', ARN.replace(':us-east-1:', '::')],
    ['not an ARN', 'br-1a2b3c4d'],
    [
      'a backend branch',
      'arn:aws:amplifygen3:us-east-1:123456789012:app/todo/environment/main/backend-branch/br-1a2b3c4d_main',
    ],
  ])('rejects an ARN naming %s', (_label, arn) => {
    expect(() => harness(() => jsonResponse(200, {}), { branchArn: arn })).toThrow(
      /needs a branch ARN/
    )
  })

  it('refuses a branch with no relay connection, and calls nothing', () => {
    setRelayEnv({
      AMPLIFY_DATABASE_HOST: undefined,
      AMPLIFY_DATABASE_PORT: undefined,
      AMPLIFY_DATABASE_NAME: undefined,
      ...NO_SIGNIN_OVERRIDES,
    })

    expect(() => harness(() => jsonResponse(200, signInBody('ASOA-tok-1')))).toThrow(
      /needs AMPLIFY_DATABASE_HOST, AMPLIFY_DATABASE_PORT, AMPLIFY_DATABASE_NAME, .*none is set\. It no longer connects directly with an RDS IAM token\.$/
    )
    expect(sendSignedMock).not.toHaveBeenCalled()
  })
})

describe('the branch ARN from the environment', () => {
  it(`reads ${BACKEND_BRANCH_ARN_ENV} when no ARN is passed`, async () => {
    setRelayEnv({}, ` ${ARN} `)
    sendSignedMock.mockResolvedValue({
      response: jsonResponse(200, signInBody('ASOA-tok-1')),
      attempts: 1,
    })

    const creds = await createDatabaseConnector({
      awsCredentialsProvider: staticCredentials,
    }).credentials()

    expect(creds.host).toBe(RELAY_ENV.AMPLIFY_DATABASE_HOST)
  })

  it('takes the deprecated backendBranchArn option, with branchArn winning over it', async () => {
    setRelayEnv()
    const other = ARN.replace('feature-a', 'preview')
    const h = harness(() => jsonResponse(200, signInBody('ASOA-tok-1')), {
      branchArn: undefined,
      backendBranchArn: ARN,
    })
    expect((await h.connector.credentials()).host).toBe(RELAY_ENV.AMPLIFY_DATABASE_HOST)

    const both = harness(() => jsonResponse(200, signInBody('ASOA-tok-1')), {
      backendBranchArn: other,
    })
    expect((await both.connector.credentials()).host).toBe(RELAY_ENV.AMPLIFY_DATABASE_HOST)
  })

  it('names the variable when neither is set, or the ARN passed is blank', () => {
    expect(() => createDatabaseConnector()).toThrow(new RegExp(BACKEND_BRANCH_ARN_ENV))
    expect(() => createDatabaseConnector({ branchArn: ' ' })).toThrow(/branchArn/)
  })
})

describe('through the Postgres relay', () => {
  it('mints a Sign-In access token for the relay and connects to the relay host', async () => {
    setRelayEnv()
    const h = harness(() => jsonResponse(200, signInBody('ASOA-tok-1')))

    const creds = await h.connector.credentials()

    expect(creds).toEqual({
      host: RELAY_ENV.AMPLIFY_DATABASE_HOST,
      port: 5432,
      user: 'amplify_admin',
      database: 'br-1a2b3c4d',
      password: 'ASOA-tok-1',
      expiresAt: new Date(T0 + 3600 * 1000),
    })
    const send = lastSend()
    expect(send.input).toBe('https://signin.us-east-1.example.com/v1/token')
    expect(send.init?.method).toBe('POST')
    expect(JSON.parse(String(send.init?.body))).toEqual({
      grant_type: 'client_credentials',
      resource: 'relay.example.com',
    })
    expect(send.headers.get('content-type')).toBe('application/json')
    expect(sigV4SchemeMock).toHaveBeenCalledWith(
      expect.objectContaining({ region: 'us-east-1', service: 'signin' })
    )
  })

  it('serves one access token until it nears expiry, then mints a new one', async () => {
    setRelayEnv()
    const h = harness((call) => jsonResponse(200, signInBody(`ASOA-tok-${call}`)))

    await h.connector.credentials()
    h.advance(3600 * 1000 - TOKEN_REFRESH_MARGIN_MS - 1)
    expect((await h.connector.credentials()).password).toBe('ASOA-tok-1')
    h.advance(1)
    expect((await h.connector.credentials()).password).toBe('ASOA-tok-2')
    expect(sendSignedMock).toHaveBeenCalledTimes(2)
  })

  it('names the Sign-In permissions when the mint is refused', async () => {
    setRelayEnv()
    const h = harness(() =>
      jsonResponse(403, { message: 'denied' }, { 'x-amzn-errortype': 'AccessDeniedException' })
    )

    const err = await h.connector.credentials().catch((e) => e)

    expect(err).toBeInstanceOf(DatabaseConnectorError)
    expect(err.errorType).toBe('AccessDeniedException')
    expect(err.message).toContain('Sign-In CreateOAuth2TokenWithIAM failed (403')
    expect(err.message).toContain('signin:CreateOAuth2Token')
    expect(err.message).toContain('amplifygen3:Connect')
  })

  it.each<[string, unknown]>([
    ['no access token', { expires_in: 3600 }],
    ['no lifetime', { access_token: 'ASOA-secret' }],
    ['a lifetime that is not positive', { access_token: 'ASOA-secret', expires_in: 0 }],
    ['a lifetime past any date', { access_token: 'ASOA-secret', expires_in: 1e306 }],
    ['a lifetime past the Date range', { access_token: 'ASOA-secret', expires_in: 9e12 }],
  ])('rejects a 2xx body with %s, without quoting it', async (_label, body) => {
    setRelayEnv()
    const h = harness(() => jsonResponse(200, body))

    const err = await h.connector.credentials().catch((e) => e)

    expect(err.errorType).toBe('InvalidResponse')
    expect(err.message).not.toContain('ASOA-secret')
  })

  it('wraps a Sign-In call that produced no response', async () => {
    setRelayEnv()
    const h = harness(() => jsonResponse(200, signInBody('ASOA-tok-1')))
    sendSignedMock.mockRejectedValueOnce(new TypeError('fetch failed'))

    const err = await h.connector.credentials().catch((e) => e)

    expect(err.errorType).toBe('RequestFailed')
    expect(err.message).toContain('https://signin.us-east-1.example.com')
  })

  it('refuses a partly set relay connection, naming what is missing', () => {
    setRelayEnv({ AMPLIFY_DATABASE_PORT: undefined, AMPLIFY_DATABASE_NAME: ' ' })

    expect(() => harness(() => jsonResponse(200, {}))).toThrow(
      /missing AMPLIFY_DATABASE_PORT, AMPLIFY_DATABASE_NAME\.$/
    )
  })

  it.each<[string, string]>([
    ['AMPLIFY_DATABASE_SIGNIN_RESOURCE', 'AMPLIFY_DATABASE_SIGNIN_ENDPOINT'],
    ['AMPLIFY_DATABASE_SIGNIN_ENDPOINT', 'AMPLIFY_DATABASE_SIGNIN_RESOURCE'],
  ])('refuses %s without %s', (set, unset) => {
    setRelayEnv({ [unset]: undefined })

    expect(() => harness(() => jsonResponse(200, {}))).toThrow(
      new RegExp(`takes ${set} only with ${unset}: set both, or neither`)
    )
  })

  it('refuses Sign-In overrides without the connection they apply to', () => {
    setRelayEnv({
      AMPLIFY_DATABASE_HOST: undefined,
      AMPLIFY_DATABASE_PORT: undefined,
      AMPLIFY_DATABASE_NAME: undefined,
      AMPLIFY_DATABASE_SIGNIN_ENDPOINT: undefined,
    })

    expect(() => harness(() => jsonResponse(200, {}))).toThrow(
      /got AMPLIFY_DATABASE_SIGNIN_RESOURCE but none of AMPLIFY_DATABASE_HOST/
    )
  })

  it('refuses one stray relay variable rather than ignore it', () => {
    setRelayEnv({ AMPLIFY_DATABASE_HOST: undefined })

    expect(() => harness(() => jsonResponse(200, {}))).toThrow(/missing AMPLIFY_DATABASE_HOST\.$/)
  })

  it.each<[string, Partial<DatabaseConnectorOptions>, RegExp]>([
    ['another branch', { branchArn: ARN.replace('feature-a', 'dev') }, /got branch .*dev/],
    [
      'the branch in another case',
      { branchArn: ARN.replace('feature-a', 'FEATURE-A') },
      /got branch/,
    ],
  ])('refuses a caller that passes %s', (_label, overrides, message) => {
    setRelayEnv()

    expect(() => harness(() => jsonResponse(200, {}), overrides)).toThrow(message)
  })

  it('refuses the relay without the branch it describes', () => {
    setRelayEnv()
    delete process.env[BACKEND_BRANCH_ARN_ENV]

    expect(() => harness(() => jsonResponse(200, {}))).toThrow(/needs AMPLIFY_BACKEND_BRANCH_ARN/)
  })

  it('takes the relay for the environment branch passed explicitly, padded', async () => {
    setRelayEnv()
    const h = harness(() => jsonResponse(200, signInBody('ASOA-tok-1')), {
      branchArn: ` ${ARN} `,
    })

    expect((await h.connector.credentials()).host).toBe(RELAY_ENV.AMPLIFY_DATABASE_HOST)
  })

  it('keeps the OAuth error and its description from a refused mint', async () => {
    setRelayEnv()
    const h = harness(() =>
      jsonResponse(400, { error: 'invalid_target', error_description: 'unknown resource' })
    )

    const err = await h.connector.credentials().catch((e) => e)

    expect(err.errorType).toBe('invalid_target')
    expect(err.message).toContain('unknown resource')
  })

  it.each([
    ['signin.example.com', /to be an absolute URL/],
    ['ftp://signin.example.com', /to be an https:\/\/ URL/],
    ['https://signin.example.com/?x=1', /without a query or fragment/],
    ['https://signin.example.com/#f', /without a query or fragment/],
  ])('refuses the Sign-In endpoint %s, naming the variable', (endpoint, message) => {
    setRelayEnv({ AMPLIFY_DATABASE_SIGNIN_ENDPOINT: endpoint })

    expect(() => harness(() => jsonResponse(200, {}))).toThrow(message)
    expect(() => harness(() => jsonResponse(200, {}))).toThrow(/AMPLIFY_DATABASE_SIGNIN_ENDPOINT/)
  })

  it('keeps a path prefix on the Sign-In endpoint', async () => {
    setRelayEnv({ AMPLIFY_DATABASE_SIGNIN_ENDPOINT: 'https://signin.example.com/prefix//' })
    const h = harness(() => jsonResponse(200, signInBody('ASOA-tok-1')))

    await h.connector.credentials()

    expect(lastSend().input).toBe('https://signin.example.com/prefix/v1/token')
  })

  it.each(['0', '65536', '54x2', '-1'])('refuses the port %s', (port) => {
    setRelayEnv({ AMPLIFY_DATABASE_PORT: port })

    expect(() => harness(() => jsonResponse(200, {}))).toThrow(/AMPLIFY_DATABASE_PORT to be a port/)
  })

  it('refuses a plaintext Sign-In endpoint, since the response is a password', () => {
    setRelayEnv({ AMPLIFY_DATABASE_SIGNIN_ENDPOINT: 'http://signin.example.com' })

    expect(() => harness(() => jsonResponse(200, {}))).toThrow(/plaintext http/)
  })

  it("takes AWS Sign-In in the branch ARN's region and ignores AWS_REGION", async () => {
    setRelayEnv(NO_SIGNIN_OVERRIDES)
    process.env.AWS_REGION = 'eu-west-1'
    const h = harness(() => jsonResponse(200, signInBody('ASOA-tok-1')))

    expect((await h.connector.credentials()).password).toBe('ASOA-tok-1')
    expect(lastSend().input).toBe('https://us-east-1.oauth.signin.aws/v1/token')
    expect(JSON.parse(String(lastSend().init?.body)).resource).toBe('amplifygen3.amazonaws.com')
    expect(sigV4SchemeMock).toHaveBeenCalledWith(
      expect.objectContaining({ region: 'us-east-1', service: 'signin' })
    )
  })

  it("signs for the branch ARN's region with the overrides too, whatever AWS_REGION says", async () => {
    setRelayEnv({ AMPLIFY_DATABASE_SIGNIN_ENDPOINT: 'https://signin.us-east-1.example.com/' })
    process.env.AWS_REGION = 'eu-west-1'
    const h = harness(() => jsonResponse(200, signInBody('ASOA-tok-1')))

    await h.connector.credentials()

    expect(lastSend().input).toBe('https://signin.us-east-1.example.com/v1/token')
    expect(sigV4SchemeMock).toHaveBeenCalledWith(
      expect.objectContaining({ region: 'us-east-1', service: 'signin' })
    )
  })

  it('refuses a branch ARN region that is not a region name', () => {
    const oddArn = ARN.replace(':us-east-1:', ':evil.example.com/x:')
    setRelayEnv(NO_SIGNIN_OVERRIDES, oddArn)

    expect(() => harness(() => jsonResponse(200, {}), { branchArn: oddArn })).toThrow(
      /branch ARN's region to be a region name/
    )
  })

  it('needs both Sign-In overrides outside the aws partition', () => {
    const cnArn = ARN.replace('arn:aws:', 'arn:aws-cn:')
    setRelayEnv(NO_SIGNIN_OVERRIDES, cnArn)

    expect(() => harness(() => jsonResponse(200, {}), { branchArn: cnArn })).toThrow(
      /no default AWS Sign-In endpoint in partition aws-cn/
    )
  })

  it('takes a branch outside the aws partition with both Sign-In overrides', async () => {
    const cnArn = ARN.replace('arn:aws:', 'arn:aws-cn:')
    setRelayEnv({}, cnArn)
    const h = harness(() => jsonResponse(200, signInBody('ASOA-tok-1')), { branchArn: cnArn })

    expect((await h.connector.credentials()).host).toBe(RELAY_ENV.AMPLIFY_DATABASE_HOST)
  })

  it('builds a pg pool config for the relay', async () => {
    setRelayEnv()
    const h = harness(() => jsonResponse(200, signInBody('ASOA-tok-1')))

    const config = await h.connector.pgConfig()

    expect(config).toMatchObject({
      host: RELAY_ENV.AMPLIFY_DATABASE_HOST,
      port: 5432,
      user: 'amplify_admin',
      database: 'br-1a2b3c4d',
      ssl: { rejectUnauthorized: true },
    })
    expect(await config.password()).toBe('ASOA-tok-1')
  })
})

describe('driver configs', () => {
  beforeEach(() => setRelayEnv())

  it('builds a pg pool config whose password comes from the token cache', async () => {
    const h = harness((call) => jsonResponse(200, signInBody(`ASOA-tok-${call}`)))

    const config = await h.connector.pgConfig()

    expect(config).toEqual({
      host: RELAY_ENV.AMPLIFY_DATABASE_HOST,
      port: 5432,
      user: 'amplify_admin',
      database: 'br-1a2b3c4d',
      password: expect.any(Function),
      ssl: { rejectUnauthorized: true },
      max: 5,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 15_000,
    })
    expect(await config.password()).toBe('ASOA-tok-1')
    expect(await config.password()).toBe('ASOA-tok-1')
    expect(sendSignedMock).toHaveBeenCalledTimes(1)

    h.advance(LIFETIME_S * 1000 - TOKEN_REFRESH_MARGIN_MS)
    expect(await config.password()).toBe('ASOA-tok-2')
  })

  it('builds postgres.js options with its option names and units', async () => {
    const h = harness(() => jsonResponse(200, signInBody('ASOA-tok-1')))

    const options = await h.connector.postgresJsOptions()

    expect(options).toEqual({
      host: RELAY_ENV.AMPLIFY_DATABASE_HOST,
      port: 5432,
      username: 'amplify_admin',
      database: 'br-1a2b3c4d',
      password: expect.any(Function),
      ssl: 'verify-full',
      max: 5,
      idle_timeout: 30,
      connect_timeout: 15,
    })
    expect(await options.password()).toBe('ASOA-tok-1')
    expect(sendSignedMock).toHaveBeenCalledTimes(1)
  })

  it('rejects with the token error when the first token cannot be minted', async () => {
    const h = harness(() => jsonResponse(403, {}, { 'x-amzn-errortype': 'AccessDeniedException' }))

    await expect(h.connector.pgConfig()).rejects.toBeInstanceOf(DatabaseConnectorError)
  })
})

describe('a local development stack', () => {
  it('names the variable AMPLIFY_BACKEND_URL', () => {
    expect(BACKEND_URL_ENV).toBe('AMPLIFY_BACKEND_URL')
  })

  it(`reads a loopback ${BACKEND_URL_ENV}, asks the stack once, and builds a pg config with no TLS`, async () => {
    const stack = await localStack()
    process.env[BACKEND_URL_ENV] = ` ${stack.url} `

    const config = await createDatabaseConnector().pgConfig()

    expect(config).toEqual({
      host: '127.0.0.1',
      port: 54322,
      user: 'amplify_admin',
      database: 'app',
      password: expect.any(Function),
      ssl: false,
      max: 5,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 15_000,
    })
    expect(await config.password()).toBe(LOCAL_PASSWORD)
    expect(stack.requests).toEqual([
      {
        method: 'GET',
        url: '/mgmt/database-connection',
        headers: expect.objectContaining({ accept: 'application/json' }),
      },
    ])
    expect(sendSignedMock).not.toHaveBeenCalled()
  })

  it('builds postgres.js options with no TLS', async () => {
    const stack = await localStack()

    const options = await createDatabaseConnector({ backendUrl: stack.url }).postgresJsOptions()

    expect(options).toEqual({
      host: '127.0.0.1',
      port: 54322,
      username: 'amplify_admin',
      database: 'app',
      password: expect.any(Function),
      ssl: false,
      max: 5,
      idle_timeout: 30,
      connect_timeout: 15,
    })
    expect(await options.password()).toBe(LOCAL_PASSWORD)
  })

  it('serves one answer to every caller, concurrent or a year later', async () => {
    const stack = await localStack()
    let clock = T0
    const db = createDatabaseConnector({ backendUrl: stack.url, now: () => clock })

    const [first, second] = await Promise.all([db.credentials(), db.credentials()])
    clock += 365 * 24 * 3600 * 1000
    const later = await db.credentials()

    expect(second).toBe(first)
    expect(later).toBe(first)
    expect(Object.isFrozen(first)).toBe(true)
    expect(first.expiresAt.getTime()).toBeGreaterThan(clock)
    expect(stack.requests).toHaveLength(1)
  })

  it(`lets the backendUrl option win over ${BACKEND_URL_ENV}`, async () => {
    const stack = await localStack()
    process.env[BACKEND_URL_ENV] = 'http://127.0.0.1:1'

    await createDatabaseConnector({ backendUrl: stack.url }).credentials()

    expect(stack.requests).toHaveLength(1)
  })

  it('sends through the fetch passed, under the backend URL path, without its query', async () => {
    const fetch = localFetch()

    await createDatabaseConnector({
      backendUrl: 'http://localhost:3000/backend//?x=1#top',
      fetch,
    }).credentials()

    expect(fetch).toHaveBeenCalledWith(
      'http://localhost:3000/backend/mgmt/database-connection',
      expect.objectContaining({ method: 'GET' })
    )
  })

  it.each<[string, Partial<DatabaseConnectorOptions>, string]>([
    ['localhost', { backendUrl: 'http://localhost:54321' }, 'localhost'],
    ['a *.localhost name', { backendUrl: 'http://app.localhost:54321' }, 'app.localhost'],
    ['the IPv6 loopback, without brackets', { backendUrl: 'http://[::1]:54321' }, '::1'],
    [
      'another host, given local: true',
      { backendUrl: 'http://host.docker.internal:54321', local: true },
      'host.docker.internal',
    ],
  ])('connects to the host it reached the stack at: %s', async (_label, options, host) => {
    const fetch = localFetch()

    const credentials = await createDatabaseConnector({ ...options, fetch }).credentials()

    expect(credentials).toMatchObject({ host, port: 54322 })
    expect(fetch.mock.calls[0][0]).toBe(
      new URL('/mgmt/database-connection', options.backendUrl).href
    )
  })

  it(`keeps the backend branch in a deployment, whose ${BACKEND_URL_ENV} is a deployed backend's`, async () => {
    setRelayEnv()
    process.env[BACKEND_URL_ENV] = 'https://br-1a2b3c4d.example.com'
    const h = harness(() => jsonResponse(200, signInBody('ASOA-tok-1')), {
      branchArn: undefined,
    })

    const config = await h.connector.pgConfig()

    expect(lastSend().input).toBe(SIGNIN_TOKEN_URL)
    expect(config.ssl).toEqual({ rejectUnauthorized: true })
  })

  it('takes local: false as a deployed backend even on a loopback host, as the backend client does', async () => {
    setRelayEnv()
    process.env[BACKEND_URL_ENV] = 'http://localhost:54321'
    const h = harness(() => jsonResponse(200, signInBody('ASOA-tok-1')), { local: false })

    await h.connector.credentials()

    expect(lastSend().input).toBe(SIGNIN_TOKEN_URL)
  })

  const LOOPBACK_URL = 'http://localhost:54321'
  it.each<[string, Record<string, string>, Partial<DatabaseConnectorOptions>]>([
    [
      'the branch ARN variable and a loopback backend URL variable',
      { [BACKEND_BRANCH_ARN_ENV]: ARN, [BACKEND_URL_ENV]: LOOPBACK_URL },
      {},
    ],
    [
      'a branchArn option and a loopback backend URL variable',
      { [BACKEND_URL_ENV]: LOOPBACK_URL },
      { branchArn: ARN },
    ],
    [
      'the branch ARN variable and a loopback backendUrl option',
      { [BACKEND_BRANCH_ARN_ENV]: ARN },
      { backendUrl: LOOPBACK_URL },
    ],
    [
      'the branch ARN variable and local: true',
      { [BACKEND_BRANCH_ARN_ENV]: ARN },
      { backendUrl: 'http://host.docker.internal:54321', local: true },
    ],
    [
      'the relay variables and a loopback backend URL, with no branch ARN',
      { ...RELAY_ENV, [BACKEND_URL_ENV]: LOOPBACK_URL },
      {},
    ],
  ])('refuses %s, naming both, rather than pick one', (_label, env, options) => {
    Object.assign(process.env, env)

    expect(() => createDatabaseConnector(options)).toThrow(
      new RegExp(`${BACKEND_BRANCH_ARN_ENV}.*${BACKEND_URL_ENV}`)
    )
    expect(sendSignedMock).not.toHaveBeenCalled()
  })

  it('names the branch variable, the backend URL variable and local run when neither is set', () => {
    expect(() => createDatabaseConnector()).toThrow(
      new RegExp(`${BACKEND_BRANCH_ARN_ENV}.*${BACKEND_URL_ENV}`)
    )
    expect(() => createDatabaseConnector()).toThrow(/`aws amplifygen3 local run`/)
  })

  it.each<[string, string, Partial<DatabaseConnectorOptions>, RegExp]>([
    ['not loopback', 'http://host.docker.internal:54321', {}, /`local: true`/],
    ['without a scheme', 'localhost:54321', {}, /an http:\/\/ or https:\/\/ URL/],
    [
      'loopback, with local: false',
      'http://localhost:54321',
      { local: false },
      /`local` not false/,
    ],
  ])(
    'says what local mode needs when the backend URL is %s and there is no branch',
    (_label, url, options, needs) => {
      process.env[BACKEND_URL_ENV] = url

      expect(() => createDatabaseConnector(options)).toThrow(needs)
    }
  )

  it('needs a backend URL for local: true', () => {
    expect(() => createDatabaseConnector({ local: true })).toThrow(
      new RegExp(`backendUrl.*${BACKEND_URL_ENV}`)
    )
  })

  // With a branch ARN set, a local-mode URL that is ignored instead of refused would connect to the
  // branch, so this fails on a fallback as well as on a changed message.
  it.each(['localhost:54321', 'ftp://localhost/', 'not a url'])(
    'refuses the backend URL %j in local mode rather than fall back to the branch',
    (backendUrl) => {
      process.env[BACKEND_BRANCH_ARN_ENV] = ARN

      expect(() => createDatabaseConnector({ backendUrl, local: true })).toThrow(
        new RegExp(`needs the backend URL \\(\`backendUrl\` or ${BACKEND_URL_ENV}\\) to be an http`)
      )
    }
  )

  it('says a stack without the database connection route predates this SDK, and how to update it', async () => {
    const err = await localAnswerRejection(404, 'not found')

    expect(err).toMatchObject({ errorType: 'LocalBackendOutdated', status: 404 })
    expect(err.message).toMatch(/older than this SDK/)
    expect(err.message).toMatch(/Update `aws amplifygen3`, then run `aws amplifygen3 local run`/)
  })

  it.each<[number, Record<string, string>, string]>([
    [
      403,
      { error: 'forbidden_host', message: 'Only requests addressed to localhost are answered.' },
      'Only requests addressed to localhost are answered.',
    ],
    [
      503,
      { error: 'The stack was started by an older CLI: run `aws amplifygen3 local run` again.' },
      'The stack was started by an older CLI: run `aws amplifygen3 local run` again.',
    ],
  ])(
    "surfaces the stack's own message for a %i, never its password",
    async (status, body, message) => {
      const err = await localAnswerRejection(status, { ...body, password: LOCAL_PASSWORD })

      expect(err).toMatchObject({ errorType: 'LocalBackendRefused', status })
      expect(err.message).toContain(message)
      expect(inspect(err)).not.toContain(LOCAL_PASSWORD)
    }
  )

  it.each<[string, unknown, string]>([
    [
      'a message field',
      { message: 'Internal failure.' },
      'Local database connection failed (500): Internal failure.',
    ],
    ['a text body', 'Internal Server Error', 'Local database connection failed (500)'],
  ])('reports a refusal with %s by its status', async (_label, body, message) => {
    const err = await localAnswerRejection(500, body)

    expect(err).toMatchObject({ errorType: 'LocalBackendRefused', message })
  })

  it('does not cache a failure: the next call asks again', async () => {
    const stack = await localStack((call) =>
      call === 1
        ? { status: 503, body: { error: 'starting' } }
        : { status: 200, body: LOCAL_CONNECTION }
    )
    const db = createDatabaseConnector({ backendUrl: stack.url })

    await expect(db.credentials()).rejects.toBeInstanceOf(DatabaseConnectorError)
    expect((await db.credentials()).password).toBe(LOCAL_PASSWORD)
    expect(stack.requests).toHaveLength(2)
  })

  it.each<[string, number | undefined, object]>([
    ['never answers', undefined, { errorType: 'RequestFailed', status: 0 }],
    ['stalls a 200 body', 200, { errorType: 'RequestFailed', status: 0 }],
    ['stalls a 404 body', 404, { errorType: 'LocalBackendOutdated', status: 404 }],
  ])('gives up on a stack that %s', async (_label, status, expected) => {
    const backendUrl = await silentStack(status)
    const db = createDatabaseConnector({ backendUrl, localRequestTimeoutMs: 50 })

    const err = await db.credentials().catch((e: unknown) => e)

    expect(err).toBeInstanceOf(DatabaseConnectorError)
    expect(err).toMatchObject(expected)
    if (status !== 404) {
      expect((err as DatabaseConnectorError).cause).toMatchObject({ name: 'TimeoutError' })
    }
  })

  it('wraps a stack that does not answer, keeping the original as the cause', async () => {
    const err = await localRejection('http://127.0.0.1:1')

    expect(err).toMatchObject({ errorType: 'RequestFailed', status: 0 })
    expect(err.cause).toBeInstanceOf(Error)
    expect(err.message).toContain('http://127.0.0.1:1')
  })

  it.each<[string, unknown]>([
    ['no port', { ...LOCAL_CONNECTION, port: undefined }],
    ['a port that is a string', { ...LOCAL_CONNECTION, port: '54322' }],
    ['port 0', { ...LOCAL_CONNECTION, port: 0 }],
    ['a port past 65535', { ...LOCAL_CONNECTION, port: 65_536 }],
    ['a fractional port', { ...LOCAL_CONNECTION, port: 5432.5 }],
    ['an empty user', { ...LOCAL_CONNECTION, user: '' }],
    ['no database', { ...LOCAL_CONNECTION, database: undefined }],
    ['no password', { ...LOCAL_CONNECTION, password: undefined }],
    ['a password that is not a string', { ...LOCAL_CONNECTION, password: 1234 }],
    ['a body that is not JSON', `password=${LOCAL_PASSWORD}`],
    ['a JSON array', [LOCAL_PASSWORD]],
  ])('rejects a connection with %s, without repeating the password', async (_label, body) => {
    const err = await localAnswerRejection(200, body)

    expect(err).toMatchObject({ errorType: 'InvalidResponse', status: 200 })
    expect(inspect(err)).not.toContain(LOCAL_PASSWORD)
  })
})
