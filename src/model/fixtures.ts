import { TENANTS, INITIAL_INVENTORY, INITIAL_COURIERS, INITIAL_DISPATCHES } from '../data/mockTenants.ts'
import { HUB_RECIPIENT_DIRECTORY } from '../data/recipientDirectory.ts'
import type { AuditEvent, Courier, DispatchBatch, InventorySku } from '../types/dispatch.ts'
import type { HubOverviewResponse } from './rules.ts'
import { active } from './rules.ts'

// Keep the original tenants, directory and sample manifests. Extra fictional
// rows make every screen testable without a connected API.
export function fixtures(tenantId: string, now: number): HubOverviewResponse {
  const brooklyn = TENANTS[0].id === tenantId
  const local = (item: { tenantId: string }) => item.tenantId === tenantId
  const ago = (minutes: number) => new Date(now - 60000 * minutes).toISOString()
  const extra: [string, string, string, number, number][] = [
    ['PKG-ISO-07', 'Thermal mailer', 'Packaging', 185, 60],
    ['FRZ-PCM-12', 'Reusable cold pack', 'Cold chain', 44, 45],
    ['LBL-4X6-20', 'Shipping label roll', 'Consumables', 78, 25],
    ['BOX-SML-12', 'Small carton', 'Packaging', 160, 50],
  ]
  const inventory: InventorySku[] = [
    ...INITIAL_INVENTORY.filter(local).map((x) => ({ ...x })),
    ...extra.map(([skuCode, name, category, unitsOnHand, reorderThreshold], i) => ({
      id: tenantId + '-extra-' + i,
      tenantId,
      skuCode,
      name,
      category,
      unitsOnHand,
      reorderThreshold,
    })),
  ]
  const staff = brooklyn ? ['Maya Chen'] : ['Andrés Ortiz', 'Nora Park', 'Lucas Reyes']
  const couriers: Courier[] = [
    ...INITIAL_COURIERS.filter(local).map((x) => ({ ...x })),
    ...staff.map(
      (fullName, i): Courier => ({
        id: tenantId + '-driver-' + i,
        tenantId,
        fullName,
        vehicle: i === 0 ? 'Cargo Bike' : 'E-Bike',
        activeLoadCount: 0,
        maxCapacity: 6,
        status: !brooklyn && i === 2 ? 'OFF_SHIFT' : 'AVAILABLE',
      }),
    ),
  ]
  const recipients = HUB_RECIPIENT_DIRECTORY[tenantId].flatMap((g) => g.recipients)
  const dispatches: DispatchBatch[] = INITIAL_DISPATCHES.filter(local).map((d, i) => ({
    ...d,
    updatedAt: ago([12, 28, 60][i]),
  }))
  // [recipient index, courier index, status, minutes ago]. Unassigned jobs
  // remain in the pool until pickup, just like the original form allows.
  const initial: [number, number, DispatchBatch['status'], number][] = brooklyn
    ? [
        [2, 1, 'IN_TRANSIT', 2],
        [4, 2, 'DELIVERED', 6],
        [12, 2, 'IN_TRANSIT', 11],
        [1, -1, 'QUEUED', 17],
        [8, 0, 'IN_TRANSIT', 21],
        [10, 1, 'QUEUED', 32],
        [5, 2, 'QUEUED', 34],
        [11, -1, 'QUEUED', 49],
      ]
    : [
        [2, 1, 'IN_TRANSIT', 3],
        [4, -1, 'QUEUED', 5],
        [1, 2, 'QUEUED', 15],
        [5, 1, 'EXCEPTION', 22],
      ]
  const count = brooklyn ? 24 : 12
  for (let i = 0; dispatches.length < count; i++) {
    const [ri, ci, status, m] = initial[i] ?? [
      i % recipients.length,
      i % couriers.length,
      'DELIVERED',
      70 + i * 14,
    ]
    const rec = recipients[ri],
      courier = couriers[ci],
      sku = inventory[(i + 2) % inventory.length]
    const code = (brooklyn ? 4841 : 5120) - i
    dispatches.push({
      id: 'batch-' + code,
      tenantId,
      manifestCode: 'MAN-' + code,
      recipientOrg: rec.orgName,
      destinationZone: rec.zone,
      skuId: sku.id,
      skuName: sku.name,
      quantity: (i % 5) + 2,
      courierId: courier?.id ?? null,
      courierName: courier?.fullName ?? 'Unassigned',
      status,
      priority: i % 3 === 0 ? 'EXPRESS' : rec.defaultPriority,
      updatedAt: ago(m),
    })
  }
  updateLoads({ inventory, couriers, dispatches, auditEvents: [] })
  const auditEvents: AuditEvent[] = dispatches.map((d) => ({
    id: 'event-' + d.id,
    tenantId,
    entityType: 'Dispatch',
    entityId: d.id,
    actorRole: 'Dispatcher',
    action: d.status === 'QUEUED' ? 'DISPATCH_CREATED' : 'DISPATCH_' + d.status,
    previousState:
      d.status === 'QUEUED' ? null : { status: d.status === 'DELIVERED' ? 'IN_TRANSIT' : 'QUEUED' },
    nextState: { status: d.status, manifestCode: d.manifestCode, quantity: d.quantity },
    createdAt: d.updatedAt,
  }))
  inventory.forEach((sku, i) =>
    auditEvents.push({
      id: 'stock-' + sku.id,
      tenantId,
      entityType: 'Inventory',
      entityId: sku.id,
      actorRole: 'Hub operator',
      action: i % 2 ? 'STOCK_REMOVED' : 'STOCK_ADDED',
      previousState: { unitsOnHand: sku.unitsOnHand + (i % 2 ? 5 : -10) },
      nextState: {
        unitsOnHand: sku.unitsOnHand,
        reason: i % 2 ? 'Cycle Count Shrinkage' : 'Supplier replenishment',
      },
      createdAt: ago(9 + i * 43),
    }),
  )
  return {
    inventory,
    couriers,
    dispatches,
    auditEvents: auditEvents.sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
  }
}

export function updateLoads(data: HubOverviewResponse) {
  for (const courier of data.couriers) {
    const jobs = data.dispatches.filter((row) => row.courierId === courier.id && active(row))
    courier.activeLoadCount = jobs.length
    if (courier.status !== 'OFF_SHIFT')
      courier.status = jobs.some((row) => row.status === 'IN_TRANSIT') ? 'ON_ROUTE' : 'AVAILABLE'
  }
}
