import { createDatabaseConnector } from '@aws-amplifygen3/db-js'
import { Kysely } from 'kysely'
import { PostgresDialect } from 'kysely'
import pg from 'pg'

interface Database {
  todos: { id: number; title: string }
}

const db = createDatabaseConnector()

export const kysely = new Kysely<Database>({
  dialect: new PostgresDialect({ pool: new pg.Pool(await db.pgConfig()) }),
})
