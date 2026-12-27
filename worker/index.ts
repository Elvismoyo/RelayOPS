import { neon } from '@neondatabase/serverless'
import { api } from './api.ts'
declare const __ASSETS__: Record<string, [string, string]>
const files = __ASSETS__
export default {
  async fetch(request: Request, env: { RELAYOPS_SHOWCASE_URL: string }) {
    const path = new URL(request.url).pathname
    if (path.startsWith('/api/')) {
      if (!env.RELAYOPS_SHOWCASE_URL)
        return Response.json({ error: 'Server connection missing.' }, { status: 503 })
      const db = neon(env.RELAYOPS_SHOWCASE_URL, {
        fetchOptions: { signal: AbortSignal.timeout(16500) },
      })
      return api(request, (text, args) => db.query(text, args))
    }
    const key = path === '/' ? '/index.html' : path
    if (!Object.hasOwn(files, key)) return new Response('Not found', { status: 404 })
    const [type, data] = files[key]
    return new Response(
      Uint8Array.from(atob(data), (c) => c.charCodeAt(0)),
      {
        headers: {
          'Content-Type': type,
          'X-Content-Type-Options': 'nosniff',
          'Cache-Control': key.startsWith('/assets/')
            ? 'public, max-age=31536000, immutable'
            : 'private, no-cache',
        },
      },
    )
  },
}
