// src/routes/hub.ts
import { Router } from 'express'
import { HttpError, prisma } from '../db.js'
import { randomUUID } from 'node:crypto'
import { hubFields, restoreShared } from '../showcase.js'
import { mutate, waitForChange } from '../commit.js'
import { requireTenant, scope } from '../middleware/requireTenant.js'
import { adjustStockSchema, createDispatchSchema, restockSkuSchema } from '../validation/schemas.js'

export const hubRouter = Router()

// list available hubs for the workspace switcher
hubRouter.get('/tenants', async (req, res, next) => {
  try {
    const tenants = await prisma.tenant.findMany({
      where: scope(req),
      select: hubFields,
      orderBy: { name: 'asc' },
    })
    res.json(tenants)
  } catch (err) {
    next(err)
  }
})

hubRouter.get('/changes', requireTenant, waitForChange)

// Public resets target only the selected fixture hub. A stale form fails inside mutate().
hubRouter.post('/reset', requireTenant, async (req, res, next) => {
  if (req.allowedIds) {
    res.status(403).json({ error: 'Only shared demo hubs can be reset.' })
    return
  }
  if (req.body?.confirm !== 'RESET_SHARED_HUB') {
    res.status(400).json({ error: 'Confirm the shared hub reset.' })
    return
  }
  try {
    res.json(await mutate(req, (tx) => restoreShared(tx, req.tenantId!)))
  } catch (err) {
    next(err)
  }
})

// tenant-scoped snapshot of inventory, couriers, dispatches, and audit logs
hubRouter.get('/overview', requireTenant, async (req, res, next) => {
  const tenantId = req.tenantId!

  try {
    const [inventory, couriers, rawDispatches, auditEvents, hub] = await prisma.$transaction(
      [
        prisma.inventorySku.findMany({
          where: { tenantId },
          orderBy: { skuCode: 'asc' },
        }),
        prisma.courier.findMany({
          where: { tenantId },
          orderBy: { fullName: 'asc' },
        }),
        prisma.dispatchBatch.findMany({
          where: { tenantId },
          include: {
            sku: { select: { name: true, tenantId: true } },
            courier: { select: { fullName: true, tenantId: true } },
          },
          orderBy: { createdAt: 'desc' },
        }),
        prisma.auditEvent.findMany({
          where: { tenantId },
          orderBy: { createdAt: 'desc' },
          take: 100,
        }),
        prisma.tenant.findFirst({
          where: { AND: [scope(req), { id: tenantId }] },
          select: { revision: true },
        }),
      ],
      { isolationLevel: 'RepeatableRead' },
    )
    if (!hub) throw new HttpError(403, 'Hub unavailable.')

    if (
      rawDispatches.some(
        (d) => d.sku.tenantId !== tenantId || (d.courier && d.courier.tenantId !== tenantId),
      )
    )
      throw new HttpError(409, 'The hub contains inconsistent assignments.')

    const dispatches = rawDispatches.map((batch) => ({
      id: batch.id,
      tenantId: batch.tenantId,
      manifestCode: batch.manifestCode,
      destinationZone: batch.destinationZone,
      recipientOrg: batch.recipientOrg,
      skuId: batch.skuId,
      skuName: batch.sku.name,
      quantity: batch.quantity,
      courierId: batch.courierId,
      courierName: batch.courier?.fullName ?? 'Unassigned',
      status: batch.status,
      priority: batch.priority,
      updatedAt: batch.updatedAt.toISOString(),
    }))

    res.json({ revision: hub.revision, inventory, couriers, dispatches, auditEvents })
  } catch (err) {
    next(err)
  }
})

