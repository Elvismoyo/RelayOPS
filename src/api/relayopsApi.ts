import type { RelayService, CreateDispatchInput, HubOverviewResponse } from '../model/rules.ts'
import { assertTenants } from '../model/rules.ts'
import type { DispatchBatch, InventorySku, Tenant } from '../types/dispatch.ts'
export type { CreateDispatchInput, HubOverviewResponse }

// A timeout on a mutation is ambiguous. The write may already be committed.
// Never automatically re-send an increment or a "next status" operation.
export class UnconfirmedWrite extends Error {}
export class Conflict extends Error {}
export interface Health {
  service: 'relayops'
  protocol: 2
  mode: 'protected' | 'showcase'
  database: string
  canResetHub?: boolean
}
export function relayopsApi(baseUrl: string, send: typeof fetch = fetch) {
  const base = baseUrl.trim().replace(/\/+$/, '')
  if (!base) throw Error('Missing API base URL.')
  async function request<T>(path: string, options: RequestInit = {}, tenantId?: string): Promise<T> {
    const headers = new Headers(options.headers)
    headers.set('Content-Type', 'application/json')
    if (tenantId) headers.set('x-tenant-id', tenantId)
    const mutation = path !== '/connect' && Boolean(options.method && options.method !== 'GET')
    const timeout = AbortSignal.timeout(path === '/connect' ? 35000 : 22000)
    let res: Response
    try {
      res = await send(base + path, {
        ...options,
        cache: 'no-store',
        redirect: 'error',
        headers,
        signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout,
      })
    } catch {
      if (options.signal?.aborted) throw options.signal.reason
      if (mutation)
        throw new UnconfirmedWrite(
          'No confirmation received. Refresh and check the record before retrying.',
        )
      throw Error('Unable to reach the RelayOPS server. Check your connection.')
    }
    if (!res.ok) {
      if (mutation && res.status >= 500)
        throw new UnconfirmedWrite('Server error. Check the latest hub data before retrying.')
      const data = await res.json().catch(() => null)
      if (
        path === '/connect' &&
        (res.status === 404 ||
          res.status === 401 ||
          data?.error === 'Operator access is not configured.')
      )
        throw Error(
          'The server needs the new shared demo API. Deploy the function and Hosting together.',
        )
      const error = typeof data?.error === 'string' ? data.error : 'Request failed (' + res.status + ').'
      if (res.status === 409) throw new Conflict(error)
      throw Error(error)
    }
    // A hosting fallback can serve index.html with status 200 for a missing API.
    if (mutation && res.status === 204) return undefined as T
    try {
      return (await res.json()) as T
    } catch {
      if (options.signal?.aborted) throw options.signal.reason
      if (mutation)
        throw new UnconfirmedWrite('No valid response. Check the record and API configuration.')
      throw Error('Expected JSON. Verify the configured API path.')
    }
  }
  const id = encodeURIComponent
  const fetchTenants = (signal?: AbortSignal) => request<Tenant[]>('/tenants', { signal })
  const fetchHubOverview = (hub: string, signal?: AbortSignal) =>
    request<HubOverviewResponse>('/overview', { signal }, hub)
  const write: RelayService['write'] = (hub, change, revision) => {
    const headers = new Headers()
    if (revision !== undefined) {
      headers.set('If-Match', '"' + revision + '"')
      headers.set('Idempotency-Key', crypto.randomUUID())
    }
    function patch<T>(path: string, body?: unknown) {
      return request<T>(path, { method: 'PATCH', headers, body: JSON.stringify(body) }, hub)
    }
    switch (change.kind) {
      case 'resetHub':
        return request<{ restored: true }>(
          '/reset',
          {
            method: 'POST',
            headers,
            body: JSON.stringify({ confirm: 'RESET_SHARED_HUB' }),
          },
          hub,
        )
      case 'create':
        return request<DispatchBatch>(
          '/dispatches',
          { method: 'POST', headers, body: JSON.stringify(change.payload) },
          hub,
        )
      case 'advance':
        return patch<DispatchBatch>('/dispatches/' + id(change.id) + '/status')
      case 'adjust':
        return patch<InventorySku>('/inventory/' + id(change.id) + '/adjust', {
          delta: change.delta,
          reason: change.reason,
        })
      case 'restock':
        return patch<InventorySku>('/inventory/' + id(change.id) + '/restock', { amount: change.amount })
    }
  }
  async function connect(signal?: AbortSignal) {
    const response = await request<Health & { hubs: Tenant[] }>('/connect', {
      method: 'POST',
      body: '{}',
      signal,
    })
    if (
      response?.service !== 'relayops' ||
      response.protocol !== 2 ||
      response.mode !== 'showcase' ||
      typeof response.database !== 'string'
    )
      throw Error('This endpoint does not provide the RelayOPS shared demo.')
    assertTenants(response.hubs)
    const { hubs, ...info } = response
    return { hubs, info }
  }
  async function health(signal?: AbortSignal) {
    const h = await request<Health>('/health', { signal })
    if (h.service !== 'relayops' || h.protocol !== 2 || !['protected', 'showcase'].includes(h.mode))
      throw Error('This endpoint needs the RelayOPS v2 API.')
    return h
  }
  async function wait(hub: string, revision: number, signal: AbortSignal) {
    const result = await request<{ revision: number }>('/changes?since=' + revision, { signal }, hub)
    if (!Number.isSafeInteger(result?.revision) || result.revision < 0) throw Error('Invalid revision.')
    return result.revision
  }
  return { list: fetchTenants, load: fetchHubOverview, write, wait, health, connect }
}
