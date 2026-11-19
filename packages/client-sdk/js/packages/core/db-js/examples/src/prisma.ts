import { createDatabaseConnector } from '@aws-amplifygen3/db-js'
import { PrismaPg } from '@prisma/adapter-pg'

const db = createDatabaseConnector()

// Hand it to your generated client: `new PrismaClient({ adapter })`.
export const adapter = new PrismaPg(await db.pgConfig())
