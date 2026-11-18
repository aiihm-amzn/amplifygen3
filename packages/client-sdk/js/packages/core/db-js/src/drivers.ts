import type { DatabaseCredentials } from './connector'

// Every non-production branch of a customer shares one Aurora cluster and its connection limit,
// so pools stay small and give idle connections back.
const POOL_MAX = 5
const IDLE_TIMEOUT_MS = 30_000
// The first IAM login after the database has been idle has taken several seconds.
const CONNECT_TIMEOUT_MS = 15_000

/**
 * A node-postgres (`pg`) pool config for the branch database. It is also what Prisma's
 * `PrismaPg` takes and what the `pg.Pool` for Drizzle or Kysely is built from; TypeORM,
 * Sequelize and Knex take its values under their own option names.
 */
export interface PgPoolConfig {
  host: string
  port: number
  user: string
  database: string
  /** Called for each new connection; served from the connector's cache until the token nears expiry. */
  password: () => Promise<string>
  /**
   * Verify the server certificate and host name against Node's default trust store. `false` for a
   * server that speaks no TLS: a local development stack's.
   */
  ssl: { rejectUnauthorized: boolean } | false
  /** Default 5. */
  max: number
  /** Default 30 000. */
  idleTimeoutMillis: number
  /** Default 15 000. */
  connectionTimeoutMillis: number
}

/** Options for postgres.js (`postgres(options)`) for the branch database. */
export interface PostgresJsOptions {
  host: string
  port: number
  username: string
  database: string
  /** Called for each new connection; served from the connector's cache until the token nears expiry. */
  password: () => Promise<string>
  /**
   * Verify the server certificate and host name against Node's default trust store. `false` for a
   * server that speaks no TLS: a local development stack's.
   */
  ssl: 'verify-full' | false
  /** Default 5. */
  max: number
  /** Seconds; default 30. */
  idle_timeout: number
  /** Seconds; default 15. */
  connect_timeout: number
}

type CredentialsSource = () => Promise<DatabaseCredentials>

/** `tls` is false only for a server that speaks none. */
export async function pgConfig(
  credentials: CredentialsSource,
  tls: boolean
): Promise<PgPoolConfig> {
  const { host, port, user, database } = await credentials()
  return {
    host,
    port,
    user,
    database,
    password: async () => (await credentials()).password,
    ssl: tls ? { rejectUnauthorized: true } : false,
    max: POOL_MAX,
    idleTimeoutMillis: IDLE_TIMEOUT_MS,
    connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
  }
}

export async function postgresJsOptions(
  credentials: CredentialsSource,
  tls: boolean
): Promise<PostgresJsOptions> {
  const { host, port, user, database } = await credentials()
  return {
    host,
    port,
    username: user,
    database,
    password: async () => (await credentials()).password,
    ssl: tls ? 'verify-full' : false,
    max: POOL_MAX,
    idle_timeout: IDLE_TIMEOUT_MS / 1000,
    connect_timeout: CONNECT_TIMEOUT_MS / 1000,
  }
}
