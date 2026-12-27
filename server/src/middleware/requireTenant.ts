import { createHash, timingSafeEqual } from 'node:crypto'
import type { RequestHandler, Request } from 'express'
import { z } from 'zod'
import { prisma } from '../db.js'
import { publicScope } from '../showcase.js'

const team = z
  .array(
    z.object({
      id: z.string().min(1).max(64),
      tokenHash: z.string().regex(/^[0-9a-f]{64}$/),
      tenantIds: z.array(z.string().min(1)).min(1),
    }),
  )
  .min(1)

declare module 'express-serve-static-core' {
  interface Request {
    actor: string
    tenantId?: string
    allowedIds?: string[]
  }
}
export type Options = { showcase: boolean; operators?: string; origins?: string[] }
export function authorize(options: Options): RequestHandler {
  return (req, res, next) => {
    if (options.showcase) {
      req.actor = 'sandbox'
      return next()
    }
    // Fail closed even if a deployment starts before secrets are configured.
    let operators
    try {
      operators = team.parse(JSON.parse(options.operators || '[]'))
    } catch {
      res.status(503).json({ error: 'Operator access is not configured.' })
      return
    }
    const token = req.get('Authorization')?.match(/^Bearer ([A-Za-z0-9_-]{32,128})$/)?.[1]
    const digest = createHash('sha256')
      .update(token || '')
      .digest()
    const user = operators.find((record) =>
      timingSafeEqual(Buffer.from(record.tokenHash, 'hex'), digest),
    )
    if (!token || !user) {
      res.status(401).json({ error: 'Enter a valid operator key.' })
      return
    }
    req.actor = user.id
    req.allowedIds = user.tenantIds
    next()
  }
}
// Never derive permissions from the tenant selector sent by a browser.
export function scope(req: Request) {
  return req.allowedIds ? { id: { in: req.allowedIds } } : publicScope
}
export const requireTenant: RequestHandler = async (req, res, next) => {
  const id = req.header('x-tenant-id')?.trim()
  if (!id || id.length > 120) {
    res.status(400).json({ error: 'Choose a hub.' })
    return
  }
  try {
    const hub = await prisma.tenant.findFirst({
      where: { AND: [{ id }, scope(req)] },
      select: { id: true },
    })
    if (!hub) {
      res.status(403).json({ error: 'This hub is unavailable.' })
      return
    }
    req.tenantId = hub.id
    next()
  } catch (err) {
    next(err)
  }
}
