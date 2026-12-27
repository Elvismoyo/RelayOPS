import { test } from 'node:test'
import assert from 'node:assert/strict'
import { api } from '../api.ts'
import type { Query } from '../api.ts'
import { relayopsApi } from '../../src/api/relayopsApi.ts'
import { workspace } from '../../src/model/store.ts'
import { createDemo } from '../../src/model/demo.ts'

const url = 'https://relay.test/api'
const hub = 'tenant-bk-north'
const headers = {
  'oai-authenticated-user-id': 'test-operator',
  'x-tenant-id': hub,
  'Content-Type': 'application/json',
}
const key = { 'If-Match': '"5"', 'Idempotency-Key': crypto.randomUUID() }
const noDB: Query = async () => {
  throw Error('Database should not be contacted')
}
test('API denies missing identity and cross-origin writes', async () => {
  assert.equal((await api(new Request(url + '/tenants'), noDB)).status, 401)
  assert.equal((await api(new Request(url + '/connect', { method: 'POST' }), noDB)).status, 401)
  assert.equal(
    (
      await api(
        new Request(url + '/dispatches', {
          headers: { ...headers, ...key, Origin: 'https://other.test' },
          method: 'POST',
        }),
        noDB,
      )
    ).status,
    403,
  )
})
test('API validates revisions, deltas and reasons before touching the database', async () => {
  const path = url + '/inventory/sku-101/adjust'
  for (const [h, data, status] of [
    [headers, { delta: 1 }, 428],
    [{ ...headers, ...key }, { delta: -3 }, 400],
    [{ ...headers, ...key }, { delta: 99999 }, 400],
  ] as const) {
    assert.equal(
      (await api(new Request(path, { headers: h, body: JSON.stringify(data), method: 'PATCH' }), noDB))
        .status,
      status,
    )
  }
})
test('real browser adapter sends versioned commands to the edge handler', async () => {
  const local = createDemo()
  const calls: unknown[][] = []
  const db: Query = async (sql, args = []) => {
    if (sql.includes('ORDER BY name')) return (await local.list()).map((t) => ({ ...t }))
    if (sql.includes('overview'))
      return [{ snapshot: { ...(await local.load(hub)), revision: 5 + calls.length } }]
    if (sql.includes('apply_change')) {
      calls.push(args)
      return [{ value: { id: 'sku-101' } }]
    }
    return [{ revision: 5 }]
  }
  const client = relayopsApi(url, async (p, init) => {
    const req = new Request(p, init)
    req.headers.set('oai-authenticated-user-id', 'sample-actor')
    return api(req, db)
  })
  assert.equal((await client.health()).database, 'Neon Postgres')
  const { info, hubs } = await client.connect()
  assert.equal(info.mode, 'showcase')
  assert.equal(info.canResetHub, false)
  assert.deepEqual(hubs, await local.list())
  const store = workspace(client)
  assert.ok(await store.start())
  assert.ok((await store.save(hub, { kind: 'adjust', id: 'sku-101', delta: 1 }, 5)).ok)
  assert.equal(calls.length, 1)
  assert.equal(calls[0][0], hub)
  assert.notEqual(calls[0][1], 'sample-actor')
  assert.equal(calls[0][2].length, 36)
  assert.deepEqual(calls[0].slice(3), [5, 'adjust', 'sku-101', '{"delta":1}'])
  assert.equal(store.snapshot().data?.revision, 6)
})
