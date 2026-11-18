import { createDatabaseConnector } from '@aws-amplifygen3/db-js'
import postgres from 'postgres'

const db = createDatabaseConnector()

export const sql = postgres(await db.postgresJsOptions())
