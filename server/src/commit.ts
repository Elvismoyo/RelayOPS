import { createHash } from 'node:crypto'
import { EventEmitter } from 'node:events'
import type { Request, RequestHandler } from 'express'
import type { Prisma } from '@prisma/client'
import { prisma, HttpError } from './db.js'
import { isDemoHub } from './showcase.js'
import { scope } from './middleware/requireTenant.js'

// One wake-up per committed hub change. A periodic revision check also picks
// up commits from other processes. No transaction or pooled connection waits.
const changes = new EventEmitter()
changes.setMaxListeners(0)
export const waitForChange: RequestHandler = async (req, res, next) => {
  const tenantId = req.tenantId!
  const since = req.query.since
  if (typeof since !== 'string' || !/^\d{1,10}$/.test(since)) {
    res.status(400).json({ error: 'Invalid revision.' })
    return
  }
  // Public serverless requests return immediately. Only the private standalone
  // service keeps a listener open for the next event.
  const deadline = Date.now() + (req.allowedIds ? 12000 : 0)
  const event = 'hub:' + tenantId
  let wake: (() => void) | undefined,
    changed = false
  const signal = () => {
    changed = true
    wake?.()
  }
  changes.on(event, signal)
  res.on('close', signal)
  try {
    while (!res.destroyed) {
      changed = false
      const hub = await prisma.tenant.findFirst({
        where: { AND: [scope(req), { id: tenantId }] },
        select: { revision: true },
      })
      if (!hub) throw new HttpError(403, 'Hub unavailable.')
      if (hub.revision !== Number(since) || Date.now() >= deadline) {
        res.json(hub)
        return
      }
      if (!changed)
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, Math.min(1800, Math.max(0, deadline - Date.now())))
          wake = () => {
            clearTimeout(timer)
            resolve()
          }
        })
    }
  } catch (error) {
    next(error)
  } finally {
    changes.off(event, signal)
    res.off('close', signal)
  }
}
export async function mutate<T>(
  req: Request,
  apply: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  const tenantId = req.tenantId!,
    actor = req.actor
  const key = req.get('Idempotency-Key')
  const version = req.get('If-Match')?.match(/^"(\d{1,10})"$/)?.[1]
  if (!key || !/^[\w-]{16,100}$/.test(key) || version === undefined)
    throw new HttpError(428, 'Refresh RelayOPS to send a version and request ID.')
  const fingerprint = createHash('sha256')
    .update(JSON.stringify([req.method, req.path, version, req.body ?? {}]))
    .digest('hex')
  const result = await prisma.$transaction(
    async (tx) => {
      // All mutations enter here before reading stock, slots or lifecycle state.
      // Only this hub is locked. Other hubs continue dispatching independently.
      const [row] = await tx.$queryRaw<
        Array<{ revision: number; sandbox: boolean; regionCode: string }>
      >`SELECT "revision","sandbox","regionCode" FROM "Tenant" WHERE id=${tenantId} FOR UPDATE`
      if (
        !row ||
        (req.allowedIds
          ? !req.allowedIds.includes(tenantId)
          : !row.sandbox || !isDemoHub(tenantId, row.regionCode))
      )
        throw new HttpError(403, 'Hub unavailable.')
      const receipt = await tx.mutationReceipt.findUnique({
        where: { tenantId_actor_key: { tenantId, actor, key } },
      })
      if (receipt) {
        if (receipt.fingerprint !== fingerprint)
          throw new HttpError(409, 'Request ID already used for another change.')
        return { value: receipt.result as T, replay: true }
      }
      if (row.revision !== Number(version))
        throw new HttpError(409, 'This hub changed. Review the latest records before submitting again.')
      // Bound the growth of anonymous sample writes until a deliberate reset.
      if (
        !req.allowedIds &&
        req.path !== '/reset' &&
        (await tx.mutationReceipt.count({ where: { tenantId } })) >= 1000
      )
        throw new HttpError(409, 'This sample hub is full. Reset the shared hub to continue.')
      const value = await apply(tx)
      await tx.tenant.update({ where: { id: tenantId }, data: { revision: { increment: 1 } } })
      await tx.mutationReceipt.create({
        data: { tenantId, actor, key, fingerprint, result: JSON.parse(JSON.stringify(value)) },
      })
      return { value, replay: false }
    },
    { isolationLevel: 'ReadCommitted', maxWait: 4000, timeout: 10000 },
  )
  if (!result.replay) changes.emit('hub:' + tenantId)
  return result.value
}
