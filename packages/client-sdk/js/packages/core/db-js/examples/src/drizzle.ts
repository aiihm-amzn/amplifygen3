import { createDatabaseConnector } from '@aws-amplifygen3/db-js'
import { drizzle } from 'drizzle-orm/node-postgres'
import { drizzle as drizzlePostgresJs } from 'drizzle-orm/postgres-js'
import pg from 'pg'
import postgres from 'postgres'

const db = createDatabaseConnector()

// Over node-postgres:
export const orm = drizzle({ client: new pg.Pool(await db.pgConfig()) })

// Or over postgres.js:
export const ormPostgresJs = drizzlePostgresJs({ client: postgres(await db.postgresJsOptions()) })
