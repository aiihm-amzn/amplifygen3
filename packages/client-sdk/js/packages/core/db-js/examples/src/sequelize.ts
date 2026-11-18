import { createDatabaseConnector } from '@aws-amplifygen3/db-js'
import { Sequelize } from 'sequelize'

const db = createDatabaseConnector()
const config = await db.pgConfig()

export const sequelize = new Sequelize({
  dialect: 'postgres',
  host: config.host,
  port: config.port,
  username: config.user,
  database: config.database,
  dialectOptions: { ssl: config.ssl, connectionTimeoutMillis: config.connectionTimeoutMillis },
  pool: { max: config.max, idle: config.idleTimeoutMillis },
  hooks: {
    // Sequelize passes a string password, so set a current token before each new connection.
    beforeConnect: async (connection) => {
      connection.password = await config.password()
    },
  },
})
