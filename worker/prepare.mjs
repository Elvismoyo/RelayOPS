// For a new isolated Neon branch only. Run this once, with an administrative
// migration role. The runtime login gets privileges only on "showcase".
import { readFileSync } from 'node:fs'
import { fixtures } from '../src/model/fixtures.ts'
import { TENANTS } from '../src/data/mockTenants.ts'
const file = (name) => readFileSync(new URL(name, import.meta.url), 'utf8')
const statements = ['CREATE SCHEMA showcase', 'SET LOCAL search_path = showcase, pg_catalog']
for (const name of ['20261205161157_init', '20261226000100_hub_revisions']) {
  const sql = file('../server/prisma/migrations/' + name + '/migration.sql')
  statements.push(
    ...sql
      .replace(/^--.*$/gm, '')
      .split(';')
      .map((s) => s.trim())
      .filter(Boolean),
  )
}
// Populate only the new schema. Use exactly the same fictional fixtures as the local UI.
const rows = { Tenant: [], InventorySku: [], Courier: [], DispatchBatch: [], AuditEvent: [] }
const now = Date.now()
for (const t of TENANTS) {
  const data = fixtures(t.id, now)
  rows.Tenant.push({ ...t, sandbox: true })
  rows.InventorySku.push(
    ...data.inventory.map((s) => ({ ...s, updatedAt: new Date(now).toISOString() })),
  )
  rows.Courier.push(...data.couriers)
  rows.DispatchBatch.push(
    ...data.dispatches.map(({ skuName, courierName, ...d }) => ({ ...d, createdAt: d.updatedAt })),
  )
  rows.AuditEvent.push(...data.auditEvents)
}
for (const [table, batch] of Object.entries(rows)) {
  const keys = Object.keys(batch[0])
    .map((k) => '"' + k + '"')
    .join(',')
  const value = JSON.stringify(batch).replaceAll("'", "''")
  statements.push(
    `INSERT INTO showcase."${table}" (${keys}) SELECT ${keys} FROM jsonb_populate_recordset(NULL::showcase."${table}", '${value}'::jsonb)`,
  )
}
statements.push(
  ...file('./routines.sql')
    .split('-- next routine')
    .map((s) => s.trim())
    .filter(Boolean),
)
if (process.argv.includes('--json')) console.log(JSON.stringify(statements))
else console.log('BEGIN;\n' + statements.join(';\n') + ';\nCOMMIT;')
