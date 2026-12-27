import { Conflict, UnconfirmedWrite } from '../api/relayopsApi.ts'
import { assertHub, assertTenants, validate } from './rules.ts'
import type { Change, HubOverviewResponse, RelayService } from './rules.ts'
import type { Tenant } from '../types/dispatch.ts'

export interface View {
  hubs: Tenant[]
  hub?: Tenant
  data?: HubOverviewResponse
  loading: boolean
  saving: boolean
  error: string
  synced?: number
  link?: 'syncing' | 'online' | 'retrying' | 'paused'
}
export type Result = { ok: true; refreshed: boolean } | { ok: false; error: string }
function explain(error: unknown) {
  return error instanceof Error ? error.message : 'Unable to complete the request.'
}

export function workspace(service: RelayService) {
  let state: View = { hubs: [], loading: true, saving: false, error: '' }
  const observers = new Set<() => void>()
  function publish(patch: Partial<View>) {
    state = { ...state, ...patch }
    for (const observe of observers) observe()
  }
  let pending: AbortController | undefined
  // Invalidate the old request synchronously. Some transports ignore abort,
  // so use the controller's identity as a second guard when a read resolves.
  function latest() {
    pending?.abort()
    pending = new AbortController()
    return pending
  }
  async function read(hub: Tenant, afterWrite = false) {
    const ticket = latest()
    const same = hub.id === state.hub?.id
    publish({ hub, loading: true, error: '', ...(!same && { data: undefined, synced: undefined }) })
    try {
      const data = await service.load(hub.id, ticket.signal)
      if (pending !== ticket) return false
      assertHub(data, hub.id)
      if (service.wait && (!Number.isSafeInteger(data.revision) || Number(data.revision) < 0))
        throw Error('This server does not support versioned updates.')
      publish({
        data,
        ...(service.wait && { link: 'online' as const }),
        synced: Date.now(),
        loading: false,
        saving: false,
      })
      return true
    } catch (e) {
      if (pending !== ticket) return false
      publish({
        loading: false,
        saving: false,
        error: (afterWrite ? 'Saved, but refresh failed. Do not repeat the change. ' : '') + explain(e),
      })
      return false
    }
  }
  async function start(preferred?: string, initialHubs?: Tenant[]) {
    if (state.saving) return
    const ticket = latest()
    publish({ loading: true, error: '', hub: undefined, data: undefined, hubs: [], synced: undefined })
    try {
      const hubs = initialHubs ?? (await service.list(ticket.signal))
      if (ticket !== pending) return
      assertTenants(hubs)
      if (!hubs.length) throw Error('No hubs are available for this workspace.')
      publish({ hubs })
      return read(hubs.find((h) => h.id === preferred) ?? hubs[0])
    } catch (e) {
      if (ticket === pending) publish({ loading: false, error: explain(e) })
      return false
    }
  }
  async function select(id: string) {
    const hub = state.hubs.find((row) => row.id === id)
    if (!hub || state.saving) return false
    return read(hub)
  }
  async function refresh() {
    if (state.saving || state.loading) return false
    return state.hub ? read(state.hub) : start()
  }
  async function save(hubId: string, change: Change, expected?: number): Promise<Result> {
    const { hub, data } = state
    if (expected !== undefined && expected !== data?.revision)
      return { ok: false, error: 'Review the updated hub before saving.' }
    if (
      !hub ||
      hub.id !== hubId ||
      !data ||
      state.error ||
      state.link === 'retrying' ||
      state.link === 'paused'
    )
      return { ok: false, error: 'Refresh this hub before making changes.' }
    // The API advances by one step, so lock synchronously before awaiting.
    // A second click must not advance two steps or double the stock delta.
    if (state.saving || state.loading) return { ok: false, error: 'Another update is in progress.' }
    const error = validate(data, change)
    if (error) return { ok: false, error }
    publish({ saving: true })
    try {
      await service.write(hub.id, change, data.revision)
    } catch (e) {
      const reason = explain(e)
      if (e instanceof Conflict) {
        await read(hub)
        return { ok: false, error: reason }
      }
      publish({ saving: false, ...(e instanceof UnconfirmedWrite && { error: reason }) })
      return { ok: false, error: reason }
    }
    // Keep an acknowledged write distinct from a failed read after that write.
    return { ok: true, refreshed: await read(hub, true) }
  }
  // Only follow one hub at a time. Hidden tabs hold no open requests.
  // The subscriber sees changes synchronously, before a stale wait can paint.
  function watch() {
    const wait = service.wait
    if (!wait) return () => {}
    let task: AbortController | undefined
    let stopped = false,
      attempt = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    function cancel() {
      clearTimeout(timer)
      task?.abort()
      task = undefined
    }
    function reconcile() {
      if (stopped) return
      if (typeof document !== 'undefined' && document.hidden) {
        cancel()
        if (state.link !== 'paused') publish({ link: 'paused' })
        return
      }
      if (state.loading || state.saving || !state.hub || state.data?.revision === undefined) {
        cancel()
        return
      }
      if (task || state.error) return
      const controller = (task = new AbortController())
      const { hub, data } = state
      const revision = data.revision!
      async function poll() {
        if (task !== controller) return
        try {
          const current = await wait!(hub!.id, revision, controller.signal)
          if (task !== controller) return
          attempt = 0
          if (current !== revision) {
            await read(hub!)
            return
          }
          publish({ link: 'online', synced: Date.now() })
          // Endpoints may answer immediately or hold a long poll.
          timer = setTimeout(poll, 3500)
        } catch {
          if (task !== controller) return
          if (state.link !== 'retrying') publish({ link: 'retrying' })
          timer = setTimeout(poll, Math.min(15000, 1000 * 2 ** attempt++))
        }
      }
      void poll()
    }
    function resume() {
      if (document.hidden) {
        reconcile()
        return
      }
      cancel()
      if (!state.saving && !state.loading && !state.error && state.hub) void read(state.hub)
      else reconcile()
    }
    observers.add(reconcile)
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', resume)
    if (typeof window !== 'undefined') window.addEventListener('online', resume)
    reconcile()
    return () => {
      stopped = true
      cancel()
      observers.delete(reconcile)
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', resume)
      if (typeof window !== 'undefined') window.removeEventListener('online', resume)
    }
  }
  function cancelRead() {
    if (state.saving) return
    pending?.abort()
    pending = undefined
  }
  return {
    watch,
    cancelRead,
    subscribe: (cb: () => void) => {
      observers.add(cb)
      return () => {
        observers.delete(cb)
      }
    },
    snapshot: () => state,
    start,
    refresh,
    select,
    save,
    reset: service.reset
      ? async () => {
          if (state.saving) return
          service.reset?.()
          await start()
        }
      : undefined,
  }
}
export type Store = ReturnType<typeof workspace>
