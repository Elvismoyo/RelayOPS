import express from 'express'
import type { ErrorRequestHandler } from 'express'
import cors from 'cors'
import { HttpError, prisma } from './db.js'
import { connectShared } from './showcase.js'
import { hubRouter } from './routes/hub.js'
import { authorize, type Options } from './middleware/requireTenant.js'

export function createApp(
  options: Options = {
    showcase: (process.env.RELAYOPS_ACCESS ?? 'showcase') === 'showcase',
    operators: process.env.RELAYOPS_OPERATORS,
    origins: process.env.CORS_ORIGINS?.split(',').map((o) => o.trim()),
  },
) {
  const app = express()
  app.disable('x-powered-by')
  app.disable('etag')
  app.use((_req, res, next) => {
    res.set('Cache-Control', 'private, no-store')
    next()
  })
  if (options.origins?.length)
    app.use(
      cors({
        origin: options.origins,
        methods: ['GET', 'POST', 'PATCH'],
        allowedHeaders: ['Authorization', 'Content-Type', 'x-tenant-id', 'If-Match', 'Idempotency-Key'],
      }),
    )
  app.use(express.json({ limit: '12kb' }))
  const info = {
    service: 'relayops',
    protocol: 2,
    mode: options.showcase ? 'showcase' : 'protected',
    database: 'PostgreSQL',
    canResetHub: options.showcase,
  }
  app.get(['/health', '/api/health'], async (_req, res, next) => {
    try {
      await prisma.$queryRaw`SELECT "revision", "sandbox" FROM "Tenant" LIMIT 1`
      res.json(info)
    } catch (error) {
      next(error)
    }
  })
  if (options.showcase) {
    // Keep cross-site forms out of this public demo. The scope checks below
    // apply to all clients, including non-browser API requests.
    app.use((req, res, next) => {
      if (req.method !== 'POST' && req.method !== 'PATCH') return next()
      if (!req.get('Content-Type')?.toLowerCase().startsWith('application/json')) {
        res.status(415).json({ error: 'Send JSON for this action.' })
        return
      }
      if (
        req.get('Sec-Fetch-Site') === 'cross-site' &&
        !options.origins?.includes(req.get('Origin') ?? '')
      ) {
        res.status(403).json({ error: 'Open RelayOPS to make this change.' })
        return
      }
      next()
    })
    // No session secret. Only the server can select which hubs are provisioned.
    app.post(['/api/connect', '/connect'], async (_req, res, next) => {
      try {
        res.json({ ...info, hubs: await connectShared() })
      } catch (error) {
        next(error)
      }
    })
  }
  app.use(['/api', '/'], authorize(options), hubRouter)
  app.use((_req, res) => {
    res.status(404).json({ error: 'Unknown API route.' })
  })
  const errors: ErrorRequestHandler = (err, _req, res, _next) => {
    if (err instanceof HttpError) {
      res.status(err.statusCode).json({ error: err.message })
      return
    }
    if (err?.status === 400 || err?.status === 413) {
      res.status(err.status).json({ error: 'Invalid JSON request or body too large.' })
      return
    }
    // Do not leak query strings, credentials or operator input into logs.
    console.error('RelayOPS request failed', typeof err?.code === 'string' ? err.code : 'unexpected')
    if (['P2021', 'P2022'].includes(err?.code)) {
      res.status(503).json({ error: 'The RelayOPS database needs its schema migrations.' })
      return
    }
    if (
      ['P1000', 'P1001', 'P1002', 'P1010', 'P2024'].includes(err?.code ?? err?.errorCode) ||
      err?.name === 'PrismaClientInitializationError'
    ) {
      res
        .status(503)
        .json({ error: 'The server could not reach the workspace database. Try again shortly.' })
      return
    }
    res.status(500).json({ error: 'Unable to complete the operation.' })
  }
  app.use(errors)
  return app
}
