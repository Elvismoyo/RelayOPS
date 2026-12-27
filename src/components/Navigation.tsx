import {
  Bell,
  Radio,
  ArrowUpRight,
  LoaderCircle,
  Unplug,
  Building2,
  Check,
  ChevronDown,
  ChevronsUpDown,
  CircleHelp,
  History,
  LayoutDashboard,
  Menu,
  Moon,
  Package,
  PanelLeft,
  RefreshCw,
  RotateCcw,
  Search,
  Sun,
  Truck,
  UsersRound,
} from 'lucide-react'
import { age, pages, shortName, type Open, type Go, type Page } from '../model/display.ts'
import { connectionURL } from '../model/connection.ts'
import type { Health } from '../api/relayopsApi.ts'
import type { View } from '../model/store.ts'
import { isLow } from '../model/rules.ts'

export function Brand() {
  return (
    <span className="brand">
      <img src="./relay.svg" width="36" height="36" alt="" />{' '}
      <span>
        Relay<span>OPS</span>
      </span>
    </span>
  )
}
const icons = {
  overview: LayoutDashboard,
  dispatches: Truck,
  inventory: Package,
  couriers: UsersRound,
  audit: History,
}
export interface Controls {
  view: View
  demo: boolean
  connecting: boolean
  toggleConnection: () => void
  info?: Health
  page: Page
  open: Open
  go: Go
}
export function Navigation({
  view,
  page,
  open,
  go,
  demo,
  connecting,
  toggleConnection,
  info,
}: Controls) {
  const count = view.data?.inventory.filter(isLow).length
  return (
    <>
      <button className="hub-select" onClick={() => open({ kind: 'hub' })} disabled={!view.hubs.length}>
        <span className="hub-glyph">
          <Building2 size={19} />
        </span>
        <span>
          <strong>{view.hub ? shortName(view.hub.name) : 'Select hub'}</strong>
          <small>{view.hub?.regionCode || 'Workspace'}</small>
        </span>
        <ChevronsUpDown size={16} />
      </button>
      <nav aria-label="Workspace">
        <span className="section-label">Workspace</span>
        {(Object.keys(pages) as Page[]).map((key) => {
          const Icon = icons[key]
          return (
            <button key={key} onClick={() => go(key)} aria-current={page === key ? 'page' : undefined}>
              <Icon size={19} />
              {pages[key]}
              {key === 'inventory' && !!count && (
                <span className="count" title={count + ' items low on stock'}>
                  {count}
                </span>
              )}
            </button>
          )
        })}
      </nav>
      <div className="side-end">
        <div className="side-scenery" aria-hidden="true" />
        {demo ? (
          <div className="demo-note">
            <div>
              <i /> Demo workspace
            </div>
            <span>Changes reset on reload.</span>
          </div>
        ) : (
          <div className="demo-note">
            <div className={view.link === 'retrying' || view.error ? 'live-status lost' : 'live-status'}>
              <i />
              {view.link === 'retrying' || view.error ? 'Sync interrupted' : 'Live · ' + info?.database}
            </div>
            <span>Shared demo · Fictional data only</span>
            <a
              className="window-link"
              href={connectionURL(view.hub?.id)}
              target="_blank"
              rel="noopener noreferrer"
            >
              Open second window <ArrowUpRight size={15} />
            </a>
          </div>
        )}
        {__MODE__ !== 'demo' && (
          <button className="side-connect" disabled={view.saving} onClick={toggleConnection}>
            {demo ? <Radio size={18} /> : <Unplug size={18} />}
            {connecting ? 'Cancel connection' : demo ? 'Connect live' : 'Disconnect'}
          </button>
        )}
        <button onClick={() => open({ kind: 'help' })}>
          <CircleHelp size={18} />
          Help & shortcuts
        </button>
        {(demo || info?.canResetHub) && (
          <button
            disabled={view.saving || view.loading || (!demo && !!view.error)}
            onClick={() => open({ kind: 'reset' })}
          >
            <RotateCcw size={17} />
            {demo ? 'Reset demo' : 'Reset shared hub'}
          </button>
        )}
      </div>
    </>
  )
}
export function Header({
  view,
  connecting,
  toggleConnection,
  demo,
  open,
  dark,
  toggleTheme,
  collapsed,
  toggleNav,
  refresh,
  now,
}: Controls & {
  dark: boolean
  toggleTheme: () => void
  collapsed: boolean
  toggleNav: () => void
  refresh: () => void
  now: number
}) {
  const alerts =
    view.data?.inventory.some(isLow) || view.data?.dispatches.some((d) => d.status === 'EXCEPTION')
  return (
    <header className="top">
      <div className="top-left">
        <button
          className="icon desktop-toggle"
          onClick={toggleNav}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        >
          <PanelLeft size={20} />
        </button>
        <button
          className="icon menu-toggle"
          onClick={() => open({ kind: 'menu' })}
          aria-label="Open navigation"
        >
          <Menu />
        </button>
        <span className="mobile-brand">
          <Brand />
        </span>
        <button className="omni" onClick={() => open({ kind: 'search' })} aria-label="Search workspace">
          <Search size={19} />
          <span>Search workspace…</span>
          <kbd>{navigator.platform.toLowerCase().includes('mac') ? '⌘' : 'Ctrl'} K</kbd>
        </button>
      </div>
      <div className="top-actions">
        {__MODE__ !== 'demo' && (
          <button
            className={
              'connect-pill ' + (demo ? '' : view.link === 'retrying' || view.error ? 'lost' : 'live')
            }
            disabled={view.saving}
            aria-label={connecting ? 'Cancel connection' : demo ? 'Connect live' : 'Disconnect'}
            title={
              connecting
                ? 'Cancel connection'
                : demo
                  ? 'Connect to the shared demo'
                  : 'Disconnect and return to this tab’s local demo'
            }
            onClick={toggleConnection}
          >
            {connecting ? (
              <LoaderCircle size={17} className="spin" />
            ) : demo ? (
              <Radio size={17} />
            ) : (
              <Unplug size={16} />
            )}
            <span aria-live="polite">
              {connecting ? 'Connecting…' : demo ? 'Connect live' : 'Disconnect'}
            </span>
          </button>
        )}
        <button
          className="sync icon"
          disabled={view.loading || view.saving}
          onClick={refresh}
          aria-label="Refresh hub"
          title="Refresh hub"
        >
          <span>
            {!demo && <i className={view.error || view.link === 'retrying' ? 'bad' : ''} />}
            {view.loading
              ? 'Syncing…'
              : view.error || view.link === 'retrying'
                ? 'Check connection'
                : demo
                  ? 'Local demo'
                  : view.synced
                    ? 'Synced ' + age(view.synced, now)
                    : 'Sync'}
          </span>
          <RefreshCw size={16} className={view.loading ? 'spin' : ''} />
        </button>
        <button
          className="icon theme"
          onClick={toggleTheme}
          aria-label={'Switch to ' + (dark ? 'light' : 'dark') + ' mode'}
        >
          <Moon size={20} />
          <Sun size={20} />
        </button>
        <button className="icon bell" onClick={() => open({ kind: 'alerts' })} aria-label="Hub alerts">
          <Bell size={21} />
          {alerts && <i />}
        </button>
        <button
          className="profile-button"
          onClick={() => open({ kind: 'account' })}
          aria-label="Workspace profile"
        >
          <span className="avatar">{demo ? 'EM' : 'OP'}</span>
          <ChevronDown size={15} />
        </button>
      </div>
    </header>
  )
}
export function HubMenu({ view, select }: { view: View; select: (id: string) => void }) {
  return (
    <div className="menu-list">
      {view.hubs.map((t) => (
        <button key={t.id} onClick={() => select(t.id)} aria-pressed={view.hub?.id === t.id}>
          <Building2 />
          <span>
            <strong>{t.name}</strong>
            <small>
              {t.regionCode} · {t.activeHubAddress}
            </small>
          </span>
          {view.hub?.id === t.id && <Check size={18} />}
        </button>
      ))}
    </div>
  )
}
