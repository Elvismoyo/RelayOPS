import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { once } from 'node:events'
import { prisma } from '../src/db.js'
import { createApp } from '../src/app.js'
import { relayopsApi, Conflict } from '../../src/api/relayopsApi.ts'
import { workspace } from '../../src/model/store.ts'
import { assertHub } from '../../src/model/rules.ts'
import { setTimeout as delay } from 'node:timers/promises'

const url = new URL(process.env.DATABASE_URL ?? 'postgres://invalid')
if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.searchParams.has('host'))
  throw Error('Integration tests require a local, disposable PostgreSQL database.')
const key = randomBytes(32).toString('base64url')
const id = 'test-' + randomUUID()
const sku = id + '-sku',
  courier = id + '-courier'
const servers: Server[] = []
let base: string, other: string, sandbox: string
const policy = {
  showcase: false,
  operators: JSON.stringify([
    { id: 'ops', tenantIds: [id], tokenHash: createHash('sha256').update(key).digest('hex') },
  ]),
}
async function run(options: { showcase: boolean; operators?: string }) {
  const server = createApp(options).listen(0, '127.0.0.1')
  servers.push(server)
  await once(server, 'listening')
  return 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/api'
}
before(async () => {
  await prisma.tenant.create({
    data: {
      id,
      name: 'Test hub',
      regionCode: id,
      activeHubAddress: 'Synthetic',
      inventory: {
        create: {
          id: sku,
          skuCode: 'TEST',
          name: 'Crate',
          category: 'Test',
          unitsOnHand: 20,
          reorderThreshold: 3,
        },
      },
      couriers: { create: { id: courier, fullName: 'Sample Rider', vehicle: 'E-Bike', maxCapacity: 1 } },
    },
  })
  base = await run(policy)
  other = await run(policy)
  sandbox = await run({ showcase: true })
})
after(async () => {
  for (const server of servers) {
    server.close()
    server.closeAllConnections()
  }
  // Delete only the test's unique tenant and its own children.
  await prisma.tenant.deleteMany({ where: { id } })
  await prisma.$disconnect()
})
const headers = () => ({
  'x-tenant-id': id,
  Authorization: 'Bearer ' + key,
  'Content-Type': 'application/json',
})
// The optional private Node API is tested separately from the keyless browser.
const api = (url = base) =>
  relayopsApi(url, (input, init) => {
    const auth = new Headers(init?.headers)
    auth.set('Authorization', 'Bearer ' + key)
    return fetch(input, { ...init, headers: auth })
  })
