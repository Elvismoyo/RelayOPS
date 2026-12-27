import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import express from 'express'
import { connectWorkspace } from '../../src/model/connection.ts'
import { Conflict, relayopsApi } from '../../src/api/relayopsApi.ts'

// Run these tests in their own PostgreSQL schema, even on an already seeded local DB.
const url = new URL(process.env.DATABASE_URL ?? 'postgres://invalid')
if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.searchParams.has('host'))
  throw Error('Use a local disposable PostgreSQL instance for shared connection tests.')
const schema = 'relayops_test_' + randomUUID().replaceAll('-', '')
url.searchParams.set('schema', schema)
process.env.DATABASE_URL = url.href
// Simulate an old deployment. Neither value may affect the public function.
process.env.RELAYOPS_OPERATORS = '[]'
process.env.RELAYOPS_ACCESS = 'protected'
const { prisma } = await import('../src/db.js')
const { api: firebaseHandler } = await import('../src/index.js')
const bk = 'demo-tenant-bk-north',
  qns = 'demo-tenant-qns-central'
const privateId = 'tenant-bk-north'
let server: Server
let base: string
let created = false
before(async () => {
  const dir = fileURLToPath(new URL('..', import.meta.url))
  execFileSync(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'deploy'], {
    cwd: dir,
    env: process.env,
    stdio: 'pipe',
  })
  const current = await prisma.$queryRaw<Array<{ name: string }>>`SELECT current_schema()::text AS name`
  assert.equal(current[0]?.name, schema)
  created = true
  await prisma.tenant.createMany({
    data: [
      { id: privateId, name: 'Private Brooklyn', regionCode: 'NYC-BK01', activeHubAddress: 'Private' },
      {
        id: 'tenant-qns-central',
        name: 'Private Queens',
        regionCode: 'NYC-QN04',
        activeHubAddress: 'Private',
      },
      {
        id: 'unrelated',
        name: 'Another sandbox',
        regionCode: 'PRIVATE-TEST',
        sandbox: true,
        activeHubAddress: 'Unavailable',
      },
    ],
  })
  await prisma.inventorySku.create({
    data: {
      id: 'sku-101',
      tenantId: privateId,
      skuCode: 'TEST',
      name: 'Original',
      category: 'Private',
      unitsOnHand: 7,
      reorderThreshold: 3,
    },
  })
  // Use the exported Firebase handler, including the outer HTTP wrapper.
  server = express().use(firebaseHandler).listen(0, '127.0.0.1')
  await once(server, 'listening')
  base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/api'
})
after(async () => {
  server?.close()
  server?.closeAllConnections()
  if (created) await prisma.$executeRawUnsafe('DROP SCHEMA "' + schema + '" CASCADE')
  await prisma.$disconnect()
})
const client = () => relayopsApi(base)
const join = (preferred?: string) => connectWorkspace(base, preferred, new AbortController().signal)
test('Firebase ignores legacy operator settings and initializes two dedicated demo hubs only once', async () => {
  assert.equal((await client().health()).mode, 'showcase')
  const [first, second] = await Promise.all([join(), join('tenant-qns-central')])
  assert.equal(first.store.snapshot().hub?.id, bk)
  assert.equal(second.store.snapshot().hub?.id, qns)
  assert.equal(first.store.snapshot().data?.inventory.length, 12)
  assert.equal(second.store.snapshot().data?.inventory.length, 6)
  assert.equal(await prisma.tenant.count(), 5)
  assert.deepEqual(
    (await client().list()).map((h) => h.id),
    [bk, qns],
  )
  assert.equal((await client().load(bk)).dispatches.length, 20)
  assert.equal((await client().load(qns)).dispatches.length, 6)
})
test('legacy hubs and unrelated sandboxes are excluded from reads, writes, polling and reset', async () => {
  for (const id of [privateId, 'tenant-qns-central', 'unrelated']) {
    for (const [path, method] of [
      ['/overview', 'GET'],
      ['/changes?since=0', 'GET'],
      ['/reset', 'POST'],
      ['/inventory/sku-101/restock', 'PATCH'],
    ]) {
      const response = await fetch(base + path, {
        method,
        headers: {
          'x-tenant-id': id,
          'Content-Type': 'application/json',
          'If-Match': '"0"',
          'Idempotency-Key': randomUUID(),
        },
        body: method === 'GET' ? undefined : JSON.stringify({ confirm: 'RESET_SHARED_HUB', amount: 5 }),
      })
      assert.equal(response.status, 403)
    }
  }
  await assert.rejects(
    client().write(bk, { kind: 'restock', id: 'sku-101', amount: 5 }, 0),
    /SKU not found/,
  )
  assert.equal(
    (await prisma.inventorySku.findUniqueOrThrow({ where: { id: 'sku-101' } })).unitsOnHand,
    7,
  )
})
test('live changes persist through reconnect and a confirmed reset affects only the reviewed hub', async () => {
  const original = await client().load(bk)
  const other = await client().load(qns)
  const sku = original.inventory[0]
  const first = await join()
  const change = { kind: 'restock', id: sku.id, amount: 5 } as const
  assert.ok((await first.store.save(bk, change, 0)).ok)
  const reopened = await join()
  assert.equal(reopened.store.snapshot().data?.inventory[0].unitsOnHand, sku.unitsOnHand + 5)
  assert.equal(await client().wait(bk, 0, new AbortController().signal), 1)
  await assert.rejects(client().write(bk, { kind: 'resetHub' }, 0), Conflict)
  const headers = {
    'x-tenant-id': bk,
    'Content-Type': 'application/json',
    'If-Match': '"1"',
    'Idempotency-Key': randomUUID(),
  }
  const reset = (confirm: string) =>
    fetch(base + '/reset', { method: 'POST', headers, body: JSON.stringify({ confirm }) })
  assert.equal((await reset('')).status, 400)
  const results = await Promise.all([reset('RESET_SHARED_HUB'), reset('RESET_SHARED_HUB')])
  assert.deepEqual(
    results.map((r) => r.status),
    [200, 200],
  )
  const restored = await client().load(bk)
  assert.equal(restored.revision, 2)
  assert.equal(restored.inventory[0].unitsOnHand, sku.unitsOnHand)
  assert.deepEqual(await client().load(qns), other)
  assert.equal(await prisma.tenant.count(), 5)
  assert.equal((await prisma.tenant.findUniqueOrThrow({ where: { id: privateId } })).revision, 0)
  await assert.rejects(client().write(bk, change, 1), Conflict)
})
test('the function will never claim a conflicting or declassified tenant', async () => {
  await prisma.tenant.update({ where: { id: qns }, data: { sandbox: false } })
  await assert.rejects(join(), /already in use/)
  await assert.rejects(client().load(qns), /unavailable/)
  assert.equal((await prisma.tenant.findUniqueOrThrow({ where: { id: qns } })).sandbox, false)
  assert.equal(await prisma.dispatchBatch.count({ where: { tenantId: qns } }), 6)
})
