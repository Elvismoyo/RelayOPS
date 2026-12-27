import { onRequest } from 'firebase-functions/v2/https'
import { createApp } from './app.js'
// Secrets become available at invocation time. Keep discovery independent of them.
let app: ReturnType<typeof createApp> | undefined
export const api = onRequest(
  {
    region: 'us-central1',
    invoker: 'public',
    secrets: ['DATABASE_URL'],
    maxInstances: 4,
    timeoutSeconds: 45,
  },
  (req, res) => {
    // The public function serves only the two dedicated demo hubs.
    // No operator records or environment flag can widen its scope.
    app ??= createApp({ showcase: true })
    app(req, res)
  },
)
