import type { AwsCredentialsProvider } from '@aws-amplifygen3/auth-js'
import { assertSecureTransport } from '@aws-amplifygen3/auth-js'
import { isLocalMode } from '@aws-amplifygen3/auth-js'
import { sendSigned } from '@aws-amplifygen3/auth-js'
import { sigV4Scheme } from '@aws-amplifygen3/auth-js'
import { defaultChainCredentialsProvider } from '@aws-amplifygen3/auth-js/server'

import type { PgPoolConfig } from './drivers'
import type { PostgresJsOptions } from './drivers'
import { pgConfig } from './drivers'
import { postgresJsOptions } from './drivers'
import type { CredentialOperation } from './errors'
import { asRecord } from './errors'
import { CREATE_OAUTH2_TOKEN_WITH_IAM } from './errors'
import { errorFromResponse } from './errors'
import { invalidResponse } from './errors'
import { LOCAL_DATABASE_CONNECTION } from './errors'
import { localErrorFromResponse } from './errors'
import { requestFailed } from './errors'

/**
 * How long before a token's `expiresAt` the connector stops serving it and mints a new one.
 * A token only has to be valid when a connection OPENS, so the margin covers clock skew plus a
 * slow first login (a first IAM login after hours idle has taken several seconds).
 *
 * A token that arrives with less than twice this long left is served from the cache for half of
 * what it had left instead, so a short-lived token is still shared, and the cache never serves a
 * token at or past its `expiresAt` by the local clock.
 */
export const TOKEN_REFRESH_MARGIN_MS = 60_000

/** The environment variable {@link createDatabaseConnector} reads the branch ARN from. */
export const BACKEND_BRANCH_ARN_ENV = 'AMPLIFY_BACKEND_BRANCH_ARN'

/**
 * The environment variable {@link createDatabaseConnector} reads the backend URL from, the one
 * `aws amplifygen3 local run` sets for the app. On a loopback host it names a local development
 * stack.
 */
export const BACKEND_URL_ENV = 'AMPLIFY_BACKEND_URL'

/** The local development stack's route answering its database connection, under the backend URL. */
const LOCAL_DATABASE_CONNECTION_PATH = 'mgmt/database-connection'

/**
 * How long the local stack's database connection route may take to answer. It is a local call,
 * so the bound is short: a gateway that accepts the request and never answers would otherwise
 * leave every caller of the shared in-flight request waiting for ever.
 */
const LOCAL_REQUEST_TIMEOUT_MS = 10_000

/** A local stack's password never expires: the latest time a `Date` can hold. */
const NEVER_EXPIRES_MS = 8.64e15

/** The service a branch ARN names. */
const AMPLIFYGEN3_SERVICE = 'amplifygen3'

/** The SigV4 signing name of AWS Sign-In. */
const SIGNIN_SERVICE = 'signin'

/**
 * The environment variables naming the branch's Postgres relay connection, which the backend's
 * deployment sets for the app. A deployed branch is reached only through the relay, so every one
 * must be set. They describe the branch `AMPLIFY_BACKEND_BRANCH_ARN` names, so the connector
 * refuses another branch.
 */
const RELAY_ENV = {
  host: 'AMPLIFY_DATABASE_HOST',
  port: 'AMPLIFY_DATABASE_PORT',
  database: 'AMPLIFY_DATABASE_NAME',
} as const

/**
 * Overrides of the AWS Sign-In audience and endpoint the relay connection uses, for a relay that
 * does not take AWS Sign-In's own tokens. Both or neither: without them the connector uses
 * {@link SIGNIN_AUDIENCE} at {@link signInEndpointFor} in the branch's region.
 */
const SIGNIN_OVERRIDE_ENV = {
  signInResource: 'AMPLIFY_DATABASE_SIGNIN_RESOURCE',
  signInEndpoint: 'AMPLIFY_DATABASE_SIGNIN_ENDPOINT',
} as const

