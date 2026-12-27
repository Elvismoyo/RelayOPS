import type {
  AuditEvent,
  Courier,
  DispatchBatch,
  DispatchStatus,
  InventorySku,
  Tenant,
} from '../types/dispatch.ts'

export interface HubOverviewResponse {
  revision?: number
  inventory: InventorySku[]
  couriers: Courier[]
  dispatches: DispatchBatch[]
  auditEvents: AuditEvent[]
}
export interface CreateDispatchInput {
  recipientOrg: string
  destinationZone: string
  skuId: string
  quantity: number
  courierId: string | null
  priority: 'STANDARD' | 'EXPRESS'
}
export type Change =
  | { kind: 'resetHub' }
  | { kind: 'create'; payload: CreateDispatchInput }
  | { kind: 'advance'; id: string; from: DispatchStatus }
  | { kind: 'adjust'; id: string; delta: number; reason?: string }
  | { kind: 'restock'; id: string; amount: number }

export interface RelayService {
  list(signal?: AbortSignal): Promise<Tenant[]>
  load(id: string, signal?: AbortSignal): Promise<HubOverviewResponse>
  write(id: string, change: Change, revision?: number): Promise<unknown>
  wait?(id: string, revision: number, signal: AbortSignal): Promise<number>
  reset?(): void
}
export const statusLabel: Record<DispatchStatus, string> = {
  QUEUED: 'Queued',
  IN_TRANSIT: 'In transit',
  DELIVERED: 'Delivered',
  EXCEPTION: 'Exception',
}
export const nextStep: Partial<Record<DispatchStatus, DispatchStatus>> = {
  QUEUED: 'IN_TRANSIT',
  IN_TRANSIT: 'DELIVERED',
}
export const eligible = (c: Courier) => c.status !== 'OFF_SHIFT' && c.activeLoadCount < c.maxCapacity
export const isLow = (sku: InventorySku) => sku.unitsOnHand <= sku.reorderThreshold
export const active = (row: DispatchBatch) => row.status === 'QUEUED' || row.status === 'IN_TRANSIT'
export const contains = (term: string, ...fields: string[]) =>
  fields.join(' ').toLowerCase().includes(term.toLowerCase().trim())
export function matchesDispatch(d: DispatchBatch, term: string) {
  return contains(
    term,
    d.manifestCode,
    d.destinationZone,
    d.recipientOrg,
    d.courierName,
    d.skuName,
    d.priority,
    statusLabel[d.status],
  )
}
export const recent = (rows: DispatchBatch[]) =>
  rows.toSorted((a, b) => (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0))

// The tenant header is a routing hint. Authorization belongs on the server.
// Never paint a mixed or malformed snapshot under the selected hub's name.
function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}
function fields(row: Record<string, unknown>, ...names: string[]) {
  return names.every((key) => typeof row[key] === 'string')
}
const count = (v: unknown) => Number.isSafeInteger(v) && Number(v) >= 0
export function assertTenants(value: unknown): asserts value is Tenant[] {
  if (
    !Array.isArray(value) ||
    !value.every(
      (t) => object(t) && fields(t, 'id', 'name', 'regionCode', 'activeHubAddress') && t.id,
    ) ||
    new Set(value.map((t) => t.id)).size !== value.length
  )
    throw Error('The server returned an invalid hub list.')
}
export function assertHub(value: unknown, id: string): asserts value is HubOverviewResponse {
  if (!object(value) || !id) throw Error('Missing hub overview.')
  const checks: Record<string, (r: Record<string, unknown>) => boolean> = {
    inventory: (r) =>
      fields(r, 'skuCode', 'name', 'category') && count(r.unitsOnHand) && count(r.reorderThreshold),
    couriers: (r) =>
      fields(r, 'fullName', 'vehicle', 'status') &&
      ['AVAILABLE', 'ON_ROUTE', 'OFF_SHIFT'].includes(String(r.status)) &&
      count(r.activeLoadCount) &&
      count(r.maxCapacity),
    dispatches: (r) =>
      fields(
        r,
        'manifestCode',
        'destinationZone',
        'recipientOrg',
        'skuId',
        'skuName',
        'updatedAt',
        'courierName',
        'status',
        'priority',
      ) &&
      (r.courierId === null || typeof r.courierId === 'string') &&
      Object.hasOwn(statusLabel, String(r.status)) &&
      ['EXPRESS', 'STANDARD'].includes(String(r.priority)) &&
      count(r.quantity) &&
      Number(r.quantity) > 0,
    auditEvents: (r) =>
      fields(r, 'entityId', 'entityType', 'action', 'actorRole', 'createdAt') &&
      [r.previousState, r.nextState].every((x) => x == null || object(x)),
  }
  for (const [list, valid] of Object.entries(checks)) {
    const rows = value[list]
    if (
      !Array.isArray(rows) ||
      rows.some(
        (r) => !object(r) || r.tenantId !== id || !r.id || typeof r.id !== 'string' || !valid(r),
      ) ||
      new Set(rows.map((r) => r.id)).size !== rows.length
    ) {
      throw Error(
        'The ' + list + ' response is incomplete or belongs to a different hub. Refresh to retry.',
      )
    }
  }
}

