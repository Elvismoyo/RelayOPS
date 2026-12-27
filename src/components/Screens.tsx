import { useState } from 'react'
import { ChevronLeft, ChevronRight, Download, Package, Plus, Truck, UserRound } from 'lucide-react'
import { useResizableSplit } from '../hooks/useResizableSplit.ts'
import { contains, isLow, matchesDispatch, recent, statusLabel } from '../model/rules.ts'
import type { DispatchBatch, DispatchStatus } from '../types/dispatch.ts'
import {
  age,
  availability,
  eventInfo,
  personName,
  recordName,
  saveCsv,
  stockState,
  time,
  words,
  type Open,
  type ScreenProps,
} from '../model/display.ts'
import { Avatar, Divider, Empty, Meter, Priority, SearchInput, Select, Status } from './UI.tsx'
import RouteMap from './RouteMap.tsx'

export function Overview({ data, open, go, id, now }: ScreenProps & { id: string; now: number }) {
  const stats = [
    ['ALL', 'Total dispatches'],
    ['QUEUED', 'Queued'],
    ['IN_TRANSIT', 'In transit'],
    ['DELIVERED', 'Delivered'],
  ] as const
  const rows = recent(data.dispatches)
  const exceptions = rows.filter((d) => d.status === 'EXCEPTION').length
  const traveling = rows.filter((d) => d.status === 'IN_TRANSIT')
  const rail = useResizableSplit({
    storageKey: 'relayops.rightRailWidth',
    defaultWidth: 354,
    minWidth: 304,
    maxWidth: 475,
    minSiblingWidth: 438,
    growDirection: 'left',
    handleWidth: 18,
    breakpointPx: 780,
  })
  return (
    <>
      <div className="metrics">
        {stats.map(([status, label], i) => (
          <button className="surface metric" key={status} onClick={() => go('dispatches', status)}>
            <span>
              <span>{label}</span>
              <strong>
                {status === 'ALL' ? rows.length : rows.filter((d) => d.status === status).length}
              </strong>
            </span>
            <i aria-hidden="true" className={'art art-' + i} />
          </button>
        ))}
      </div>
      {exceptions > 0 && (
        <button className="exception-link" onClick={() => go('dispatches', 'EXCEPTION')}>
          <span className="badge EXCEPTION">
            <i />
            {exceptions} {exceptions === 1 ? 'exception' : 'exceptions'}
          </span>
          Review flagged dispatches
          <ChevronRight size={16} />
        </button>
      )}
      <div className={'split ' + (rail.isSplitActive ? 'side' : 'stacked')} ref={rail.containerRef}>
        <section className="surface map-panel">
          <div className="section-head">
            <h2>Route map</h2>
            <button className="route-count" onClick={() => go('dispatches', 'IN_TRANSIT')}>
              <i />
              {traveling.length} in transit
            </button>
          </div>
          <RouteMap {...{ id, rows, open }} />
        </section>
        <Divider split={rail} label="Resize courier panel" />
        <section
          className="surface fleet"
          style={rail.isSplitActive ? { width: rail.width } : undefined}
        >
          <div className="section-head">
            <h2>Courier capacity</h2>
            <button className="link" onClick={() => go('couriers')} aria-label="View all couriers">
              View all
            </button>
          </div>
          <div className="roster">
            {data.couriers.slice(0, 4).map((c) => (
              <button
                className="courier-row"
                key={c.id}
                onClick={() => open({ kind: 'courier', id: c.id })}
              >
                <span className="face">
                  <Avatar name={c.fullName} id={c.id} />
                  <i className={c.status} title={availability[c.status]} />
                </span>
                <span className="name">
                  <strong>{c.fullName}</strong>
                  <small>{c.vehicle}</small>
                </span>
                <Meter courier={c} />
              </button>
            ))}
            {!data.couriers.length && <Empty text="No couriers at this hub." />}
          </div>
        </section>
      </div>
      <section className="surface dispatch-list">
        <div className="section-head">
          <h2>Recent dispatches</h2>
          <button className="link" onClick={() => go('dispatches')} aria-label="View all dispatches">
            View all
          </button>
        </div>
        <Manifests rows={rows.slice(0, 6)} open={open} now={now} />
      </section>
    </>
  )
}

