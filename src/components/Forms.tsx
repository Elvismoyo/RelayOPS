import { useState } from 'react'
import { Check, MapPin, Plus, Truck } from 'lucide-react'
import { directoryId } from '../model/connection.ts'
import { HUB_RECIPIENT_DIRECTORY } from '../data/recipientDirectory.ts'
import {
  active,
  eligible,
  nextStep,
  statusLabel,
  validate,
  type Change,
  type HubOverviewResponse,
} from '../model/rules.ts'
import { stockState, time, personName, words, type Open } from '../model/display.ts'
import type { InventorySku, DispatchBatch } from '../types/dispatch.ts'
import { Facts, Select, Status, Priority, Issue } from './UI.tsx'

export interface Editor {
  data: HubOverviewResponse
  open: Open
  busy: boolean
  saving?: boolean
  submit: (change: Change, message: string) => void
}
export function NewDispatch({ data, hubId, open, busy, saving, submit }: Editor & { hubId: string }) {
  const groups = HUB_RECIPIENT_DIRECTORY[directoryId(hubId)] ?? []
  const recipients = groups.flatMap((g) => g.recipients)
  const first = data.inventory.find((i) => i.unitsOnHand > 0)
  // Initialize once per dialog. A refreshed inventory array must not wipe
  // destination edits, even when a server validation error keeps us here.
  const [preset, choose] = useState(recipients[0]?.id ?? 'custom')
  const [priority, tier] = useState<DispatchBatch['priority']>(
    recipients[0]?.defaultPriority ?? 'STANDARD',
  )
  const [org, setOrg] = useState('')
  const [zone, setZone] = useState('')
  const [sku, setSku] = useState(first?.id ?? '')
  const [qty, setQty] = useState(String(Math.min(5, first?.unitsOnHand ?? 0)))
  const [driver, setDriver] = useState('')
  const address = recipients.find((r) => r.id === preset)
  const item = data.inventory.find((s) => s.id === sku)
  const remaining = item?.unitsOnHand ?? 0
  const change: Change = {
    kind: 'create',
    payload: {
      recipientOrg: address?.orgName ?? org.trim(),
      destinationZone: address?.zone ?? zone.trim(),
      skuId: sku,
      quantity: Number(qty),
      courierId: driver || null,
      priority,
    },
  }
  const error = validate(data, change)
  return (
    <form
      className="form"
      onSubmit={(e) => {
        e.preventDefault()
        if (!busy && !error) submit(change, 'Dispatch added to the queue.')
      }}
    >
      <label>
        Recipient
        <Select
          value={preset}
          onChange={(e) => {
            choose(e.target.value)
            tier(recipients.find((r) => r.id === e.target.value)?.defaultPriority ?? 'STANDARD')
          }}
        >
          <option value="custom">Custom recipient</option>
          {groups.map((g) => (
            <optgroup key={g.zoneLabel} label={g.zoneLabel}>
              {g.recipients.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.orgName}
                </option>
              ))}
            </optgroup>
          ))}
        </Select>
      </label>
      {address ? (
        <div className="subinfo">
          <MapPin size={16} />
          {address.zone} · {address.facilityType}
        </div>
      ) : (
        <div className="field-row">
          <label>
            Organization
            <input
              placeholder="Organization name"
              required
              minLength={2}
              maxLength={120}
              value={org}
              onChange={(e) => setOrg(e.target.value)}
            />
          </label>
          <label>
            Delivery zone
            <input
              placeholder="Neighborhood"
              required
              minLength={2}
              maxLength={120}
              value={zone}
              onChange={(e) => setZone(e.target.value)}
            />
          </label>
        </div>
      )}
      <label>
        Inventory item
        <Select value={sku} onChange={(e) => setSku(e.target.value)} required>
          {!item && <option value="">Choose an item</option>}
          {data.inventory.map((s) => (
            <option value={s.id} disabled={!s.unitsOnHand} key={s.id}>
              {s.name} · {s.skuCode}
            </option>
          ))}
        </Select>
      </label>
      <div className="field-row quantity">
        <label>
          Courier
          <Select value={driver} onChange={(e) => setDriver(e.target.value)}>
            <option value="">Pool queue (unassigned)</option>
            {data.couriers.filter(eligible).map((c) => (
              <option key={c.id} value={c.id}>
                {c.fullName} ({c.activeLoadCount}/{c.maxCapacity})
              </option>
            ))}
          </Select>
        </label>
        <label>
          Quantity
          <input
            required
            type="number"
            min={1}
            step={1}
            max={Math.min(remaining, 10000)}
            inputMode="numeric"
            value={qty}
            onChange={(e) => setQty(e.target.value)}
          />
        </label>
      </div>
      <small className="subinfo">
        {item ? item.skuCode + ' · ' : ''}
        {remaining} units available
      </small>
      <fieldset>
        <legend>Priority</legend>
        <div className="segment">
          {(['STANDARD', 'EXPRESS'] as const).map((p) => (
            <button type="button" key={p} aria-pressed={priority === p} onClick={() => tier(p)}>
              {words(p)}
            </button>
          ))}
        </div>
      </fieldset>
      {error && <Issue text={error} />}
      <div className="actions">
        <button type="button" className="secondary" disabled={busy} onClick={() => open(null)}>
          Cancel
        </button>
        <button className="primary" disabled={busy || !!error}>
          <Plus size={17} />
          {saving ? 'Saving…' : 'Queue dispatch'}
        </button>
      </div>
    </form>
  )
}