export function validate(data: HubOverviewResponse, change: Change): string | null {
  if (change.kind === 'resetHub')
    return data.revision === undefined ? 'Choose a shared hub to reset.' : null
  if (change.kind === 'create') {
    const p = change.payload
    if (p.recipientOrg.trim().length < 2 || p.destinationZone.trim().length < 2)
      return 'Enter a recipient and zone of at least two characters.'
    if (p.recipientOrg.trim().length > 120 || p.destinationZone.trim().length > 120)
      return 'Use up to 120 characters for each field.'
    if (p.quantity > 10000) return 'Dispatch at most 10,000 units at a time.'
    if (!['EXPRESS', 'STANDARD'].includes(p.priority)) return 'Choose a service priority.'
    const sku = data.inventory.find((s) => s.id === p.skuId)
    if (!sku || !sku.unitsOnHand) return 'Choose an item with stock available.'
    if (!Number.isSafeInteger(p.quantity) || p.quantity < 1 || p.quantity > sku.unitsOnHand)
      return 'Enter a whole quantity from 1 to ' + sku.unitsOnHand + '.'
    if (p.courierId !== null && !data.couriers.some((c) => c.id === p.courierId && eligible(c)))
      return 'Choose an on-duty courier with capacity.'
  } else if (change.kind === 'advance') {
    const row = data.dispatches.find((d) => d.id === change.id)
    if (!row || row.status !== change.from || !nextStep[row.status])
      return 'This dispatch cannot advance. Review its current status.'
  } else {
    const sku = data.inventory.find((s) => s.id === change.id)
    if (!sku) return 'This item is unavailable at this hub.'
    const delta = change.kind === 'adjust' ? change.delta : change.amount
    if (!Number.isSafeInteger(delta) || !delta || !Number.isSafeInteger(delta + sku.unitsOnHand))
      return 'Enter a nonzero whole number.'
    if (change.kind === 'adjust' && change.reason && change.reason.length > 120)
      return 'Use a reason of up to 120 characters.'
    if (delta + sku.unitsOnHand > 2147483647) return 'Stock exceeds the supported quantity.'
    if (delta < -5000) return 'Remove up to 5,000 units at a time.'
    if (delta > 5000 || (change.kind === 'restock' && delta < 0))
      return 'Restock between 1 and 5,000 units.'
    if (sku.unitsOnHand + delta < 0) return 'Only ' + sku.unitsOnHand + ' units are on hand.'
    if (delta < 0 && change.kind === 'adjust' && !change.reason?.trim())
      return 'Choose a reason for removing stock.'
  }
  return null
}
