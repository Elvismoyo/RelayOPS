import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', 'VITE_')
  const choice = env.VITE_APP_MODE || 'shared'
  if (!['demo', 'shared', 'api'].includes(choice))
    throw Error('VITE_APP_MODE must be demo, shared or api.')
  const base = env.VITE_API_BASE_URL?.trim() || '/api'
  if (
    !/^\/(?!\/)/.test(base) &&
    !base.startsWith('https://') &&
    !/^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?\//.test(base)
  )
    throw Error('Use HTTPS, a local development URL or a same-origin API path.')
  const proxy = { '/api': { target: 'http://127.0.0.1:4000', changeOrigin: true } }
  return {
    base: './',
    plugins: [react(), tailwindcss()],
    server: { proxy },
    preview: { proxy },
    define: { __MODE__: JSON.stringify(choice), __API__: JSON.stringify(base) },
  }
})
