import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createDemo } from '../src/model/demo.ts'
import { workspace } from '../src/model/store.ts'
import { UnconfirmedWrite } from '../src/api/relayopsApi.ts'
import type { Change, HubOverviewResponse } from '../src/model/rules.ts'

const bk = 'tenant-bk-north',
  qn = 'tenant-qns-central'
const adjust = { kind: 'adjust', id: 'sku-101', delta: 2 } as const
function deferred<T>() {
  let resolve!: (data: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((accept, fail) => {
    resolve = accept
    reject = fail
  })
  return { promise, resolve, reject }
}

for (const outcome of ['success', 'error'] as const) {
  test(
    'late Brooklyn ' + outcome + ' cannot override Queens, even if the transport ignores abort',
    async () => {
      const api = createDemo()
      const original = await api.load(bk)
      const queens = await api.load(qn)
      const late = deferred<HubOverviewResponse>()
      let old: AbortSignal | undefined
      const view = workspace({
        ...api,
        load: async (id, signal) => {
          if (id === bk) {
            old = signal
            return late.promise
          }
          return queens
        },
      })
      const first = view.start()
      // Let the tenant list resolve. Brooklyn is now loading.
      await Promise.resolve()
      assert.equal(view.snapshot().hub?.id, bk)
      const next = view.select(qn)
      assert.equal(old?.aborted, true)
      assert.equal(view.snapshot().data, undefined)
      await next
      if (outcome === 'success') late.resolve(original)
      else late.reject(Error('Stale error'))
      await first
      assert.equal(view.snapshot().hub?.id, qn)
      assert.deepEqual(view.snapshot().data, queens)
      assert.equal(view.snapshot().error, '')
    },
  )
}

test('switching away clears the old hub snapshot before the new read completes', async () => {
  const api = createDemo()
  const slow = deferred<HubOverviewResponse>()
  const view = workspace({ ...api, load: async (id) => (id === bk ? api.load(id) : slow.promise) })
  await view.start()
  const next = view.select(qn)
  assert.equal(view.snapshot().data, undefined)
  assert.equal(view.snapshot().synced, undefined)
  slow.resolve(await api.load(bk))
  assert.equal(await next, false)
  assert.equal(view.snapshot().data, undefined)
  assert.match(view.snapshot().error, /different hub/)
})

test('a double submit sends one write and a pending change locks the hub selection', async () => {
  const api = createDemo()
  const wait = deferred<void>()
  let count = 0
  const view = workspace({
    ...api,
    write: async (id, delta) => {
      count++
      await wait.promise
      return api.write(id, delta)
    },
  })
  await view.start()
  const first = view.save(bk, adjust)
  assert.equal(view.snapshot().saving, true)
  assert.equal((await view.save(bk, adjust)).ok, false)
  assert.equal(await view.select(qn), false)
  assert.equal(await view.refresh(), false)
  wait.resolve()
  assert.deepEqual(await first, { ok: true, refreshed: true })
  assert.equal(count, 1)
  assert.equal(view.snapshot().data?.inventory[0].unitsOnHand, 142)
})

test('an old hub or stale step is rejected before sending a request', async () => {
  const api = createDemo()
  let writes = 0
  const view = workspace({
    ...api,
    write: async () => {
      writes++
    },
  })
  await view.start()
  assert.equal((await view.save(qn, adjust)).ok, false)
  assert.equal((await view.save(bk, { kind: 'advance', id: 'disp-901', from: 'QUEUED' })).ok, false)
  assert.equal(writes, 0)
})

test('a rejected create returns an explicit error and leaves the draft and snapshot reusable', async () => {
  const api = createDemo()
  const view = workspace({
    ...api,
    write: async () => {
      throw Error('Not enough stock')
    },
  })
  await view.start()
  const draft: Change = {
    kind: 'create',
    payload: {
      skuId: 'sku-101',
      recipientOrg: 'Lab 16',
      destinationZone: 'Maspeth',
      priority: 'EXPRESS',
      quantity: 5,
      courierId: null,
    },
  }
  const original = structuredClone(draft)
  const before = view.snapshot().data
  assert.deepEqual(await view.save(bk, draft), { ok: false, error: 'Not enough stock' })
  assert.deepEqual(draft, original)
  assert.equal(view.snapshot().data, before)
  assert.equal(view.snapshot().saving, false)
  assert.equal(view.snapshot().loading, false)
})

test('confirmed write followed by a failed read blocks resubmission until refresh', async () => {
  const api = createDemo()
  let reads = 0
  const view = workspace({
    ...api,
    load: async (id) => {
      if (++reads === 2) throw Error('Offline')
      return api.load(id)
    },
  })
  await view.start()
  assert.deepEqual(await view.save(bk, adjust), { ok: true, refreshed: false })
  assert.match(view.snapshot().error, /Saved, but refresh failed/)
  assert.equal((await view.save(bk, adjust)).ok, false)
  await view.refresh()
  assert.equal(view.snapshot().error, '')
  assert.equal(view.snapshot().data?.inventory[0].unitsOnHand, 142)
})

test('lost acknowledgement requires reconciling data before another change', async () => {
  const api = createDemo()
  let writes = 0
  const view = workspace({
    ...api,
    write: async (id, change) => {
      writes++
      await api.write(id, change)
      throw new UnconfirmedWrite('Check your data')
    },
  })
  await view.start()
  assert.deepEqual(await view.save(bk, adjust), { ok: false, error: 'Check your data' })
  assert.equal((await view.save(bk, adjust)).ok, false)
  assert.equal(writes, 1)
  await view.refresh()
  assert.equal(view.snapshot().data?.inventory[0].unitsOnHand, 142)
})

test('recover from an empty hub list without falling back to preloaded data', async () => {
  const api = createDemo()
  let first = true
  const view = workspace({ ...api, list: async () => (first ? [] : api.list()) })
  await view.start()
  assert.equal(view.snapshot().data, undefined)
  assert.match(view.snapshot().error, /No hubs/)
  first = false
  await view.refresh()
  assert.equal(view.snapshot().hub?.id, bk)
  assert.equal(view.snapshot().error, '')
})
