import {
  adjustStockSchema,
  createDispatchSchema,
  restockSkuSchema,
} from '../server/src/validation/schemas.ts'

export type Query = (sql: string, args?: unknown[]) => Promise<Record<string, unknown>[]>
const json = (payload: unknown, status = 200) =>
  Response.json(payload, { status, headers: { 'Cache-Control': 'private, no-store' } })
const issue = (error: string, status: number) => json({ error }, status)

// Identity comes from the private host gateway, never the browser's tenant selector.
// Only the isolated showcase schema is accessible with the worker's DB login.
export async function api(request: Request, query: Query) {
  const actor = request.headers.get('oai-authenticated-user-id')
  const url = new URL(request.url),
    path = url.pathname.slice(4)
  const get = request.method === 'GET'
  try {
    if (get && path === '/health') {
      await query('SELECT revision FROM showcase."Tenant" WHERE sandbox LIMIT 1')
      return json({ service: 'relayops', protocol: 2, mode: 'showcase', database: 'Neon Postgres' })
    }
    if (!actor) return issue('Sign in to access the shared workspace.', 401)
    const connect = request.method === 'POST' && path === '/connect'
    if (connect && request.headers.get('Origin') && request.headers.get('Origin') !== url.origin)
      return issue('Origin not permitted.', 403)
    if (connect || (get && path === '/tenants')) {
      const hubs = await query(
        'SELECT id,name,"regionCode","activeHubAddress" FROM showcase."Tenant" WHERE sandbox ORDER BY name',
      )
      return json(
        connect
          ? {
              service: 'relayops',
              protocol: 2,
              mode: 'showcase',
              database: 'Neon Postgres',
              canResetHub: false,
              hubs,
            }
          : hubs,
      )
    }
    const hub = request.headers.get('x-tenant-id')
    if (!hub || hub.length > 120) return issue('Choose a hub.', 400)
    if (get && path === '/changes') {
      // Send a single integer between changes, never a full snapshot on a timer.
      const [result] = await query('SELECT revision FROM showcase."Tenant" WHERE id=$1 AND sandbox', [
        hub,
      ])
      return result ? json(result) : issue('Hub unavailable.', 403)
    }
    if (get && path === '/overview') {
      const [r] = await query('SELECT showcase.overview($1) AS snapshot', [hub])
      return r?.snapshot ? json(r.snapshot) : issue('Hub unavailable.', 403)
    }
    if (request.headers.get('Origin') && request.headers.get('Origin') !== url.origin)
      return issue('Origin not permitted.', 403)
    const key = request.headers.get('Idempotency-Key')
    const rev = request.headers.get('If-Match')?.match(/^"(\d{1,10})"$/)?.[1]
    if (!key || !/^[-\w]{16,100}$/.test(key) || rev === undefined || Number(rev) > 2147483647)
      return issue('Reload to submit a versioned request.', 428)
    if (!request.headers.get('Content-Type')?.startsWith('application/json'))
      return issue('Expected JSON.', 415)
    const create = path === '/dispatches' && request.method === 'POST'
    const matched =
      request.method === 'PATCH'
        ? path.match(/^\/(dispatches|inventory)\/([a-z0-9_-]{1,120})\/(status|restock|adjust)$/i)
        : null
    if (!create && (!matched || (matched[1] === 'dispatches') !== (matched[3] === 'status')))
      return issue('Unknown action.', 404)
    const op = create ? 'create' : matched![3] === 'status' ? 'advance' : matched![3]
    if (Number(request.headers.get('content-length')) > 12288) return issue('Request too large.', 413)
    const raw = await request.text()
    if (raw.length > 12288) return issue('Request too large.', 413)
    let body
    try {
      body = raw ? JSON.parse(raw) : {}
    } catch {
      return issue('Invalid JSON.', 400)
    }
    const parsed =
      op === 'advance'
        ? { success: true, data: {} }
        : (create
            ? createDispatchSchema
            : op === 'restock'
              ? restockSkuSchema
              : adjustStockSchema
          ).safeParse(body)
    if (!parsed.success) return issue('Check the quantity and required fields.', 400)
    // Store a pseudonymous actor for replay detection. Never expose platform IDs.
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(actor))
    const who = Array.from(new Uint8Array(hash), (v) => v.toString(16).padStart(2, '0')).join('')
    const [result] = await query(
      'SELECT showcase.apply_change($1,$2,$3,$4::integer,$5,$6,$7::jsonb) AS value',
      [hub, who, key, Number(rev), op, matched?.[2] ?? null, JSON.stringify(parsed.data)],
    )
    return json(result.value, create ? 201 : 200)
  } catch (error) {
    const e = error as { code?: string; message?: string }
    if (e.code === 'P0001') return issue(e.message || 'Review the latest hub data.', 409)
    if (e.code === '23514') return issue('Check stock and courier capacity.', 409)
    console.error('Showcase database request failed', e.code ?? 'connection')
    return issue('The live database is unavailable. Check your hub before retrying.', 503)
  }
}