export function DispatchDetail({ row, open, busy, saving, submit }: Editor & { row: DispatchBatch }) {
  const label =
    row.status === 'IN_TRANSIT'
      ? 'Confirm delivery'
      : row.courierId
        ? 'Accept pickup'
        : 'Dispatch from pool'
  const step = nextStep[row.status]
  return (
    <>
      <div className="line">
        <Status value={row.status} />
        <Priority row={row} />
      </div>
      <h3>{row.recipientOrg}</h3>
      <p className="location">
        <MapPin size={16} />
        {row.destinationZone}
      </p>
      <Facts
        items={[
          ['Courier', personName(row)],
          ['Updated (ET)', time(row.updatedAt, true)],
          ['Quantity', row.quantity + ' units'],
          ['Item', row.skuName],
        ]}
      />
      {row.status === 'EXCEPTION' ? (
        <Issue text="This manifest needs review. Resolve the exception with the hub before continuing." />
      ) : (
        <ol className="stages">
          {(['QUEUED', 'IN_TRANSIT', 'DELIVERED'] as const).map((step, i) => {
            const current = ['QUEUED', 'IN_TRANSIT', 'DELIVERED'].indexOf(row.status)
            return (
              <li
                key={step}
                className={current >= i ? 'reached' : ''}
                aria-current={current === i ? 'step' : undefined}
              >
                <span>{current >= i && <Check size={12} />}</span>
                {statusLabel[step]}
              </li>
            )
          })}
        </ol>
      )}
      <div className="actions">
        <button
          className="secondary"
          disabled={busy}
          onClick={() => open({ kind: 'inventory', id: row.skuId })}
        >
          View item
        </button>
        {step && (
          <button
            className="primary"
            disabled={busy}
            onClick={() =>
              submit(
                { kind: 'advance', id: row.id, from: row.status },
                row.manifestCode + ' · ' + statusLabel[step],
              )
            }
          >
            <Truck size={17} />
            {saving ? 'Saving…' : label}
          </button>
        )}
      </div>
    </>
  )
}
const reasons = [
  'Damaged / Compromised Seal',
  'Expired / Cold-Chain Breach',
  'Cycle Count Shrinkage',
  'Internal Hub Transfer',
]
export function StockDetail({ sku, data, open, busy, saving, submit }: Editor & { sku: InventorySku }) {
  const [add, setAdd] = useState(true)
  const [amount, setAmount] = useState('50')
  const [usingPreset, setUsingPreset] = useState(true)
  const [reason, setReason] = useState(reasons[0])
  const linked = data.dispatches.filter((d) => d.skuId === sku.id)
  const events = data.auditEvents.filter((e) => e.entityId === sku.id)
  const units = Number(amount)
  const delta = units > 0 ? (add ? 1 : -1) * units : 0
  const change: Change = {
    kind: 'adjust',
    id: sku.id,
    delta,
    // Preserve the audit vocabulary of the original quick-add and custom forms.
    reason: add ? (usingPreset ? 'Supplier replenishment' : 'Manual shelf replenishment') : reason,
  }
  const error = units > 0 ? validate(data, change) : 'Enter a positive whole number.'
  const target = Math.max(sku.reorderThreshold * 2.5, sku.unitsOnHand, 1)
  return (
    <>
      <h3>{sku.name}</h3>
      <p className="location">
        {sku.skuCode} · {sku.category}
      </p>
      <div className="shelf">
        <div className="line">
          <strong>{sku.unitsOnHand} units</strong>
          <span>{stockState(sku)}</span>
        </div>
        <div className="bar">
          <i style={{ width: (100 * sku.unitsOnHand) / target + '%' }} />
          <b style={{ left: (100 * sku.reorderThreshold) / target + '%' }} />
        </div>
        <div className="line">
          <small>Reorder at {sku.reorderThreshold}</small>
          <small>
            {linked.filter(active).reduce((total, d) => total + d.quantity, 0)} units allocated
          </small>
        </div>
      </div>
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault()
          if (!busy && !error)
            submit(change, sku.skuCode + ' updated by ' + (delta > 0 ? '+' : '') + delta + ' units.')
        }}
      >
        <div className="segment">
          {[true, false].map((a) => (
            <button
              type="button"
              key={String(a)}
              aria-pressed={a === add}
              onClick={() => {
                setAdd(a)
                setUsingPreset(true)
                setAmount(a ? '50' : '5')
              }}
            >
              {a ? 'Restock' : 'Remove stock'}
            </button>
          ))}
        </div>
        <label>
          Units
          <input
            type="number"
            required
            min={1}
            inputMode="numeric"
            step={1}
            max={add ? 5000 : Math.min(5000, sku.unitsOnHand)}
            value={amount}
            onChange={(e) => {
              setUsingPreset(false)
              setAmount(e.target.value)
            }}
          />
        </label>
        <div className="presets">
          {(add ? [25, 50, 100] : [1, 5, 10, 25]).map((n) => (
            <button
              type="button"
              key={n}
              disabled={!add && n > sku.unitsOnHand}
              aria-pressed={usingPreset && Number(amount) === n}
              onClick={() => {
                setUsingPreset(true)
                setAmount(String(n))
              }}
            >
              {add ? '+' : '−'}
              {n}
            </button>
          ))}
        </div>
        {!add && (
          <label>
            Reason for removal
            <Select value={reason} onChange={(e) => setReason(e.target.value)}>
              {reasons.map((r) => (
                <option key={r}>{r}</option>
              ))}
            </Select>
          </label>
        )}
        {error ? (
          <Issue text={error} />
        ) : (
          <p className="balance">
            After adjustment <strong>{sku.unitsOnHand + delta} units</strong>
          </p>
        )}
        <button className="primary" disabled={busy || !!error}>
          {saving ? 'Saving…' : add ? 'Confirm restock' : 'Confirm removal'}
        </button>
      </form>
      <details>
        <summary>Linked dispatches ({linked.length})</summary>
        {linked.map((d) => (
          <button key={d.id} className="mini-row" onClick={() => open({ kind: 'dispatch', id: d.id })}>
            {d.manifestCode} · {d.quantity} units
            <Status value={d.status} />
          </button>
        ))}
      </details>
      <details>
        <summary>Stock history ({events.length})</summary>
        {events.map((e) => (
          <button key={e.id} className="mini-row" onClick={() => open({ kind: 'audit', id: e.id })}>
            {words(e.action)}
            <small>{time(e.createdAt, true)}</small>
          </button>
        ))}
      </details>
    </>
  )
}
