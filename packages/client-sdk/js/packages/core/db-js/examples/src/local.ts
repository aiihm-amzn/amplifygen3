import { createDatabaseConnector } from '@aws-amplifygen3/db-js'
import pg from 'pg'

// Stands in for wherever your framework puts `.env` values when it keeps them out of
// `process.env`, such as Vite's `import.meta.env`.
declare const env: { AMPLIFY_BACKEND_URL?: string }

// A deployed backend's URL is not used: in a deployment the connector uses
// AMPLIFY_BACKEND_BRANCH_ARN instead.
const db = createDatabaseConnector({ backendUrl: env.AMPLIFY_BACKEND_URL })

export const pool = new pg.Pool(await db.pgConfig())
