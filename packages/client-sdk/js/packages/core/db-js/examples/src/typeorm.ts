import { createDatabaseConnector } from '@aws-amplifygen3/db-js'
import { DataSource } from 'typeorm'

const db = createDatabaseConnector()
const config = await db.pgConfig()

export const dataSource = new DataSource({
  type: 'postgres',
  host: config.host,
  port: config.port,
  username: config.user,
  database: config.database,
  password: config.password,
  ssl: config.ssl,
  poolSize: config.max,
  connectTimeoutMS: config.connectionTimeoutMillis,
  extra: { idleTimeoutMillis: config.idleTimeoutMillis },
  entities: [],
})