// stage new manifests in QUEUED until pickup is accepted
hubRouter.post('/dispatches', requireTenant, async (req, res, next) => {
  const tenantId = req.tenantId!
  const parsed = createDispatchSchema.safeParse(req.body)

  if (!parsed.success) {
    res.status(400).json({
      error: 'Invalid dispatch payload',
      details: parsed.error.flatten(),
    })
    return
  }

  const { recipientOrg, destinationZone, skuId, quantity, courierId, priority } = parsed.data

  try {
    const created = await mutate(req, async (tx) => {
      const sku = await tx.inventorySku.findFirst({
        where: { id: skuId, tenantId },
      })

      if (!sku) {
        throw new HttpError(404, 'SKU not found in active hub')
      }

      if (sku.unitsOnHand < quantity) {
        throw new HttpError(409, `Insufficient stock for ${sku.skuCode} (${sku.unitsOnHand} available)`)
      }

      let assignedCourier = null
      if (courierId) {
        assignedCourier = await tx.courier.findFirst({
          where: { id: courierId, tenantId },
        })

        if (!assignedCourier) {
          throw new HttpError(404, 'Courier not found in active hub')
        }

        if (
          assignedCourier.status === 'OFF_SHIFT' ||
          assignedCourier.activeLoadCount >= assignedCourier.maxCapacity
        ) {
          throw new HttpError(409, `${assignedCourier.fullName} has no open capacity`)
        }

        // reserve load slot while keeping courier status unchanged until pickup is accepted
        await tx.courier.update({
          where: { id: assignedCourier.id },
          data: { activeLoadCount: { increment: 1 } },
        })
      }

      const updatedSku = await tx.inventorySku.update({
        where: { id: sku.id },
        data: { unitsOnHand: { decrement: quantity } },
      })

      const manifestCode = `MAN-${randomUUID().replaceAll('-', '').slice(0, 12).toUpperCase()}`
      const batch = await tx.dispatchBatch.create({
        data: {
          tenantId,
          manifestCode,
          destinationZone,
          recipientOrg,
          skuId: sku.id,
          quantity,
          courierId: assignedCourier?.id ?? null,
          status: 'QUEUED',
          priority,
        },
        include: {
          sku: { select: { name: true, tenantId: true } },
          courier: { select: { fullName: true, tenantId: true } },
        },
      })

      await tx.auditEvent.create({
        data: {
          tenantId,
          entityType: 'DispatchBatch',
          entityId: batch.id,
          action: 'DISPATCH_QUEUED',
          previousState: { skuId: sku.id, unitsOnHand: sku.unitsOnHand },
          nextState: {
            manifestCode: batch.manifestCode,
            status: batch.status,
            courierId: batch.courierId,
            unitsOnHand: updatedSku.unitsOnHand,
          },
        },
      })

      await tx.auditEvent.create({
        data: {
          tenantId,
          entityType: 'InventorySku',
          entityId: sku.id,
          action: 'STOCK_ALLOCATED',
          previousState: { unitsOnHand: sku.unitsOnHand },
          nextState: { unitsOnHand: updatedSku.unitsOnHand, removed: quantity, manifestCode },
        },
      })
      return {
        id: batch.id,
        tenantId: batch.tenantId,
        manifestCode: batch.manifestCode,
        destinationZone: batch.destinationZone,
        recipientOrg: batch.recipientOrg,
        skuId: batch.skuId,
        skuName: batch.sku.name,
        quantity: batch.quantity,
        courierId: batch.courierId,
        courierName: batch.courier?.fullName ?? 'Unassigned',
        status: batch.status,
        priority: batch.priority,
        updatedAt: batch.updatedAt.toISOString(),
      }
    })

    res.status(201).json(created)
  } catch (err) {
    next(err)
  }
})

// advance dispatch lifecycle: QUEUED -> IN_TRANSIT -> DELIVERED
hubRouter.patch('/dispatches/:id/status', requireTenant, async (req, res, next) => {
  const tenantId = req.tenantId!
  const batchId = String(req.params.id)

  try {
    const updated = await mutate(req, async (tx) => {
      const batch = await tx.dispatchBatch.findFirst({
        where: { id: batchId, tenantId },
        include: { courier: true, sku: { select: { tenantId: true } } },
      })

      if (!batch) {
        throw new HttpError(404, 'Dispatch batch not found in active hub')
      }

      if (batch.sku.tenantId !== tenantId || (batch.courier && batch.courier.tenantId !== tenantId))
        throw new HttpError(409, 'This dispatch has an inconsistent assignment.')

      if (batch.status === 'QUEUED') {
        let courierId = batch.courierId

        if (courierId) {
          // courier was already pre-assigned when queued; mark them ON_ROUTE upon pickup
          if (batch.courier?.status === 'OFF_SHIFT') {
            throw new HttpError(409, `${batch.courier.fullName} is currently off shift`)
          }

          await tx.courier.update({
            where: { id: courierId },
            data: { status: 'ON_ROUTE' },
          })
        } else {
          // auto-assign an open courier, preferring AVAILABLE couriers first
          const candidates = await tx.courier.findMany({
            where: {
              tenantId,
              status: { not: 'OFF_SHIFT' },
            },
            orderBy: [{ activeLoadCount: 'asc' }, { id: 'asc' }],
          })

          const openCouriers = candidates.filter((c) => c.activeLoadCount < c.maxCapacity)
          const selected = openCouriers.find((c) => c.status === 'AVAILABLE') ?? openCouriers[0]

          if (!selected) {
            throw new HttpError(409, 'No couriers with available capacity')
          }

          courierId = selected.id
          await tx.courier.update({
            where: { id: selected.id },
            data: {
              status: 'ON_ROUTE',
              activeLoadCount: { increment: 1 },
            },
          })
        }

        const nextBatch = await tx.dispatchBatch.update({
          where: { id: batch.id },
          data: { status: 'IN_TRANSIT', courierId },
          include: {
            sku: { select: { name: true, tenantId: true } },
            courier: { select: { fullName: true, tenantId: true } },
          },
        })

        await tx.auditEvent.create({
          data: {
            tenantId,
            entityType: 'DispatchBatch',
            entityId: batch.id,
            action: 'PICKUP_ACCEPTED',
            previousState: { status: 'QUEUED' },
            nextState: { status: 'IN_TRANSIT', courierId },
          },
        })

        return nextBatch
      }

      if (batch.status === 'IN_TRANSIT') {
        if (batch.courier) {
          const remainingInTransit = await tx.dispatchBatch.count({
            where: {
              tenantId,
              courierId: batch.courier.id,
              status: 'IN_TRANSIT',
              id: { not: batch.id },
            },
          })

          const nextLoad = Math.max(0, batch.courier.activeLoadCount - 1)
          await tx.courier.update({
            where: { id: batch.courier.id },
            data: {
              activeLoadCount: nextLoad,
              status: remainingInTransit > 0 ? 'ON_ROUTE' : 'AVAILABLE',
            },
          })
        }

        const nextBatch = await tx.dispatchBatch.update({
          where: { id: batch.id },
          data: { status: 'DELIVERED' },
          include: {
            sku: { select: { name: true, tenantId: true } },
            courier: { select: { fullName: true, tenantId: true } },
          },
        })

        await tx.auditEvent.create({
          data: {
            tenantId,
            entityType: 'DispatchBatch',
            entityId: batch.id,
            action: 'DELIVERY_CONFIRMED',
            previousState: { status: 'IN_TRANSIT' },
            nextState: { status: 'DELIVERED' },
          },
        })

        return nextBatch
      }

      throw new HttpError(400, `Cannot advance batch from ${batch.status}`)
    })

    res.json({
      id: updated.id,
      tenantId: updated.tenantId,
      manifestCode: updated.manifestCode,
      destinationZone: updated.destinationZone,
      recipientOrg: updated.recipientOrg,
      skuId: updated.skuId,
      skuName: updated.sku.name,
      quantity: updated.quantity,
      courierId: updated.courierId,
      courierName: updated.courier?.fullName ?? 'Unassigned',
      status: updated.status,
      priority: updated.priority,
      updatedAt: updated.updatedAt.toISOString(),
    })
  } catch (err) {
    next(err)
  }
})

