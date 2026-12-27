import { Component, StrictMode, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'

// Keep transport failures in the relevant form. This last resort covers an
// unexpected render error and never replays a possibly committed mutation.
class WorkspaceBoundary extends Component<{ children: ReactNode }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  render() {
    if (!this.state.failed) return this.props.children
    return (
      <main className="empty" role="alert">
        <h1>RelayOPS couldn’t display this workspace.</h1>
        <p>
          Reload and reconnect to check the audit log before repeating an action. Demo edits reset on
          reload.
        </p>
        <button className="primary" onClick={() => window.location.reload()}>
          Reload workspace
        </button>
      </main>
    )
  }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <WorkspaceBoundary>
      <App />
    </WorkspaceBoundary>
  </StrictMode>,
)
