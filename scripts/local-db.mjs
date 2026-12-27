// One local password for Docker Compose and Prisma. Keep it out of logs and Git.
import { randomBytes } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'

const file = new URL('../server/.env', import.meta.url)
const sample = readFileSync(new URL('../server/.env.example', import.meta.url), 'utf8')
const password = randomBytes(24).toString('hex')
const local = sample
  .replace(/^POSTGRES_PASSWORD=$/m, 'POSTGRES_PASSWORD=' + password)
  .replace(/^DATABASE_URL=$/m, 'DATABASE_URL=postgresql://relay:' + password + '@127.0.0.1:55432/relayops')

try {
  writeFileSync(file, local, { flag: 'wx', mode: 0o600 })
  console.log('Created server/.env for local PostgreSQL. Keep it on this computer.')
} catch (error) {
  if (error.code !== 'EEXIST') throw error
  console.log('Kept your existing server/.env. Check its local database settings before migrating.')
}
