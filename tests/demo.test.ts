import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createDemo } from '../src/model/demo.ts'
import { TENANTS } from '../src/data/mockTenants.ts'
import {
  assertHub,
  assertTenants,
  eligible,
  isLow,
  matchesDispatch,
  validate,
  type CreateDispatchInput,
} from '../src/model/rules.ts'
import { csvCell, stockState } from '../src/model/display.ts'

const bk = TENANTS[0].id
const qn = TENANTS[1].id
const clock = () => Date.UTC(2026, 11, 25, 15)
const payload: CreateDispatchInput = {
  recipientOrg: 'Example Clinic',
  destinationZone: 'Custom Area',
  skuId: 'sku-101',
  quantity: 5,
  courierId: null,
  priority: 'STANDARD',
}

test('each demo hub has a valid snapshot and returns detached records', async () => {
  const service = createDemo(clock)
  const hubs = await service.list()
  assertTenants(hubs)
  assert.throws(() => assertTenants([...hubs, hubs[0]]))
  for (const { id } of hubs) {
    const data = await service.load(id)
    assertHub(data, id)
    data.inventory[0].unitsOnHand = 789
    assert.notEqual((await service.load(id)).inventory[0].unitsOnHand, 789)
  }
  await assert.rejects(service.load('unknown'), /unavailable/)
})

test('reject a mixed-tenant, malformed or duplicate record before rendering', async () => {
  const data = await createDemo().load(bk)
  assert.throws(
    () => assertHub({ ...data, inventory: [{ ...data.inventory[0], tenantId: qn }] }, bk),
    /inventory/,
  )
  assert.throws(
    () => assertHub({ ...data, dispatches: [data.dispatches[0], data.dispatches[0]] }, bk),
    /dispatches/,
  )
  assert.throws(
    () => assertHub({ ...data, couriers: [{ ...data.couriers[0], activeLoadCount: -1 }] }, bk),
    /couriers/,
  )
  assert.throws(() => assertHub({ ...data, auditEvents: undefined }, bk), /auditEvents/)
  assert.throws(
    () => assertHub({ ...data, dispatches: [{ ...data.dispatches[0], status: 'UNKNOWN' }] }, bk),
    /dispatches/,
  )
})

test('pool pickup takes one slot, delivery frees it, and inventory is debited only once', async () => {
  const api = createDemo(clock)
  const initial = await api.load(bk)
  const queens = await api.load(qn)
  const expected = initial.inventory[0].unitsOnHand - payload.quantity
  await api.write(bk, { kind: 'create', payload })
  const queued = await api.load(bk)
  const { id, courierId, status } = queued.dispatches[0]
  assert.equal(status, 'QUEUED')
  assert.equal(courierId, null)
  assert.equal(queued.inventory[0].unitsOnHand, expected)
  assert.deepEqual(queued.couriers, initial.couriers)
  await api.write(bk, { kind: 'advance', id, from: 'QUEUED' })
  const traveling = await api.load(bk)
  const courier = traveling.dispatches[0].courierId
  assert.ok(courier)
  assert.equal(traveling.dispatches[0].status, 'IN_TRANSIT')
  const index = traveling.couriers.findIndex((c) => c.id === courier)
  assert.equal(traveling.couriers[index].activeLoadCount, initial.couriers[index].activeLoadCount + 1)
  await api.write(bk, { kind: 'advance', id, from: 'IN_TRANSIT' })
  const done = await api.load(bk)
  assert.equal(done.dispatches[0].status, 'DELIVERED')
  assert.equal(done.inventory[0].unitsOnHand, expected)
  assert.deepEqual(done.couriers, initial.couriers)
  assert.deepEqual(
    done.auditEvents.slice(0, 4).map((e) => e.action),
    ['DISPATCH_DELIVERED', 'DISPATCH_IN_TRANSIT', 'DISPATCH_CREATED', 'STOCK_REMOVED'],
  )
  assert.deepEqual(done.auditEvents.slice(4), initial.auditEvents)
  assert.deepEqual(await api.load(qn), queens)
  api.reset!()
  assert.deepEqual(await api.load(bk), initial)
})

test('a pre-assigned job can be picked up when it holds the last slot', async () => {
  const api = createDemo()
  const courier = (await api.load(bk)).couriers[0]
  const assigned = { ...payload, courierId: courier.id, quantity: 1 }
  for (let i = courier.activeLoadCount; i < courier.maxCapacity; i++)
    await api.write(bk, { kind: 'create', payload: assigned })
  const full = await api.load(bk)
  assert.equal(eligible(full.couriers[0]), false)
  await assert.rejects(api.write(bk, { kind: 'create', payload: assigned }), /capacity/)
  assert.deepEqual(await api.load(bk), full)
  await api.write(bk, { kind: 'advance', id: full.dispatches[0].id, from: 'QUEUED' })
  assert.equal((await api.load(bk)).couriers[0].activeLoadCount, courier.maxCapacity)
})