/** The service principal a relay token is minted for: the relay's audience. */
const SIGNIN_AUDIENCE = 'amplifygen3.amazonaws.com'

/** The partition {@link signInEndpointFor} names an endpoint in. */
const SIGNIN_PARTITION = 'aws'

/** The login the relay takes for any branch; it logs in to the branch's database as its owner. */
const RELAY_USER = 'amplify_admin'

/** The branch's relay connection, from {@link RELAY_ENV}. */
interface RelayConnection {
  host: string
  port: number
  database: string
  /** The service principal a token is minted for: the relay's audience. */
  signInResource: string
  /** The Sign-In API base URL, in the branch's region: Sign-In refuses a request signed for another. */
  signInEndpoint: URL
}

/** Options for {@link createDatabaseConnector}. */
export interface DatabaseConnectorOptions {
  /**
   * The branch's ARN:
   * `arn:aws:amplifygen3:<region>:<account>:app/<app>/environment/<environment>/branch/<branch>`.
   * Defaults to the `AMPLIFY_BACKEND_BRANCH_ARN` environment variable.
   */
  branchArn?: string
  /**
   * @deprecated Use {@link branchArn}, which wins when both are given. Takes a branch ARN too.
   */
  backendBranchArn?: string
  /**
   * The backend URL. Defaults to the `AMPLIFY_BACKEND_URL` environment variable, which
   * `aws amplifygen3 local run` sets for the app. On a loopback host (`localhost`, `*.localhost`,
   * `127.0.0.0/8`, `::1`, `0.0.0.0`) it names a local development stack, and the connector asks
   * that stack for its database connection instead of using a branch. A deployed
   * backend's URL is not used. Pass it where a framework keeps `.env` values out of `process.env`,
   * as Vite does.
   *
   * Given both a branch and a local development stack, by any mix of options and
   * variables, the connector throws rather than pick one.
   */
  backendUrl?: string
  /**
   * Force local mode on or off. Defaults to `true` when the backend URL has a loopback host, else
   * `false`, the rule the backend client applies. Set it to `true` for a host that reaches a local
   * development stack but is not loopback, such as `host.docker.internal` from a Docker Desktop
   * container.
   */
  local?: boolean
  /**
   * The AWS credentials the AWS Sign-In call is signed with. Defaults to the Node default provider
   * chain. The principal needs `signin:CreateOAuth2Token`, and `amplifygen3:Connect` on the branch.
   */
  awsCredentialsProvider?: AwsCredentialsProvider
  /** The `fetch` to send through. Defaults to the global `fetch`. */
  fetch?: typeof fetch
  /** @internal The clock, in epoch milliseconds. Defaults to `Date.now`. */
  now?: () => number
  /** @internal How long the local route may take. Defaults to `LOCAL_REQUEST_TIMEOUT_MS`. */
  localRequestTimeoutMs?: number
}

/** What a Postgres driver needs to open a connection to the branch's database. */
export interface DatabaseCredentials {
  readonly host: string
  readonly port: number
  readonly user: string
  readonly database: string
  /**
   * A short-lived AWS Sign-In access token for the Postgres relay.
   * It opens NEW connections until `expiresAt`; a session opened with it outlives it. For a local
   * development stack it is the stack's fixed password. Treat it as a password: never log it.
   */
  readonly password: string
  /** When `password` stops opening new connections. A local stack's password never does. */
  readonly expiresAt: Date
}