function Manifests({ rows, open, now }: { rows: DispatchBatch[]; open: Open; now: number }) {
  if (!rows.length) return <Empty text="No dispatches at this hub." />
  return (
    <table className="manifest-table" aria-label="Dispatch manifests">
      <thead>
        <tr>
          <th>Manifest</th>
          <th>Recipient</th>
          <th>Courier</th>
          <th>Priority</th>
          <th>Status</th>
          <th>Updated</th>
          <th aria-label="Open" />
        </tr>
      </thead>
      <tbody>
        {rows.map((d) => (
          <tr key={d.id} onClick={() => open({ kind: 'dispatch', id: d.id })}>
            <td className="manifest-code">
              <button
                aria-label={'View dispatch ' + d.manifestCode}
                onClick={(e) => {
                  e.stopPropagation()
                  open({ kind: 'dispatch', id: d.id })
                }}
              >
                <Package size={17} />
                {d.manifestCode}
              </button>
            </td>
            <td className="recipient">
              <strong>{d.recipientOrg}</strong>
              <small>{d.destinationZone}</small>
            </td>
            <td className="who">
              <span>
                {d.courierId ? (
                  <Avatar name={d.courierName} id={d.courierId} />
                ) : (
                  <span className="avatar unassigned">
                    <UserRound size={15} />
                  </span>
                )}
                {personName(d)}
              </span>
            </td>
            <td className="service">
              <Priority row={d} />
            </td>
            <td className="state">
              <Status value={d.status} />
            </td>
            <td className="updated" title={time(d.updatedAt, true)}>
              {age(d.updatedAt, now)}
            </td>
            <td className="reveal">
              <ChevronRight aria-hidden size={16} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

export function Dispatches({
  data,
  open,
  initial,
  now,
}: ScreenProps & { initial: string; now: number }) {
  const [term, search] = useState('')
  const [status, filter] = useState(initial)
  const [priority, tier] = useState('ALL')
  const [index, setIndex] = useState(0)
  const rows = recent(data.dispatches).filter(
    (d) =>
      matchesDispatch(d, term) &&
      (status === 'ALL' || d.status === status) &&
      (priority === 'ALL' || d.priority === priority),
  )
  const page = Math.min(index, Math.max(0, Math.ceil(rows.length / 10) - 1))
  const clear = () => {
    filter('ALL')
    search('')
    tier('ALL')
    setIndex(0)
  }
  return (
    <section className="surface dispatch-list">
      <div className="section-head tools">
        <SearchInput
          value={term}
          onChange={(v) => {
            search(v)
            setIndex(0)
          }}
          label="Search dispatches…"
        />
        <Select
          aria-label="Filter by status"
          value={status}
          onChange={(e) => {
            filter(e.target.value)
            setIndex(0)
          }}
        >
          <option value="ALL">All statuses</option>
          {(Object.keys(statusLabel) as DispatchStatus[]).map((k) => (
            <option key={k} value={k}>
              {statusLabel[k]}
            </option>
          ))}
        </Select>
        <Select
          aria-label="Filter by priority"
          value={priority}
          onChange={(e) => {
            tier(e.target.value)
            setIndex(0)
          }}
        >
          <option value="ALL">All priorities</option>
          <option value="STANDARD">Standard</option>
          <option value="EXPRESS">Express</option>
        </Select>
        <button className="secondary" disabled={!rows.length} onClick={() => saveCsv(rows)}>
          <Download size={16} />
          Export CSV
        </button>
      </div>
      {rows.length ? (
        <>
          <Manifests {...{ open, now }} rows={rows.slice(10 * page, 10 * page + 10)} />
          <div className="pager">
            <span>
              {10 * page + 1}–{Math.min(rows.length, 10 * page + 10)} of {rows.length} dispatches
            </span>
            <button
              aria-label="Previous page"
              disabled={page === 0}
              onClick={() => setIndex(page - 1)}
              className="icon"
            >
              <ChevronLeft size={18} />
            </button>
            <button
              aria-label="Next page"
              className="icon"
              disabled={10 * page + 10 >= rows.length}
              onClick={() => setIndex(page + 1)}
            >
              <ChevronRight size={18} />
            </button>
          </div>
        </>
      ) : (
        <Empty clear={clear} />
      )}
    </section>
  )
}

export function Inventory({ data, open, initial }: ScreenProps & { initial: string }) {
  const [term, search] = useState('')
  const [lowOnly, filter] = useState(initial === 'low')
  const rows = data.inventory.filter(
    (s) => contains(term, s.skuCode, s.name, s.category) && (!lowOnly || isLow(s)),
  )
  return (
    <section className="surface catalog">
      <div className="section-head tools">
        <SearchInput label="Search inventory…" value={term} onChange={search} />
        <button className="secondary" aria-pressed={lowOnly} onClick={() => filter(!lowOnly)}>
          Low stock ({data.inventory.filter(isLow).length})
        </button>
      </div>
      {rows.map((s) => (
        <div className="inventory-line" key={s.id}>
          <button className="product" onClick={() => open({ kind: 'inventory', id: s.id })}>
            <span className="hub-glyph">
              <Package size={19} />
            </span>
            <span>
              <strong>{s.name}</strong>
              <small>
                {s.skuCode} · {s.category}
              </small>
            </span>
          </button>
          <span className="levels">
            <strong>{s.unitsOnHand} units</strong>
            <small>Reorder at {s.reorderThreshold}</small>
          </span>
          <span className={'badge ' + (isLow(s) ? 'QUEUED' : 'DELIVERED')}>
            <i />
            {stockState(s)}
          </span>
          <button
            className="secondary"
            onClick={() => open({ kind: 'inventory', id: s.id })}
            aria-label={'Adjust stock for ' + s.name}
          >
            <Plus size={15} />
            Adjust
          </button>
        </div>
      ))}
      {!rows.length && (
        <Empty
          clear={() => {
            search('')
            filter(false)
          }}
        />
      )}
    </section>
  )
}

export function Couriers({ data, open }: ScreenProps) {
  const [term, search] = useState('')
  const list = data.couriers.filter((c) => contains(term, c.fullName, c.vehicle, availability[c.status]))
  return (
    <section className="surface catalog">
      <div className="section-head tools">
        <SearchInput label="Search couriers…" value={term} onChange={search} />
        <span className="muted">{list.length} couriers</span>
      </div>
      {list.map((c) => (
        <button key={c.id} className="fleet-line" onClick={() => open({ kind: 'courier', id: c.id })}>
          <span className="product">
            <Avatar name={c.fullName} id={c.id} />
            <span>
              <strong>{c.fullName}</strong>
              <small>{c.vehicle}</small>
            </span>
          </span>
          <span className={'badge ' + c.status}>
            <i />
            {availability[c.status]}
          </span>
          <Meter courier={c} />
          <ChevronRight size={17} />
        </button>
      ))}
      {!list.length && <Empty clear={() => search('')} />}
    </section>
  )
}

export function Audit({ data, open }: ScreenProps) {
  const [term, search] = useState('')
  const rows = data.auditEvents.filter((e) =>
    contains(
      term,
      recordName(e, data),
      e.actorRole,
      words(e.action),
      e.entityId,
      e.entityType,
      String(e.nextState?.reason || ''),
    ),
  )
  return (
    <section className="surface catalog">
      <div className="section-head tools">
        <SearchInput label="Search audit log…" value={term} onChange={search} />
        <span className="muted">{rows.length} events</span>
      </div>
      {rows.map((e) => (
        <button key={e.id} className="audit-line" onClick={() => open({ kind: 'audit', id: e.id })}>
          <span className="product">
            <span className="hub-glyph">
              {e.entityType.toLowerCase().includes('dispatch') ? (
                <Truck size={18} />
              ) : (
                <Package size={18} />
              )}
            </span>
            <span>
              <strong>{words(e.action)}</strong>
              <small>{recordName(e, data)}</small>
            </span>
          </span>
          <span>
            {eventInfo(e)}
            <small>{e.actorRole}</small>
          </span>
          <time>{time(e.createdAt, true)}</time>
          <ChevronRight size={17} />
        </button>
      ))}
      {!rows.length && <Empty clear={() => search('')} />}
    </section>
  )
}