test('a full fleet prevents pool pickup without changing stock or history', async () => {
  const api = createDemo()
  for (const c of (await api.load(bk)).couriers) {
    for (let i = c.activeLoadCount; i < c.maxCapacity; i++)
      await api.write(bk, { kind: 'create', payload: { ...payload, courierId: c.id, quantity: 1 } })
  }
  const before = await api.load(bk)
  const pool = before.dispatches.find((d) => d.status === 'QUEUED' && !d.courierId)!
  await assert.rejects(api.write(bk, { kind: 'advance', id: pool.id, from: 'QUEUED' }), /No courier/)
  assert.deepEqual(await api.load(bk), before)
})

test('invalid quantities, off-shift couriers and cross-hub SKUs never change data', async () => {
  const api = createDemo()
  const data = await api.load(qn)
  const unavailable = data.couriers.find((c) => c.status === 'OFF_SHIFT')!
  const sku = data.inventory[0]
  const overrides = [
    { quantity: 0 },
    { quantity: 1.1 },
    { quantity: sku.unitsOnHand + 1 },
    { quantity: -4 },
    { quantity: NaN },
    { destinationZone: ' ' },
    { recipientOrg: 'x' },
    { courierId: unavailable.id },
    { skuId: 'sku-101' },
  ]
  for (const diff of overrides)
    await assert.rejects(
      api.write(qn, { kind: 'create', payload: { ...payload, skuId: sku.id, ...diff } }),
    )
  assert.deepEqual(await api.load(qn), data)
})

test('exception, delivered and stale status actions are blocked', async () => {
  const api = createDemo()
  const before = await api.load(qn)
  for (const from of ['EXCEPTION', 'DELIVERED'] as const) {
    const { id } = before.dispatches.find((d) => d.status === from)!
    await assert.rejects(api.write(qn, { kind: 'advance', id, from }), /cannot advance/)
  }
  const row = before.dispatches.find((d) => d.status === 'IN_TRANSIT')!
  await assert.rejects(api.write(qn, { kind: 'advance', id: row.id, from: 'QUEUED' }))
  assert.deepEqual(await api.load(qn), before)
})

test('stock removal needs a reason, allows zero remaining and records both balances', async () => {
  const api = createDemo()
  const item = (await api.load(bk)).inventory[0]
  const change = { kind: 'adjust' as const, id: item.id, delta: -item.unitsOnHand }
  await assert.rejects(api.write(bk, change), /reason/)
  await api.write(bk, { ...change, reason: 'Cycle Count Shrinkage' })
  const data = await api.load(bk)
  assert.equal(stockState(data.inventory[0]), 'Out of stock')
  assert.equal(data.auditEvents[0].previousState?.unitsOnHand, item.unitsOnHand)
  assert.equal(data.auditEvents[0].nextState?.unitsOnHand, 0)
  assert.equal(data.auditEvents[0].nextState?.reason, 'Cycle Count Shrinkage')
  await assert.rejects(api.write(bk, { ...change, reason: 'Count' }), /on hand/)
  await assert.rejects(api.write(bk, { kind: 'create', payload }), /stock/)
  await api.write(bk, { kind: 'restock', id: item.id, amount: item.reorderThreshold })
  assert.equal(isLow((await api.load(bk)).inventory[0]), true)
  await api.write(bk, { kind: 'adjust', id: item.id, delta: 1 })
  assert.equal(isLow((await api.load(bk)).inventory[0]), false)
})

test('both replenishment paths validate the whole-number limit', async () => {
  const data = await createDemo().load(bk)
  const id = data.inventory[0].id
  for (const amount of [0, NaN, 1.4, 5001, Infinity]) {
    assert.ok(validate(data, { kind: 'restock', id, amount }))
    assert.ok(validate(data, { kind: 'adjust', id, delta: amount }))
  }
  assert.ok(validate(data, { kind: 'restock', id, amount: -1 }))
  assert.equal(validate(data, { kind: 'adjust', id, delta: 5000 }), null)
})

test('manifest search matches a displayed name or status regardless of case', async () => {
  const row = (await createDemo().load(bk)).dispatches[0]
  assert.ok(matchesDispatch(row, '  NORTHSIDE  '))
  assert.ok(matchesDispatch(row, 'in transit'))
  assert.ok(matchesDispatch(row, '4812'))
  assert.ok(!matchesDispatch(row, 'delivered'))
})

test('CSV preserves quoted names and neutralizes formula-like prefixes', () => {
  assert.equal(csvCell('West, "Clinic"'), '"West, ""Clinic"""')
  assert.equal(csvCell(51), '"51"')
  for (const value of ['=2+3', ' +324', '@name', '-3', '\tA', '\rB', '\nC'])
    assert.ok(csvCell(value).startsWith('"\''))
})
