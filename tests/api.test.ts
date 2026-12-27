import assert from 'node:assert/strict'
import { test } from 'node:test'
import { relayopsApi, UnconfirmedWrite } from '../src/api/relayopsApi.ts'
import type { CreateDispatchInput } from '../src/model/rules.ts'

const base = 'https://example.test/api'
const hub = 'tenant-bk-north'
const change = { kind: 'adjust', id: 'sku/123', delta: -3, reason: 'Cycle Count Shrinkage' } as const

test('all six endpoints keep the original methods, tenant scope, paths and wire bodies', async () => {
  const calls: { path: string; method: string; tenant: string | null; body: unknown }[] = []
  const api = relayopsApi(base + '/', async (input, init) => {
    const request = new Request(input, init)
    assert.equal(request.headers.get('Content-Type'), 'application/json')
    const body = await request.text()
    calls.push({
      path: request.url.slice(base.length),
      method: request.method,
      tenant: request.headers.get('x-tenant-id'),
      body: body ? JSON.parse(body) : undefined,
    })
    return Response.json({})
  })
  const payload: CreateDispatchInput = {
    recipientOrg: 'New Clinic',
    destinationZone: 'Greenpoint',
    skuId: 'sku/123',
    quantity: 3,
    priority: 'EXPRESS',
    courierId: null,
  }
  await api.list()
  await api.load(hub)
  await api.write(hub, { kind: 'create', payload })
  await api.write(hub, { kind: 'advance', id: 'a/b#1', from: 'IN_TRANSIT' })
  await api.write(hub, change)
  await api.write(hub, { kind: 'restock', id: 'sku/123', amount: 50 })
  assert.deepEqual(calls, [
    { method: 'GET', path: '/tenants', tenant: null, body: undefined },
    { method: 'GET', path: '/overview', tenant: hub, body: undefined },
    { method: 'POST', path: '/dispatches', tenant: hub, body: payload },
    { method: 'PATCH', path: '/dispatches/a%2Fb%231/status', tenant: hub, body: undefined },
    {
      method: 'PATCH',
      path: '/inventory/sku%2F123/adjust',
      tenant: hub,
      body: { delta: -3, reason: change.reason },
    },
    { method: 'PATCH', path: '/inventory/sku%2F123/restock', tenant: hub, body: { amount: 50 } },
  ])
})

test('successful HTML fallback is never treated as valid JSON', async () => {
  const api = relayopsApi(base, async () => new Response('<html>Home</html>'))
  await assert.rejects(api.list(), /Expected JSON/)
  await assert.rejects(api.write(hub, change), UnconfirmedWrite)
})
test('a 204 response acknowledges a mutation', async () => {
  const api = relayopsApi(base, async () => new Response(null, { status: 204 }))
  await assert.doesNotReject(api.write(hub, change))
})
test('surface a validation response so the operator can correct the draft', async () => {
  const api = relayopsApi(base, async () =>
    Response.json({ error: 'Quantity too large' }, { status: 422 }),
  )
  await assert.rejects(
    api.write(hub, change),
    (e) => e instanceof Error && !(e instanceof UnconfirmedWrite) && e.message === 'Quantity too large',
  )
})
test('no automatic retry on transport failure or 5xx', async () => {
  for (const unavailable of [true, false]) {
    let count = 0
    const api = relayopsApi(base, async () => {
      count++
      if (unavailable) throw new TypeError('Offline')
      return new Response(null, { status: 503 })
    })
    await assert.rejects(api.write(hub, change), UnconfirmedWrite)
    assert.equal(count, 1)
  }
})
test('a read can be cancelled by its caller', async () => {
  let signal: AbortSignal | undefined
  const api = relayopsApi(base, async (_input, options) => {
    signal = options?.signal ?? undefined
    return Response.json([])
  })
  const ticket = new AbortController()
  await api.list(ticket.signal)
  ticket.abort()
  assert.equal(signal?.aborted, true)
})