/** Hands out credentials for one branch's database. */
export interface DatabaseConnector {
  /**
   * Credentials for opening a connection now. One token serves every connection opened before
   * it nears expiry, and concurrent callers share a single call, so a pool opening many
   * connections makes one call. Use this as a driver's password callback so each new
   * connection gets a valid token.
   *
   * @throws {DatabaseConnectorError} when the call fails, is refused, or returns a malformed body.
   */
  credentials(): Promise<DatabaseCredentials>
  /**
   * A node-postgres pool config for the branch database, with the password supplied per
   * connection from {@link credentials}. Pass it to `new pg.Pool(...)` (also for Drizzle or
   * Kysely) or to Prisma's `new PrismaPg(...)`. It resolves once the first token is minted.
   * Override a default by spreading:
   * `{ ...(await db.pgConfig()), max: 20 }`.
   *
   * @throws {DatabaseConnectorError} as {@link credentials} does.
   */
  pgConfig(): Promise<PgPoolConfig>
  /**
   * {@link pgConfig} for postgres.js: pass it to `postgres(...)`.
   *
   * @throws {DatabaseConnectorError} as {@link credentials} does.
   */
  postgresJsOptions(): Promise<PostgresJsOptions>
}

/**
 * Create a connector for one branch's database. Server-side only: it signs AWS API calls with AWS
 * credentials and returns database credentials.
 *
 * A deployed branch is reached through its Postgres relay, from the connection the backend's
 * deployment sets for the app (`AMPLIFY_DATABASE_HOST`, `AMPLIFY_DATABASE_PORT`,
 * `AMPLIFY_DATABASE_NAME`), with an AWS Sign-In access token minted for `amplifygen3.amazonaws.com`
 * at AWS Sign-In in the branch ARN's region. `AMPLIFY_DATABASE_SIGNIN_RESOURCE` and
 * `AMPLIFY_DATABASE_SIGNIN_ENDPOINT`, set together, override the audience and endpoint.
 *
 * Under `aws amplifygen3 local run` it finds the local development stack instead, from a
 * backend URL (`backendUrl`, or `AMPLIFY_BACKEND_URL`) on a loopback host, or any host with
 * `local: true`. It asks the stack for its database connection once, connects with the stack's
 * fixed password and no TLS, and makes no AWS call.
 *
 * @example
 * ```ts
 * // Deployed, reads the branch from AMPLIFY_BACKEND_BRANCH_ARN; under `aws amplifygen3 local run`,
 * // the local stack from AMPLIFY_BACKEND_URL.
 * const db = createDatabaseConnector()
 * const pool = new pg.Pool(await db.pgConfig())
 * ```
 *
 * @throws If it finds neither a branch nor a local development stack, or both, or the ARN is not a
 *   branch ARN, or a local backend URL is not an http(s) URL, or the relay connection variables are
 *   unset, partly set or malformed, or only one Sign-In override is set.
 */
export function createDatabaseConnector(options: DatabaseConnectorOptions = {}): DatabaseConnector {
  const branchArn = (
    options.branchArn ??
    options.backendBranchArn ??
    readEnv(BACKEND_BRANCH_ARN_ENV)
  )?.trim()
  const localBackend = localBackendUrl(options)
  // A branch and a local stack from any mix of options and variables throw, so a deployment never
  // connects to a local stack whose URL is baked into its bundle.
  if (localBackend && (branchArn || relayVariablesSet())) {
    throw new Error(
      'createDatabaseConnector() got a branch ' +
        `(\`branchArn\`, ${BACKEND_BRANCH_ARN_ENV} or the Postgres relay variables) ` +
        'and a local development stack ' +
        `(\`backendUrl\` or ${BACKEND_URL_ENV} on a loopback host, or \`local: true\`). ` +
        'Give it only one of them.'
    )
  }
  const now = options.now ?? Date.now
  const { mint, tls } = localBackend
    ? localSource(localBackend, options)
    : branchSource(branchArn, options, now)

  let cached: { credentials: DatabaseCredentials; refreshAtMs: number } | undefined
  let inflight: Promise<DatabaseCredentials> | undefined

  function credentials(): Promise<DatabaseCredentials> {
    if (cached && now() < cached.refreshAtMs) {
      return Promise.resolve(cached.credentials)
    }
    inflight ??= mint()
      .then((fresh) => {
        const expiresAtMs = fresh.expiresAt.getTime()
        cached = {
          credentials: fresh,
          refreshAtMs: expiresAtMs - refreshMarginMs(expiresAtMs - now()),
        }
        return fresh
      })
      .finally(() => {
        inflight = undefined
      })
    return inflight
  }

  return {
    credentials,
    pgConfig: () => pgConfig(credentials, tls),
    postgresJsOptions: () => postgresJsOptions(credentials, tls),
  }
}