const payload = {
  skuId: sku,
  recipientOrg: 'Sample Depot',
  quantity: 4,
  destinationZone: 'Brooklyn',
  priority: 'STANDARD' as const,
  courierId: courier,
}
test('an operator sees only authorized hubs and showcase mode cannot access protected hubs', async () => {
  assert.equal((await fetch(base + '/tenants')).status, 401)
  assert.equal((await fetch(sandbox + '/overview', { headers: headers() })).status, 403)
  assert.equal(
    (await fetch(base + '/overview', { headers: { ...headers(), 'x-tenant-id': 'tenant-bk-north' } }))
      .status,
    403,
  )
  assert.deepEqual(
    (await api().list()).map((h) => h.id),
    [id],
  )
  assert.equal((await api().health()).mode, 'protected')
  const data = await api().load(id)
  assertHub(data, id)
  assert.equal(data.revision, 0)
})
test('missing preconditions, invalid input and cross-hub IDs cannot change state', async () => {
  const r = await fetch(base + '/dispatches', {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify(payload),
  })
  assert.equal(r.status, 428)
  await assert.rejects(
    api().write(id, { kind: 'create', payload: { ...payload, quantity: 0 } }, 0),
    /Invalid/,
  )
  await assert.rejects(api().write(id, { kind: 'adjust', id: sku, delta: -3 }, 0), /Invalid/)
  await assert.rejects(
    api().write(id, { kind: 'create', payload: { ...payload, skuId: 'sku-101' } }, 0),
    /SKU not found/,
  )
  await assert.rejects(
    api().write(id, { kind: 'create', payload: { ...payload, courierId: 'cour-01' } }, 0),
    /Courier not found/,
  )
  await assert.rejects(
    api().write(id, { kind: 'create', payload: { ...payload, quantity: 25 } }, 0),
    Conflict,
  )
  assert.equal((await api().load(id)).revision, 0)
})
test('two simultaneous queue requests reserve stock and capacity exactly once', async () => {
  const calls = await Promise.allSettled(
    [api(), api(other)].map((client) => client.write(id, { kind: 'create', payload }, 0)),
  )
  assert.equal(calls.filter((r) => r.status === 'fulfilled').length, 1)
  assert.ok(calls.some((r) => r.status === 'rejected' && r.reason instanceof Conflict))
  await assert.rejects(api().write(id, { kind: 'create', payload }, 1), /no open capacity/)
  const data = await api().load(id)
  assert.equal(data.inventory[0].unitsOnHand, 16)
  assert.equal(data.couriers[0].activeLoadCount, 1)
  assert.equal(data.dispatches.length, 1)
  assert.equal(data.auditEvents.length, 2)
  assert.equal(data.revision, 1)
})
test('duplicate submission with one request key is replayed, never reapplied', async () => {
  const h = { ...headers(), 'Idempotency-Key': randomUUID(), 'If-Match': '"1"' }
  const call = (amount: number) =>
    fetch(base + '/inventory/' + sku + '/restock', {
      headers: h,
      method: 'PATCH',
      body: JSON.stringify({ amount }),
    })
  const replies = await Promise.all([call(2), call(2)])
  assert.deepEqual(
    replies.map((r) => r.status),
    [200, 200],
  )
  assert.deepEqual(await replies[0].json(), await replies[1].json())
  assert.equal((await call(3)).status, 409)
  assert.equal((await api().load(id)).inventory[0].unitsOnHand, 18)
})
test('the second pickup cannot skip in-transit or release the slot twice', async () => {
  const job = (await api().load(id)).dispatches[0].id
  const pair = await Promise.allSettled(
    [api(), api()].map((client) => client.write(id, { kind: 'advance', id: job, from: 'QUEUED' }, 2)),
  )
  assert.equal(pair.filter((r) => r.status === 'fulfilled').length, 1)
  const picked = await api().load(id)
  assert.equal(picked.dispatches[0].status, 'IN_TRANSIT')
  assert.equal(picked.couriers[0].activeLoadCount, 1)
  await api().write(id, { kind: 'advance', id: job, from: 'IN_TRANSIT' }, 3)
  const delivered = await api().load(id)
  assert.equal(delivered.couriers[0].activeLoadCount, 0)
  assert.equal(delivered.dispatches[0].status, 'DELIVERED')
})
test('a real PostgreSQL error after reservation rolls the transaction back', async () => {
  const data = await api().load(id)
  // Simulate a DB constraint failure without schema changes. The insert collides on a primary key.
  await assert.rejects(
    prisma.$transaction(async (tx) => {
      await tx.inventorySku.update({ where: { id: sku }, data: { unitsOnHand: { decrement: 1 } } })
      await tx.courier.update({ where: { id: courier }, data: { activeLoadCount: { increment: 1 } } })
      await tx.tenant.create({
        data: { id, name: 'Duplicate', regionCode: id, activeHubAddress: 'Synthetic' },
      })
    }),
  )
  assert.deepEqual(await api().load(id), data)
})
test('two client stores on separate API instances converge without manual refresh', async () => {
  const first = workspace(api()),
    second = workspace(api(other))
  await Promise.all([first.start(), second.start()])
  const prev = second.snapshot().data!.revision!
  const stop = second.watch()
  try {
    await delay(100)
    assert.equal(
      (await first.save(id, { kind: 'adjust', id: sku, delta: -3, reason: 'Cycle count' })).ok,
      true,
    )
    for (let n = 0; n < 60 && second.snapshot().data?.revision === prev; n++) await delay(100)
    assert.equal(second.snapshot().data?.revision, prev + 1)
    assert.equal(second.snapshot().data?.inventory[0].unitsOnHand, 15)
    assert.equal((await second.save(id, { kind: 'restock', id: sku, amount: 12 }, prev)).ok, false)
  } finally {
    stop()
  }
})
