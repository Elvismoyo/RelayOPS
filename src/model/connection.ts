import { relayopsApi, type Health } from '../api/relayopsApi.ts'
import { workspace, type Store } from './store.ts'

export type Session = { store: Store; info?: Health }

// Maps and delivery presets are shared by the local and live samples.
// This mapping is for presentation only. API requests use the server-issued ID.
export const directoryId = (id: string) => id.replace(/^demo-(?=tenant-)/, '')

export function connectionURL(hub?: string) {
  const url = new URL(location.href)
  if (hub) {
    url.searchParams.set('live', '1')
    url.searchParams.set('hub', hub)
  } else {
    url.searchParams.delete('live')
    url.searchParams.delete('hub')
  }
  return url.toString()
}

export async function connectWorkspace(
  base: string,
  preferred: string | undefined,
  signal: AbortSignal,
  send: typeof fetch = fetch,
): Promise<Session> {
  signal.throwIfAborted()
  const api = relayopsApi(base, send)
  const { info, hubs } = await api.connect(signal)
  signal.throwIfAborted()
  const target =
    hubs.find((h) => h.id === preferred) ??
    hubs.find((h) => preferred && directoryId(h.id) === directoryId(preferred))
  const store = workspace(api)
  signal.addEventListener('abort', store.cancelRead, { once: true })
  try {
    const ready = await store.start(target?.id, hubs)
    signal.throwIfAborted()
    if (!ready) throw Error(store.snapshot().error || 'The shared workspace is unavailable.')
    return { info, store }
  } finally {
    signal.removeEventListener('abort', store.cancelRead)
  }
}