/** Where a connector's credentials come from, and whether its server speaks TLS. */
interface CredentialSource {
  mint: () => Promise<DatabaseCredentials>
  tls: boolean
}

/** A branch's credentials: a Sign-In token for its Postgres relay. */
function branchSource(
  branchArn: string | undefined,
  options: DatabaseConnectorOptions,
  now: () => number
): CredentialSource {
  if (!branchArn) {
    throw new Error(
      `createDatabaseConnector() needs \`branchArn\`, or ${BACKEND_BRANCH_ARN_ENV} ` +
        'set to the branch ARN. For a local development stack it needs ' +
        `${BACKEND_URL_ENV} (\`aws amplifygen3 local run\` sets it) or \`backendUrl\`: an ` +
        'http:// or https:// URL on a loopback host, with `local` not false, or any host with ' +
        '`local: true`, such as host.docker.internal.'
    )
  }
  const { partition, region } = parseBranchArn(branchArn)
  const credentialsProvider =
    options.awsCredentialsProvider ?? defaultChainCredentialsProvider('createDatabaseConnector')
  const relay = readRelayConnection(partition, region)
  assertRelayBranch(branchArn)
  return {
    mint: signInMinter(relay, { credentialsProvider, region, fetch: options.fetch, now }),
    tls: true,
  }
}

/**
 * The local development stack's backend URL, or `undefined` outside local mode. Local mode is the
 * backend client's rule: `local` when it is given, else a loopback host.
 */
function localBackendUrl(options: DatabaseConnectorOptions): URL | undefined {
  const raw = (options.backendUrl ?? readEnv(BACKEND_URL_ENV))?.trim()
  const url = raw ? parseHttpUrl(raw) : undefined
  if (!isLocalMode(url, options.local)) return undefined
  if (!raw) {
    throw new Error(
      "createDatabaseConnector() takes `local: true` only with the local development stack's " +
        `URL: pass \`backendUrl\`, or set ${BACKEND_URL_ENV}.`
    )
  }
  if (!url) {
    throw new Error(
      `createDatabaseConnector() needs the backend URL (\`backendUrl\` or ${BACKEND_URL_ENV}) to ` +
        'be an http:// or https:// URL.'
    )
  }
  // Plaintext is accepted: local mode is a loopback host or the caller's `local: true`, the two
  // cases auth-js `assertSecureTransport` exempts.
  return url
}

/** `raw` as an `http:` or `https:` URL, or `undefined`. */
function parseHttpUrl(raw: string): URL | undefined {
  try {
    const url = new URL(raw)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url : undefined
  } catch {
    return undefined
  }
}

/**
 * A local development stack's credentials, from its database connection route: its fixed
 * password, which never expires, so the cache keeps it after one request. Postgres is published
 * on the host the stack was reached at, so that is the database host. The stack serves no TLS.
 */
function localSource(backendUrl: URL, options: DatabaseConnectorOptions): CredentialSource {
  const timeoutMs = options.localRequestTimeoutMs ?? LOCAL_REQUEST_TIMEOUT_MS
  const url = urlUnder(backendUrl, LOCAL_DATABASE_CONNECTION_PATH)
  const host = backendUrl.hostname.replace(/^\[(.*)\]$/, '$1')
  const mint = async (): Promise<DatabaseCredentials> => {
    const response = await (options.fetch ?? fetch)(url.href, {
      method: 'GET',
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
    }).catch((cause: unknown) => {
      throw requestFailed(LOCAL_DATABASE_CONNECTION, url.origin, cause)
    })
    // The timeout also covers the body. A refusal keeps its status when its body fails; a 2xx
    // whose body fails is no answer.
    const body = await readJson(response).catch((cause: unknown) => {
      if (!response.ok) return undefined
      throw requestFailed(LOCAL_DATABASE_CONNECTION, url.origin, cause)
    })
    if (!response.ok) throw localErrorFromResponse(response, body)
    const { port, user, database, password } = asRecord(body)
    if (!isPort(port) || !nonEmpty(user) || !nonEmpty(database) || typeof password !== 'string') {
      throw invalidResponse(LOCAL_DATABASE_CONNECTION, response)
    }
    return Object.freeze({
      host,
      port,
      user,
      database,
      password,
      expiresAt: new Date(NEVER_EXPIRES_MS),
    })
  }
  return { mint, tls: false }
}

