import { useState } from 'react'
import { AlertTriangle, Check, Package, Search, Truck, UserRound } from 'lucide-react'
import { contains, isLow, matchesDispatch, recent, type HubOverviewResponse } from '../model/rules.ts'
import { availability, recordName, words, time, type Open } from '../model/display.ts'
import type { AuditEvent, Courier } from '../types/dispatch.ts'
import { Avatar, Empty, Facts, Meter, SearchInput, Status } from './UI.tsx'
import RouteMap from './RouteMap.tsx'

interface Detail {
  data: HubOverviewResponse
  open: Open
}
export function Finder({ data, open }: Detail) {
  const [term, setTerm] = useState('')
  const rows = recent(data.dispatches).filter((d) => matchesDispatch(d, term))
  const skus = data.inventory.filter((s) => contains(term, s.name, s.category, s.skuCode))
  const fleet = data.couriers.filter((c) => contains(term, c.fullName, c.vehicle))
  return (
    <>
      <SearchInput value={term} onChange={setTerm} label="Search manifests, zones, items or couriers…" />
      <div className="menu-list">
        {rows.length > 0 && <h3>{term ? 'Dispatches' : 'Recent dispatches'}</h3>}
        {rows.slice(0, term ? rows.length : 3).map((d) => (
          <button key={d.id} onClick={() => open({ kind: 'dispatch', id: d.id })}>
            <Truck size={18} />
            <span>
              <strong>{d.manifestCode}</strong>
              <small>{d.recipientOrg}</small>
            </span>
            <Status value={d.status} />
          </button>
        ))}
        {skus.length > 0 && <h3>Inventory</h3>}
        {skus.slice(0, term ? skus.length : 3).map((s) => (
          <button key={s.id} onClick={() => open({ kind: 'inventory', id: s.id })}>
            <Package size={18} />
            <span>
              <strong>{s.name}</strong>
              <small>{s.skuCode}</small>
            </span>
          </button>
        ))}
        {fleet.length > 0 && <h3>Couriers</h3>}
        {fleet.map((c) => (
          <button key={c.id} onClick={() => open({ kind: 'courier', id: c.id })}>
            <UserRound size={18} />
            {c.fullName}
          </button>
        ))}
        {!rows.length && !skus.length && !fleet.length && <Empty clear={() => setTerm('')} />}
      </div>
    </>
  )
}
export function Alerts({ data, open }: Detail) {
  const low = data.inventory.filter(isLow),
    exceptions = data.dispatches.filter((d) => d.status === 'EXCEPTION')
  if (!low.length && !exceptions.length)
    return (
      <p className="line">
        <Check /> No low stock or exceptions.
      </p>
    )
  return (
    <div className="menu-list">
      {exceptions.map((d) => (
        <button key={d.id} onClick={() => open({ kind: 'dispatch', id: d.id })}>
          <AlertTriangle size={18} />
          <span>
            <strong>{d.manifestCode} · Exception</strong>
            <small>
              {d.recipientOrg} · {d.destinationZone}
            </small>
          </span>
        </button>
      ))}
      {low.map((s) => (
        <button key={s.id} onClick={() => open({ kind: 'inventory', id: s.id })}>
          <Package size={19} />
          <span>
            <strong>{s.name}</strong>
            <small>
              {s.unitsOnHand} remaining · Reorder at {s.reorderThreshold}
            </small>
          </span>
        </button>
      ))}
    </div>
  )
}
export function CourierDetail({ courier: c, data, open }: Detail & { courier: Courier }) {
  const jobs = recent(data.dispatches).filter((d) => d.courierId === c.id)
  return (
    <>
      <div className="courier-row">
        <Avatar name={c.fullName} id={c.id} />
        <span className="name">
          <strong>{c.fullName}</strong>
          <small>
            {c.vehicle} · {availability[c.status]}
          </small>
        </span>
        <Meter courier={c} />
      </div>
      <h3>Assigned dispatches</h3>
      <div className="menu-list">
        {jobs.map((d) => (
          <button key={d.id} onClick={() => open({ kind: 'dispatch', id: d.id })}>
            <span>
              <strong>{d.manifestCode}</strong>
              <small>{d.recipientOrg}</small>
            </span>
            <Status value={d.status} />
          </button>
        ))}
        {!jobs.length && <Empty text="No assigned dispatches." />}
      </div>
    </>
  )
}
export function ExpandedMap({ id, data, open }: Detail & { id: string }) {
  const routes = recent(data.dispatches).filter((d) => d.status === 'IN_TRANSIT')
  return (
    <>
      <RouteMap id={id} open={open} rows={routes} expanded />
      <p className="muted">
        Routes illustrate known delivery zones. Truck icons open a manifest for each mapped zone.
        Positions are approximate and use no GPS data.
      </p>
      <div className="menu-list">
        {routes.map((d) => (
          <button key={d.id} onClick={() => open({ kind: 'dispatch', id: d.id })}>
            <Truck size={18} />
            <span>
              <strong>
                {d.manifestCode} · {d.destinationZone}
              </strong>
              <small>
                {d.courierName} · {d.recipientOrg}
              </small>
            </span>
          </button>
        ))}
        {!routes.length && <Empty text="No dispatches in transit." />}
      </div>
    </>
  )
}
export function AuditDetail({ event: e, data }: Detail & { event: AuditEvent }) {
  return (
    <>
      <h3>{words(e.action)}</h3>
      <Facts
        items={[
          ['Record', recordName(e, data)],
          ['Type', e.entityType],
          ['Actor', e.actorRole],
          ['Time (ET)', time(e.createdAt, true)],
        ]}
      />
      {(['previousState', 'nextState'] as const).map((key) => (
        <div key={key}>
          <h4>{key === 'previousState' ? 'Before' : 'After'}</h4>
          <pre>{e[key] ? JSON.stringify(e[key], null, 2) : 'No recorded state'}</pre>
        </div>
      ))}
    </>
  )
}
export function Help({ demo }: { demo: boolean }) {
  return (
    <div className="help">
      <h3>Follow a dispatch</h3>
      <p>
        Choose a hub, select <strong>New dispatch</strong> and pick a recipient and item. Assign a
        courier now or leave the job in the pool. Open its manifest to accept pickup and later confirm
        delivery.
      </p>
      <h3>Check inventory</h3>
      <p>
        Open an item to see its reorder point, allocated units and history. Removing units requires a
        reason. Check the audit log for the recorded change.
      </p>
      <h3>Shortcuts</h3>
      <p className="line">
        <span>
          <Search size={15} /> Search this hub
        </span>
        <kbd>Ctrl / ⌘ K</kbd>
      </p>
      <p className="line">
        New dispatch<kbd>N</kbd>
      </p>
      <p className="line">
        Close window<kbd>Esc</kbd>
      </p>
      <p>
        On desktop, drag a panel divider to resize it or double-click to reset. Use the left and right
        keys when the divider has focus.
      </p>
      <p>
        {demo
          ? 'All sample records are fictional. Reloading restores the demo.'
          : 'Everyone connected to this demo can see your changes. Use fictional data. Disconnect to return to this tab’s local records.'}{' '}
        Times use New York time. The map illustrates preset zones.
      </p>
    </div>
  )
}
