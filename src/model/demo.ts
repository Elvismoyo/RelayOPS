import { TENANTS } from '../data/mockTenants.ts'
import type { AuditEvent, DispatchBatch } from '../types/dispatch.ts'
import { eligible, nextStep, validate } from './rules.ts'
import type { Change, HubOverviewResponse, RelayService } from './rules.ts'
import { fixtures, updateLoads } from './fixtures.ts'

export function createDemo(clock: () => number = Date.now): RelayService {
  const hubs = new Map<string, HubOverviewResponse>()
  let sequence = 0
  function reset() {
    sequence = 0
    for (const hub of TENANTS) hubs.set(hub.id, fixtures(hub.id, clock()))
  }
  reset()
  function load(id: string) {
    const data = hubs.get(id)
    if (!data) throw Error('Hub unavailable.')
    return structuredClone(data)
  }
  function apply(tenantId: string, change: Change) {
    // Work on a detached copy. Validation, stock, workload and audit must all
    // succeed before we replace a hub. This simulates a single browser session.
    const data = load(tenantId)
    const problem = validate(data, change)
    if (problem) throw Error(problem)
    const createdAt = new Date(clock()).toISOString()
    function log(
      type: string,
      id: string,
      action: string,
      before: AuditEvent['previousState'],
      after: AuditEvent['nextState'],
    ) {
      data.auditEvents.unshift({
        id: 'evt-' + ++sequence,
        tenantId,
        createdAt,
        entityType: type,
        entityId: id,
        action,
        actorRole: 'Dispatcher',
        previousState: before,
        nextState: after,
      })
    }
    function move(id: string, delta: number, reason: string) {
      const sku = data.inventory.find((s) => s.id === id)!
      const before = sku.unitsOnHand
      sku.unitsOnHand += delta
      log(
        'Inventory',
        id,
        delta > 0 ? 'STOCK_ADDED' : 'STOCK_REMOVED',
        { unitsOnHand: before },
        { unitsOnHand: sku.unitsOnHand, delta, reason },
      )
      return sku
    }
    let result
    if (change.kind === 'resetHub') throw Error('Use the local reset in this tab.')
    if (change.kind === 'create') {
      const p = change.payload
      const id = 'demo-' + ++sequence
      const manifestCode =
        'MAN-' +
        String(
          (tenantId === TENANTS[0].id ? 4841 : 5120) +
            data.dispatches.filter((d) => d.id.startsWith('demo-')).length +
            1,
        )
      const sku = move(p.skuId, -p.quantity, 'Allocated to ' + manifestCode)
      const courier = data.couriers.find((c) => c.id === p.courierId)
      const row: DispatchBatch = {
        ...p,
        id,
        tenantId,
        manifestCode,
        skuName: sku.name,
        status: 'QUEUED',
        courierName: courier?.fullName ?? 'Unassigned',
        updatedAt: createdAt,
      }
      data.dispatches.unshift(row)
      log('Dispatch', id, 'DISPATCH_CREATED', null, {
        manifestCode,
        status: row.status,
        quantity: p.quantity,
        courier: row.courierName,
      })
      result = row
    } else if (change.kind === 'advance') {
      const row = data.dispatches.find((d) => d.id === change.id)!
      const previous = { status: row.status, courier: row.courierName }
      if (row.status === 'QUEUED' && !row.courierId) {
        // Only pool jobs need a free slot. A pre-assigned batch already holds one.
        const c = data.couriers
          .filter(eligible)
          .sort(
            (a, b) =>
              Number(b.status === 'AVAILABLE') - Number(a.status === 'AVAILABLE') ||
              a.activeLoadCount - b.activeLoadCount ||
              a.id.localeCompare(b.id),
          )[0]
        if (!c) throw Error('No courier has room for this load. Complete another delivery first.')
        row.courierId = c.id
        row.courierName = c.fullName
      }
      row.status = nextStep[row.status]!
      row.updatedAt = createdAt
      log('Dispatch', row.id, 'DISPATCH_' + row.status, previous, {
        status: row.status,
        courier: row.courierName,
        manifestCode: row.manifestCode,
      })
      result = row
    } else {
      result =
        change.kind === 'restock'
          ? move(change.id, change.amount, 'Supplier replenishment')
          : move(change.id, change.delta, change.reason || 'Manual shelf replenishment')
    }
    updateLoads(data)
    hubs.set(tenantId, data)
    return structuredClone(result)
  }
  return {
    list: async () => structuredClone(TENANTS),
    load: async (id) => load(id),
    write: async (id, change) => apply(id, change),
    reset,
  }
}