interface MinterContext {
  credentialsProvider: AwsCredentialsProvider
  region: string
  fetch?: typeof fetch
}

/**
 * Credentials for the branch's Postgres relay: its connection from the environment, with a Sign-In
 * access token for the relay's audience as the password (the client-credentials grant of
 * `CreateOAuth2TokenWithIAM`, signed with the caller's AWS credentials).
 */
function signInMinter(
  relay: RelayConnection,
  context: MinterContext & { now: () => number }
): () => Promise<DatabaseCredentials> {
  const url = urlUnder(relay.signInEndpoint, 'v1/token')
  const authScheme = sigV4Scheme({
    credentialsProvider: context.credentialsProvider,
    region: context.region,
    service: SIGNIN_SERVICE,
  })
  const init: RequestInit = {
    method: 'POST',
    body: JSON.stringify({ grant_type: 'client_credentials', resource: relay.signInResource }),
  }
  return async () => {
    // Measured from before the call, so the token is never taken to outlive its real expiry.
    const sentAtMs = context.now()
    const response = await send(CREATE_OAUTH2_TOKEN_WITH_IAM, url, init, authScheme, context)
    const body = await readJson(response)
    if (!response.ok) throw errorFromResponse(CREATE_OAUTH2_TOKEN_WITH_IAM, response, body)
    const { access_token: token, expires_in: expiresInS } = asRecord(body)
    // A Date past its range is Invalid (NaN), which would leave the token uncacheable.
    const expiresAt = new Date(
      typeof expiresInS === 'number' && expiresInS > 0 ? sentAtMs + expiresInS * 1000 : NaN
    )
    if (typeof token !== 'string' || !token || Number.isNaN(expiresAt.getTime())) {
      throw invalidResponse(CREATE_OAUTH2_TOKEN_WITH_IAM, response)
    }
    return Object.freeze({
      host: relay.host,
      port: relay.port,
      user: RELAY_USER,
      database: relay.database,
      password: token,
      expiresAt,
    })
  }
}

// TODO: bound the deployed calls as `localSource` bounds the local one: `sendSigned` takes no
// timeout, so an endpoint that accepts and never answers leaves the shared in-flight mint pending.
async function send(
  operation: CredentialOperation,
  url: URL,
  init: RequestInit,
  authScheme: ReturnType<typeof sigV4Scheme>,
  context: MinterContext
): Promise<Response> {
  const headers = new Headers({ accept: 'application/json' })
  if (init.body !== undefined) headers.set('content-type', 'application/json')
  const { response } = await sendSigned({
    input: url.href,
    init,
    headers,
    authScheme,
    fetch: context.fetch,
  }).catch((cause: unknown) => {
    throw requestFailed(operation, url.origin, cause)
  })
  return response
}

/**
 * Whether any {@link RELAY_ENV} or {@link SIGNIN_OVERRIDE_ENV} variable is set: the runtime is a
 * deployed relay runtime.
 */
function relayVariablesSet(): boolean {
  return [...Object.values(RELAY_ENV), ...Object.values(SIGNIN_OVERRIDE_ENV)].some((name) =>
    envValue(name)
  )
}

/**
 * The relay connection from {@link RELAY_ENV}, or an error naming each variable that is missing
 * or malformed. Its Sign-In audience and endpoint come from
 * {@link SIGNIN_OVERRIDE_ENV} when set, else AWS Sign-In's in the branch ARN's `partition` and
 * `region`.
 */
