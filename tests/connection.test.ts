import { test } from 'node:test'
import assert from 'node:assert/strict'
import { connectWorkspace, directoryId } from '../src/model/connection.ts'
import { createDemo } from '../src/model/demo.ts'
import { workspace } from '../src/model/store.ts'

const base = 'https://example.test/api'
const demo = createDemo()
const hubs = (await demo.list()).map((h) => ({ ...h, id: 'demo-' + h.id }))
const config = {
  service: 'relayops',
  protocol: 2,
  mode: 'showcase',
  database: 'PostgreSQL',
  hubs,
  canResetHub: true,
}
const snapshot = { inventory: [], couriers: [], auditEvents: [], dispatches: [], revision: 3 }
const signal = () => new AbortController().signal

test('one keyless connect loads only the selected hub and keeps local edits separate', async () => {
  const local = workspace(createDemo())
  await local.start('tenant-qns-central')
  const localId = local.snapshot().hub!.id
  const sku = local.snapshot().data!.inventory[0]
  assert.ok((await local.save(localId, { kind: 'restock', id: sku.id, amount: 7 })).ok)
  const before = structuredClone(local.snapshot())
  const calls: string[] = []
  const shared = await connectWorkspace(base, localId, signal(), async (url, init) => {
    const req = new Request(url, init)
    assert.equal(req.headers.has('authorization'), false)
    assert.equal(req.cache, 'no-store')
    calls.push(req.method + ' ' + new URL(req.url).pathname)
    if (req.method === 'POST') {
      assert.deepEqual(await req.json(), {})
      return Response.json(config)
    }
    assert.equal(req.headers.get('x-tenant-id'), hubs[1].id)
    return Response.json(snapshot)
  })
  assert.deepEqual(calls, ['POST /api/connect', 'GET /api/overview'])
  assert.equal(shared.info?.canResetHub, true)
  assert.equal(shared.store.snapshot().link, 'online')
  assert.equal(shared.store.snapshot().data?.revision, 3)
  assert.equal(directoryId(shared.store.snapshot().hub!.id), localId)
  assert.deepEqual(local.snapshot(), before)
  assert.equal(local.snapshot().data!.inventory[0].unitsOnHand, sku.unitsOnHand + 7)
})
test('refuse an old function, a hosting fallback and an unversioned snapshot', async () => {
  for (const [reply, error] of [
    [
      () => Response.json({ error: 'Operator access is not configured.' }, { status: 503 }),
      /Deploy the function/,
    ],
    [() => new Response('<html>home</html>'), /Expected JSON/],
    [() => Response.json({ ...config, mode: 'protected' }), /shared demo/],
    [() => Response.json({ ...config, hubs: [] }), /No hubs/],
    [() => Response.json({ ...config, hubs: [hubs[0], hubs[0]] }), /invalid hub list/],
  ] as const) {
    await assert.rejects(
      connectWorkspace(base, undefined, signal(), async () => reply()),
      error,
    )
  }
  await assert.rejects(
    connectWorkspace(base, undefined, signal(), async (url) =>
      Response.json(url === base + '/connect' ? config : { ...snapshot, revision: undefined }),
    ),
    /versioned updates/,
  )
})
test('cancelling a slow connection cannot switch workspaces when its response arrives late', async () => {
  const pending = new AbortController()
  let overview: AbortSignal | undefined
  const task = connectWorkspace(base, undefined, pending.signal, async (url, init) => {
    if (url === base + '/connect') return Response.json(config)
    overview = init?.signal ?? undefined
    pending.abort()
    return Response.json(snapshot)
  })
  await assert.rejects(task, { name: 'AbortError' })
  assert.ok(overview?.aborted)
})
test('a fresh connection succeeds after a transient failure and reset carries the reviewed version', async () => {
  const calls: Request[] = []
  const send: typeof fetch = async (url, init) => {
    const req = new Request(url, init)
    calls.push(req)
    if (calls.length === 1) throw new TypeError('offline')
    return Response.json(
      req.url === base + '/connect'
        ? config
        : req.url === base + '/reset'
          ? { restored: true }
          : { ...snapshot, revision: calls.length > 4 ? 4 : 3 },
    )
  }
  await assert.rejects(connectWorkspace(base, undefined, signal(), send), /Unable to reach/)
  const { store } = await connectWorkspace(base, 'tenant-private', signal(), send)
  assert.equal(store.snapshot().hub?.id, hubs[0].id)
  assert.equal((await store.save(hubs[0].id, { kind: 'resetHub' }, 2)).ok, false)
  assert.equal(calls.length, 3)
  assert.ok((await store.save(hubs[0].id, { kind: 'resetHub' }, 3)).ok)
  const reset = calls[3]
  assert.equal(reset.method, 'POST')
  assert.equal(reset.headers.get('if-match'), '"3"')
  assert.ok(reset.headers.get('idempotency-key'))
  assert.equal(reset.headers.get('x-tenant-id'), hubs[0].id)
  assert.deepEqual(await reset.json(), { confirm: 'RESET_SHARED_HUB' })
  assert.equal(store.snapshot().data?.revision, 4)
})
