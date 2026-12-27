import { relayopsApi } from '../src/api/relayopsApi.ts'
import { connectWorkspace } from '../src/model/connection.ts'
import { setTimeout as delay } from 'node:timers/promises'

const base = (process.argv[2] ?? 'https://relayops-f5d94.web.app/api').replace(/\/+$/, '')
const ids = ['demo-tenant-bk-north', 'demo-tenant-qns-central']
async function verify() {
  const client = relayopsApi(base)
  const status = await client.health()
  if (status.mode !== 'showcase' || status.canResetHub !== true)
    throw Error('The API is still serving an older deployment. Check the function and Hosting rewrite.')
  // Normal first connect only. Never submit a dispatch, change stock or reset a hub.
  const session = await connectWorkspace(base, ids[0], AbortSignal.timeout(55000))
  const hubs = await client.list()
  for (const list of [hubs, session.store.snapshot().hubs]) {
    if (list.length !== ids.length || !ids.every((id) => list.some((h) => h.id === id)))
      throw Error('Expected exactly the two shared demo hubs.')
  }
  for (const id of ids) {
    const store = session.store
    if (store.snapshot().hub?.id !== id && !(await store.select(id)))
      throw Error(store.snapshot().error || 'Could not open the second hub.')
    const { data, hub } = store.snapshot()
    if (!data.inventory.length || !data.couriers.length)
      throw Error('A shared hub is missing inventory or couriers.')
    await client.wait(id, data.revision, AbortSignal.timeout(12000))
    console.log(
      'OK · ' +
        hub.name +
        ' · ' +
        data.inventory.length +
        ' SKUs · ' +
        data.couriers.length +
        ' couriers',
    )
  }
  console.log('Live demo verified at ' + base.replace(/\/api$/, '/') + '?live=1')
}
for (let i = 0; i < 3; i++) {
  try {
    await verify()
    break
  } catch (error) {
    console.error('Workspace check failed. ' + error.message)
    if (i === 2) {
      console.error(
        'Inspect the api function logs and database configuration, then run npm run verify:live.',
      )
      process.exitCode = 1
    } else await delay(3000 * (i + 1))
  }
}