function readRelayConnection(partition: string, region: string): RelayConnection {
  const missing = Object.values(RELAY_ENV).filter((name) => !envValue(name))
  if (missing.length === Object.keys(RELAY_ENV).length) {
    const overrides = Object.values(SIGNIN_OVERRIDE_ENV).filter((name) => envValue(name))
    if (overrides.length > 0) {
      throw new Error(
        `createDatabaseConnector() got ${overrides.join(', ')} but none of ` +
          `${Object.values(RELAY_ENV).join(', ')}, the Postgres relay connection they apply to.`
      )
    }
    throw new Error(
      'createDatabaseConnector() connects to a deployed branch through its Postgres relay, and ' +
        `needs ${Object.values(RELAY_ENV).join(', ')}, which the backend's deployment sets for ` +
        'the app; none is set. It no longer connects directly with an RDS IAM token.'
    )
  }
  if (missing.length > 0) {
    throw new Error(
      'createDatabaseConnector() connects to a deployed branch through its Postgres relay, and ' +
        `needs all of ${Object.values(RELAY_ENV).join(', ')}; missing ${missing.join(', ')}.`
    )
  }
  const port = envValue(RELAY_ENV.port) as string
  const portNumber = Number(port)
  if (!/^\d+$/.test(port) || !isPort(portNumber)) {
    throw new Error(
      `createDatabaseConnector() needs ${RELAY_ENV.port} to be a port, got "${port}".`
    )
  }
  return {
    host: envValue(RELAY_ENV.host) as string,
    port: portNumber,
    database: envValue(RELAY_ENV.database) as string,
    ...readSignIn(partition, region),
  }
}

/** The relay's Sign-In audience and endpoint: both overrides, or AWS Sign-In's in `region`. */
function readSignIn(
  partition: string,
  region: string
): Pick<RelayConnection, 'signInResource' | 'signInEndpoint'> {
  const resource = envValue(SIGNIN_OVERRIDE_ENV.signInResource)
  const endpoint = envValue(SIGNIN_OVERRIDE_ENV.signInEndpoint)
  if (resource && endpoint) {
    return {
      signInResource: resource,
      signInEndpoint: parseSignInEndpoint(endpoint),
    }
  }
  if (resource || endpoint) {
    const [set, unset] = resource
      ? [SIGNIN_OVERRIDE_ENV.signInResource, SIGNIN_OVERRIDE_ENV.signInEndpoint]
      : [SIGNIN_OVERRIDE_ENV.signInEndpoint, SIGNIN_OVERRIDE_ENV.signInResource]
    throw new Error(
      `createDatabaseConnector() takes ${set} only with ${unset}: set both, or neither for ` +
        "AWS Sign-In's own audience and endpoint."
    )
  }
  if (partition !== SIGNIN_PARTITION) {
    throw new Error(
      `createDatabaseConnector() has no default AWS Sign-In endpoint in partition ${partition}; ` +
        `set ${SIGNIN_OVERRIDE_ENV.signInResource} and ${SIGNIN_OVERRIDE_ENV.signInEndpoint}.`
    )
  }
  return {
    signInResource: SIGNIN_AUDIENCE,
    signInEndpoint: signInEndpointFor(region),
  }
}

/** AWS Sign-In's OAuth endpoint in `region`; the check keeps an odd ARN out of the host name. */
function signInEndpointFor(region: string): URL {
  if (!/^[a-z0-9-]+$/.test(region)) {
    throw new Error(
      `createDatabaseConnector() needs the branch ARN's region to be a region name, got "${region}".`
    )
  }
  return new URL(`https://${region}.oauth.signin.aws`)
}

/** An environment variable's trimmed value, or `undefined` when it is unset or blank. */
function envValue(name: string): string | undefined {
  return readEnv(name)?.trim() || undefined
}