// atomic shelf stock adjustment (supports both restocks and removals)
hubRouter.patch('/inventory/:id/adjust', requireTenant, async (req, res, next) => {
  const tenantId = req.tenantId!
  const skuId = String(req.params.id)
  const parsed = adjustStockSchema.safeParse(req.body ?? {})

  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid stock adjustment payload' })
    return
  }

  const { delta, reason } = parsed.data

  try {
    const adjusted = await mutate(req, async (tx) => {
      const sku = await tx.inventorySku.findFirst({
        where: { id: skuId, tenantId },
      })

      if (!sku) {
        throw new HttpError(404, 'SKU not found in active hub')
      }

      // prevent negative shelf counts on manual removals
      const nextUnits = sku.unitsOnHand + delta
      if (nextUnits > 2147483647) throw new HttpError(409, 'Stock exceeds the supported quantity.')
      if (nextUnits < 0) {
        throw new HttpError(
          409,
          `Cannot remove ${Math.abs(delta)} units — only ${sku.unitsOnHand} on hand`,
        )
      }

      const updatedSku = await tx.inventorySku.update({
        where: { id: sku.id },
        data: { unitsOnHand: nextUnits },
      })

      const isRemoval = delta < 0
      await tx.auditEvent.create({
        data: {
          tenantId,
          entityType: 'InventorySku',
          entityId: sku.id,
          action: isRemoval ? 'STOCK_REMOVED' : 'STOCK_RESTOCKED',
          previousState: { unitsOnHand: sku.unitsOnHand },
          nextState: {
            unitsOnHand: updatedSku.unitsOnHand,
            ...(isRemoval
              ? { removed: Math.abs(delta), reason: reason || 'Manual deduction' }
              : { added: delta, reason: reason || 'Shelf replenishment' }),
          },
        },
      })

      return updatedSku
    })

    res.json(adjusted)
  } catch (err) {
    next(err)
  }
})

// atomic shelf restock + audit event
hubRouter.patch('/inventory/:id/restock', requireTenant, async (req, res, next) => {
  const tenantId = req.tenantId!
  const skuId = String(req.params.id)
  const parsed = restockSkuSchema.safeParse(req.body ?? {})

  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid restock payload' })
    return
  }

  try {
    const restocked = await mutate(req, async (tx) => {
      const sku = await tx.inventorySku.findFirst({
        where: { id: skuId, tenantId },
      })

      if (!sku) {
        throw new HttpError(404, 'SKU not found in active hub')
      }

      if (sku.unitsOnHand + parsed.data.amount > 2147483647)
        throw new HttpError(409, 'Stock exceeds the supported quantity.')
      const updatedSku = await tx.inventorySku.update({
        where: { id: sku.id },
        data: { unitsOnHand: { increment: parsed.data.amount } },
      })

      await tx.auditEvent.create({
        data: {
          tenantId,
          entityType: 'InventorySku',
          entityId: sku.id,
          action: 'STOCK_RESTOCKED',
          previousState: { unitsOnHand: sku.unitsOnHand },
          nextState: { unitsOnHand: updatedSku.unitsOnHand, added: parsed.data.amount },
        },
      })

      return updatedSku
    })

    res.json(restocked)
  } catch (err) {
    next(err)
  }
})
