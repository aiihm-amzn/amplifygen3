import { createDatabaseConnector } from '@aws-amplifygen3/db-js'
import pg from 'pg'

const db = createDatabaseConnector()

export const pool = new pg.Pool(await db.pgConfig())
