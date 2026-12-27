import { useCallback, useEffect, useEffectEvent, useState, useSyncExternalStore } from 'react'
import { CalendarDays, ChevronsUpDown, Plus, RefreshCw, X } from 'lucide-react'
import { workspace } from './model/store.ts'
import { day, pages, shortName, type Panel, type Page, type Go, type Open } from './model/display.ts'
import { useResizableSplit } from './hooks/useResizableSplit.ts'
import type { Change } from './model/rules.ts'
import { Brand, Header, HubMenu, Navigation } from './components/Navigation.tsx'
import { Audit, Couriers, Dispatches, Inventory, Overview } from './components/Screens.tsx'
import { Dialog, Divider, Empty, Issue, Loading, Notice } from './components/UI.tsx'
import { Alerts, AuditDetail, CourierDetail, ExpandedMap, Finder, Help } from './components/Details.tsx'
import { DispatchDetail, NewDispatch, StockDetail } from './components/Forms.tsx'
import { createDemo } from './model/demo.ts'
import { connectWorkspace, connectionURL, type Session } from './model/connection.ts'

// One store per browser tab. A strict-mode React remount does not replay
// initialization, and no component keeps a private copy of server records.
const local = workspace(createDemo())
void local.start()
function requested() {
  const params = new URLSearchParams(location.search)
  return (
    __MODE__ !== 'demo' && (params.get('live') === '1' || (__MODE__ === 'api' && !params.has('live')))
  )
}

const titles: Record<Panel['kind'], string> = {
  new: 'New dispatch',
  dispatch: 'Dispatch details',
  inventory: 'Inventory details',
  courier: 'Courier details',
  audit: 'Audit event',
  map: 'Route map',
  account: 'Workspace profile',
  menu: 'RelayOPS',
  hub: 'Switch hub',
  help: 'Help & shortcuts',
  reset: 'Reset demo?',
  alerts: 'Hub alerts',
  search: 'Search workspace',
}

