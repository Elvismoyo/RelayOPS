import 'dotenv/config'
import { createApp } from './app.js'
import { prisma } from './db.js'
const port = Number(process.env.PORT) || 4000
const server = createApp().listen(port, '127.0.0.1', () =>
  console.log('RelayOPS API listening on http://127.0.0.1:' + port),
)
for (const signal of ['SIGTERM', 'SIGINT'])
  process.once(signal, () => server.close(() => void prisma.$disconnect()))
