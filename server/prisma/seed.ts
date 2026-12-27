// Optional for local development. The app also creates missing demo hubs on first connect.
import 'dotenv/config'
import { prisma } from '../src/db.js'
import { connectShared } from '../src/showcase.js'

try {
  const hubs = await connectShared()
  console.log('Shared demo hubs ready:', hubs.map((h) => h.name).join(', '))
} catch (err) {
  console.error(
    'Check the database connection, schema and reserved demo identifiers.',
    (err as { code?: string }).code ?? '',
  )
  process.exitCode = 1
} finally {
  await prisma.$disconnect()
}