export default function App() {
  const [{ store, info }, switchTo] = useState<Session>({ store: local })
  const demo = !info
  useEffect(() => store.watch(), [store])
  const [reviewed, review] = useState<number>()
  const view = useSyncExternalStore(store.subscribe, store.snapshot)
  const { hub, data, loading, saving, error } = view
  const [page, setPage] = useState<Page>('overview')
  const [filter, setFilter] = useState('ALL')
  const [panel, setPanel] = useState<Panel | null>(null)
  const [connecting, setConnecting] = useState(requested)
  const [connectionError, setConnectionError] = useState('')
  const [alert, setAlert] = useState('')
  const [notice, notify] = useState('')
  const [collapsed, collapse] = useState(false)
  const [dark, setDark] = useState(() => document.documentElement.classList.contains('dark'))
  const [now, setNow] = useState(Date.now)
  const sidebar = useResizableSplit({
    storageKey: 'relayops.sidebarWidth',
    defaultWidth: 229,
    minWidth: 210,
    maxWidth: 315,
    minSiblingWidth: 786,
    growDirection: 'right',
    handleWidth: 1,
    breakpointPx: 1030,
  })
  const dismiss = useCallback(() => notify(''), [])
  const open: Open = useCallback(
    (next) => {
      setConnecting(false)
      setAlert('')
      review(store.snapshot().data?.revision)
      setPanel(next)
      notify('')
    },
    [store],
  )
  const go: Go = (next, initial = 'ALL') => {
    open(null)
    setFilter(initial)
    setPage(next)
    window.scrollTo(0, 0)
  }
  function toggleTheme() {
    setDark(!dark)
    document.documentElement.classList.toggle('dark', !dark)
    try {
      localStorage.setItem('relayops.theme', dark ? 'light' : 'dark')
    } catch {
      /* Keep theme in memory if storage is unavailable. */
    }
  }
  const interrupted = view.link === 'retrying' || view.link === 'paused'
  const changed =
    !!panel &&
    ['new', 'inventory', 'dispatch', 'reset'].includes(panel.kind) &&
    reviewed !== data?.revision
  function changeSession(next: Session) {
    go('overview')
    if (store !== local) store.cancelRead()
    switchTo(next)
    setConnectionError('')
    const url = new URL(connectionURL(next.info ? next.store.snapshot().hub?.id : undefined))
    if (!next.info && __MODE__ === 'api') url.searchParams.set('live', '0')
    history.replaceState(null, '', url)
    notify(
      next.info
        ? 'Connected to the shared demo. Use fictional details only.'
        : 'Disconnected. Your local demo is back.',
    )
  }
  function toggleConnection() {
    if (saving) return
    if (!demo) return changeSession({ store: local })
    open(null)
    setConnectionError('')
    setConnecting(!connecting)
  }
  // Do not replace local data, even briefly, until the API and the first
  // versioned overview both succeed. Navigating away cancels a pending read.
  const startConnection = useEffectEvent(async (signal: AbortSignal) => {
    const preferred = new URLSearchParams(location.search).get('hub') || local.snapshot().hub?.id
    try {
      const session = await connectWorkspace(__API__, preferred, signal)
      if (!signal.aborted) changeSession(session)
    } catch (reason) {
      if (signal.aborted) return
      setConnecting(false)
      setConnectionError(reason instanceof Error ? reason.message : 'Unable to connect.')
    }
  })
  useEffect(() => {
    if (!connecting) return
    const controller = new AbortController()
    // Defer one microtask so a Strict Mode mount/cleanup pair makes one request.
    void Promise.resolve().then(() => {
      if (!controller.signal.aborted) void startConnection(controller.signal)
    })
    return () => controller.abort()
  }, [connecting])
  const disabled =
    interrupted || loading || saving || !data?.inventory.some((s) => s.unitsOnHand > 0) || !!error
  useEffect(() => {
    const interval = setInterval(() => setNow(Date.now()), 30000)
    return () => clearInterval(interval)
  }, [])
  useEffect(() => {
    document.title = 'RelayOPS · ' + (page === 'overview' ? 'Operations overview' : pages[page])
  }, [page])
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (
        panel ||
        e.altKey ||
        !data ||
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLSelectElement
      )
        return
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        open({ kind: 'search' })
      } else if (!e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 'n' && !disabled)
        open({ kind: 'new' })
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [panel, data, disabled, open])
  async function submit(change: Change, message: string) {
    if (!hub || saving || changed) return
    setAlert('')
    const result = await store.save(hub.id, change, reviewed)
    if (!result.ok) {
      // Only dismiss the draft after a confirmed write. On rejection leave
      // the user's recipient, SKU, quantity and chosen courier intact.
      setAlert(result.error)
      return
    }
    if (change.kind === 'resetHub' || (change.kind === 'create' && page !== 'overview')) go('overview')
    else open(null)
    if (result.refreshed) notify(message)
    setNow(Date.now())
  }
  function select(id: string) {
    if (hub?.id === id) {
      open(null)
      return
    }
    go('overview')
    if (!demo) history.replaceState(null, '', connectionURL(id))
    void store.select(id)
  }
  async function refresh() {
    const ok = await store.refresh()
    if (ok) {
      setNow(Date.now())
      notify('Hub data refreshed.')
    }
  }
  const controls = { view, page, open, go, demo, connecting, toggleConnection, info }
  function main() {
    if (!data || !hub) return loading ? <Loading /> : <Empty text="No hub data available." />
    const props = { data, open, go, initial: filter, now, id: hub.id }
    switch (page) {
      case 'overview':
        return <Overview {...props} />
      case 'dispatches':
        return <Dispatches {...props} />
      case 'inventory':
        return <Inventory {...props} />
      case 'couriers':
        return <Couriers {...props} />
      case 'audit':
        return <Audit {...props} />
    }
  }
  function body(current: Panel) {
    switch (current.kind) {
      case 'menu':
        return <Navigation {...controls} />
      case 'hub':
        return <HubMenu view={view} select={select} />
      case 'help':
        return <Help demo={demo} />
      case 'reset':
        if (!demo && info?.canResetHub)
          return (
            <>
              <p>
                Restore the sample stock, couriers, dispatches and history for{' '}
                <strong>{hub?.name}</strong>? This clears shared changes at this hub for everyone. Your
                local demo and the other hub stay as they are.
              </p>
              <div className="actions">
                <button className="secondary" disabled={saving} onClick={() => open(null)}>
                  Cancel
                </button>
                <button
                  className="primary"
                  disabled={saving || loading || changed || interrupted || !!error}
                  onClick={() => void submit({ kind: 'resetHub' }, 'Shared hub restored.')}
                >
                  {saving ? 'Restoring…' : 'Reset for everyone'}
                </button>
              </div>
            </>
          )
        return (
          <>
            <p>Restore the original demo records for both hubs? This clears changes made in this tab.</p>
            <div className="actions">
              <button className="secondary" onClick={() => open(null)}>
                Cancel
              </button>
              <button
                className="primary"
                onClick={async () => {
                  go('overview')
                  await store.reset?.()
                  notify('Demo restored.')
                }}
              >
                Reset demo
              </button>
            </div>
          </>
        )
      case 'account':
        return (
          <>
            <div className="user">
              <span className="avatar">{demo ? 'EM' : 'OP'}</span>
              <span>
                <strong>{demo ? 'Elvis Moyolema' : 'Shared demo'}</strong>
                <small>{demo ? 'Dispatcher · Local demo' : 'Live · ' + info?.database}</small>
              </span>
            </div>
            <div className="menu-list">
              <button onClick={() => open({ kind: 'hub' })}>
                <span>
                  <strong>{hub?.name || 'Select hub'}</strong>
                  <small>{hub?.activeHubAddress}</small>
                </span>
                <ChevronsUpDown size={17} />
              </button>
              <button onClick={() => open({ kind: 'help' })}>Help & shortcuts</button>
              {(demo || info?.canResetHub) && (
                <button onClick={() => open({ kind: 'reset' })}>
                  {demo ? 'Reset demo' : 'Reset shared hub'}
                </button>
              )}
              {!demo && <button onClick={toggleConnection}>Disconnect</button>}
            </div>
          </>
        )
    }
    if (!data || !hub) return <Empty text="Hub data is unavailable." />
    const editor = {
      open,
      data,
      saving,
      busy: changed || interrupted || saving || loading || !!error,
      submit,
    }
    const match = <T extends { id: string }>(list: T[]) =>
      list.find((item) => 'id' in current && item.id === current.id)
    const missing = <Empty text="This record is no longer available." />
    switch (current.kind) {
      case 'new':
        return <NewDispatch {...editor} hubId={hub.id} />
      case 'dispatch': {
        const row = match(data.dispatches)
        return row ? <DispatchDetail {...editor} row={row} /> : missing
      }
      case 'courier': {
        const courier = match(data.couriers)
        return courier ? <CourierDetail {...editor} courier={courier} /> : missing
      }
      case 'inventory': {
        const sku = match(data.inventory)
        return sku ? <StockDetail {...editor} sku={sku} /> : missing
      }
      case 'audit': {
        const event = match(data.auditEvents)
        return event ? <AuditDetail {...editor} event={event} /> : missing
      }
      case 'map':
        return <ExpandedMap id={hub.id} {...editor} />
      case 'search':
        return <Finder {...editor} />
      case 'alerts':
        return <Alerts {...editor} />
    }
  }
  return (
    <div ref={sidebar.containerRef} className={'app' + (collapsed ? ' collapsed' : '')}>
      <a href="#content" className="skip">
        Skip to content
      </a>
      <aside className="sidebar" style={{ width: sidebar.width }}>
        <button aria-label="RelayOPS home" className="home" onClick={() => go('overview')}>
          <Brand />
        </button>
        <Navigation {...controls} />
        <Divider split={sidebar} label="Resize sidebar" />
      </aside>
      <div className="main-frame">
        <Header
          {...controls}
          {...{ dark, collapsed, toggleTheme, refresh, now }}
          toggleNav={() => collapse(!collapsed)}
        />
        <main id="content" tabIndex={-1}>
          <div className="page-head">
            <div>
              <h1>{page === 'overview' ? 'Operations overview' : pages[page]}</h1>
              <span className="date">
                <CalendarDays size={15} />
                {day()}
              </span>
              <button
                className="hub-small"
                disabled={!view.hubs.length}
                onClick={() => open({ kind: 'hub' })}
              >
                {shortName(hub?.name ?? 'Select hub')}
                <ChevronsUpDown size={14} />
                <span className={demo ? '' : interrupted || error ? 'offline' : 'online'}>
                  {demo ? 'Demo' : interrupted || error ? 'Offline' : 'Live'}
                </span>
              </button>
            </div>
            <button className="primary new" onClick={() => open({ kind: 'new' })} disabled={disabled}>
              <Plus size={18} />
              New dispatch
            </button>
          </div>
          {connectionError && demo && (
            <div className="error-box connect-error">
              <Issue text={connectionError + ' Your local demo is unchanged.'} />
              <button className="secondary" onClick={toggleConnection}>
                Retry
              </button>
              <button
                className="icon"
                aria-label="Dismiss connection error"
                onClick={() => setConnectionError('')}
              >
                <X size={17} />
              </button>
            </div>
          )}
          {interrupted && !error && (
            <div className="error-box" role="status">
              <Issue text="Reconnecting to the server. Changes are paused." />
              <button className="secondary" onClick={refresh}>
                Reconnect
              </button>
            </div>
          )}
          {error && (
            <div className="error-box">
              <Issue text={error} />
              <button className="secondary" disabled={loading} onClick={refresh}>
                <RefreshCw size={15} />
                Retry
              </button>
            </div>
          )}
          <div className="page" key={String(demo) + page + (hub?.id ?? '') + filter}>
            {main()}
          </div>
        </main>
      </div>
      {panel && (
        <Dialog
          title={
            panel.kind === 'reset' && !demo
              ? 'Reset shared hub?'
              : panel.kind === 'dispatch'
                ? data?.dispatches.find((d) => d.id === panel.id)?.manifestCode || titles.dispatch
                : titles[panel.kind]
          }
          locked={saving}
          kind={panel.kind}
          key={panel.kind + ('id' in panel ? panel.id : '')}
          close={() => open(null)}
        >
          {changed && !saving && (
            <div className="change-notice" role="alert">
              <span>This hub changed. Check the updated values below before continuing.</span>
              <button
                className="secondary"
                onClick={() => {
                  review(data?.revision)
                  setAlert('')
                }}
              >
                I’ve reviewed the changes
              </button>
            </div>
          )}
          {interrupted && (
            <Issue text="The server connection is interrupted. Editing resumes after sync." />
          )}
          {body(panel)}
          {alert && <Issue text={alert} />}
          {error && (
            <button
              className="secondary"
              disabled={loading || saving}
              onClick={async () => {
                await refresh()
                setAlert('')
              }}
            >
              Refresh hub
            </button>
          )}
        </Dialog>
      )}
      {notice && !panel && <Notice text={notice} dismiss={dismiss} />}
    </div>
  )
}
