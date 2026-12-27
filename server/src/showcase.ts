import type { Prisma } from '@prisma/client'
import { HttpError, prisma } from './db.js'
import { batches, riders, sharedHubs, stock } from './samples.js'

// A sandbox flag alone is not a public grant. Only this exact pair belongs
// to the portfolio. In particular, never promote or seed an existing private hub.
export const publicScope = {
  sandbox: true,
  OR: sharedHubs.map(({ id, regionCode }) => ({ id, regionCode })),
} satisfies Prisma.TenantWhereInput

export const hubFields = {
  id: true,
  name: true,
  activeHubAddress: true,
  regionCode: true,
} as const

export function isDemoHub(id: string, regionCode: string) {
  return sharedHubs.some((hub) => hub.id === id && hub.regionCode === regionCode)
}

async function populate(tx: Prisma.TransactionClient, ids: string[]) {
  const include = (row: { tenantId: string }) => ids.includes(row.tenantId)
  const dispatches = batches.filter(include)
  const now = Date.now()
  const when = (i: number) => new Date(now - (i + 1) * 120000)
  await tx.inventorySku.createMany({ data: stock.filter(include) })
  await tx.courier.createMany({
    data: riders.filter(include).map((rider) => {
      const loads = dispatches.filter(
        (d) => (d.status === 'IN_TRANSIT' || d.status === 'QUEUED') && d.courierId === rider.id,
      )
      return {
        ...rider,
        activeLoadCount: loads.length,
        status: loads.some((d) => d.status === 'IN_TRANSIT')
          ? ('ON_ROUTE' as const)
          : rider.status === 'OFF_SHIFT'
            ? ('OFF_SHIFT' as const)
            : ('AVAILABLE' as const),
      }
    }),
  })
  await tx.dispatchBatch.createMany({
    data: dispatches.map((row, i) => ({ ...row, createdAt: when(i), updatedAt: when(i) })),
  })
  await tx.auditEvent.createMany({
    data: dispatches.map((d, i) => ({
      tenantId: d.tenantId,
      entityType: 'DispatchBatch',
      entityId: d.id,
      action: 'DISPATCH_' + d.status,
      actorRole: 'SIMULATION',
      nextState: { manifestCode: d.manifestCode, status: d.status, quantity: d.quantity },
      createdAt: when(i),
    })),
  })
}

const list = (db: Prisma.TransactionClient) =>
  db.tenant.findMany({ where: publicScope, select: hubFields, orderBy: { name: 'asc' } })

export async function connectShared() {
  const existing = await list(prisma)
  if (existing.length === sharedHubs.length) return existing
  return prisma.$transaction(
    async (tx) => {
      // ON CONFLICT does nothing for a colliding ID or region. Only the transaction
      // that inserted a new hub owns its fixtures. Concurrent starts cannot reseed it.
      const created = await tx.tenant.createManyAndReturn({
        data: sharedHubs,
        select: { id: true },
        skipDuplicates: true,
      })
      const hubs = await list(tx)
      if (hubs.length !== sharedHubs.length)
        throw new HttpError(409, 'The shared hub IDs are already in use. No records were replaced.')
      if (created.length)
        await populate(
          tx,
          created.map((h) => h.id),
        )
      return hubs
    },
    { isolationLevel: 'ReadCommitted', maxWait: 5000, timeout: 15000 },
  )
}

// Called only inside mutate(), after locking and rechecking this public hub.
// Keep the tenant row so its revision can only increase, including after resets.
export async function restoreShared(tx: Prisma.TransactionClient, tenantId: string) {
  const where = { tenantId }
  // Avoid a cascading change to another hub even on inconsistent legacy data.
  const linked = await tx.dispatchBatch.findFirst({
    where: { tenantId: { not: tenantId }, OR: [{ courier: { tenantId } }, { sku: { tenantId } }] },
    select: { id: true },
  })
  if (linked) throw new HttpError(409, 'This hub has external references and cannot be reset.')
  await tx.mutationReceipt.deleteMany({ where })
  await tx.auditEvent.deleteMany({ where })
  await tx.dispatchBatch.deleteMany({ where })
  await tx.inventorySku.deleteMany({ where })
  await tx.courier.deleteMany({ where })
  await populate(tx, [tenantId])
  return { restored: true }
}