/**
 * Throws unless the connector addresses the branch the relay variables describe: the one
 * `AMPLIFY_BACKEND_BRANCH_ARN` names.
 */
function assertRelayBranch(branchArn: string): void {
  const relayed = 'it connects through the Postgres relay'
  const environmentArn = readEnv(BACKEND_BRANCH_ARN_ENV)?.trim()
  if (!environmentArn) {
    throw new Error(
      `createDatabaseConnector() needs ${BACKEND_BRANCH_ARN_ENV}, the branch they describe, while ${relayed}.`
    )
  }
  if (branchArn !== environmentArn) {
    throw new Error(
      `createDatabaseConnector() got branch "${branchArn}", but ${relayed} for ` +
        `${BACKEND_BRANCH_ARN_ENV} "${environmentArn}".`
    )
  }
}

/** `raw` as a Sign-In base URL: `https:` (or `http:` to loopback), with no query or fragment. */
function parseSignInEndpoint(raw: string): URL {
  const invalid = (why: string) =>
    new Error(
      `createDatabaseConnector() needs ${SIGNIN_OVERRIDE_ENV.signInEndpoint} to be ${why}, got "${raw}".`
    )
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw invalid('an absolute URL')
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw invalid('an https:// URL')
  if (url.search || url.hash) throw invalid('a URL without a query or fragment')
  // The response is a database password, so it must not travel in plaintext.
  assertSecureTransport(url, SIGNIN_OVERRIDE_ENV.signInEndpoint)
  return url
}

/**
 * The half-lifetime rule: how long before expiry to stop serving a token that had `lifetimeMs`
 * left when it arrived: {@link TOKEN_REFRESH_MARGIN_MS}, or half the lifetime when that is shorter.
 * It is never negative, so the cache stops serving a token no later than its `expiresAt`, even one
 * that arrives already expired (a local clock ahead of the service's).
 */
function refreshMarginMs(lifetimeMs: number): number {
  return Math.min(TOKEN_REFRESH_MARGIN_MS, Math.max(0, lifetimeMs / 2))
}

/** Whether `value` is a TCP port number. */
function isPort(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 65_535
}

function nonEmpty(value: unknown): value is string {
  return typeof value === 'string' && value !== ''
}

/** `path` under `base`'s path: `https://h/prefix?q` and `v1/token` give `/prefix/v1/token`. */
function urlUnder(base: URL, path: string): URL {
  const dir = new URL(base.origin)
  dir.pathname = `${trimTrailingSlashes(base.pathname)}/`
  return new URL(path, dir)
}

/**
 * `value` without its trailing slashes. A loop, not `/\/+$/`: that regex backtracks quadratically
 * on a long run of slashes that does not end the string.
 */
function trimTrailingSlashes(value: string): string {
  let end = value.length
  while (end > 0 && value.charCodeAt(end - 1) === 0x2f) end--
  return value.slice(0, end)
}

function readEnv(name: string): string | undefined {
  return typeof process === 'undefined' ? undefined : process.env[name]
}

/** The resource of a branch ARN. */
const BRANCH_RESOURCE = /^app\/[^/]+\/environment\/[^/]+\/branch\/[^/]+$/

/**
 * The partition and region of a branch ARN. Only the shape the connector relies on is checked
 * here; the service validates the rest.
 */
function parseBranchArn(arn: string): { partition: string; region: string } {
  const parts = arn.split(':')
  const [prefix, partition, service, region, , resource] = parts
  if (
    parts.length !== 6 ||
    prefix !== 'arn' ||
    !partition ||
    service !== AMPLIFYGEN3_SERVICE ||
    !region ||
    !BRANCH_RESOURCE.test(resource ?? '')
  ) {
    throw new Error(
      'createDatabaseConnector() needs a branch ARN ' +
        '(arn:aws:amplifygen3:<region>:<account>:app/<app>/environment/<environment>/branch/<branch>), ' +
        `got "${arn}".`
    )
  }
  return { partition, region }
}

async function readJson(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return undefined
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}
