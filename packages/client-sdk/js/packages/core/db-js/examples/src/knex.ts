import { createDatabaseConnector } from '@aws-amplifygen3/db-js'
import knex from 'knex'

const db = createDatabaseConnector()
const { max, idleTimeoutMillis, ...connection } = await db.pgConfig()

export const query = knex({
  client: 'pg',
  connection,
  pool: { min: 0, max, idleTimeoutMillis },
})
