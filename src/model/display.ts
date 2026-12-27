import type { Courier, DispatchBatch, InventorySku, AuditEvent } from '../types/dispatch.ts'
import type { HubOverviewResponse } from './rules.ts'

export const pages = {
  overview: 'Overview',
  dispatches: 'Dispatches',
  inventory: 'Inventory',
  couriers: 'Couriers',
  audit: 'Audit log',
} as const
export type Page = keyof typeof pages
export type Panel =
  | {
      kind: 'new' | 'map' | 'help' | 'reset' | 'search' | 'alerts' | 'account' | 'hub' | 'menu'
    }
  | { kind: 'dispatch' | 'inventory' | 'courier' | 'audit'; id: string }
export type Open = (panel: Panel | null) => void
export type Go = (page: Page, filter?: string) => void
export interface ScreenProps {
  data: HubOverviewResponse
  open: Open
  go: Go
}
export const personName = (d: DispatchBatch) => (d.courierId ? d.courierName : 'Unassigned')
export const shortName = (value: string) => value.replace(/ (Micro-Hub|Depot)$/i, '')
export function time(value: string, withDay = false) {
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return value || '—'
  return date.toLocaleString('en-US', {
    timeZone: 'America/New_York',
    ...(withDay ? { month: 'short', day: 'numeric' } : {}),
    hour: 'numeric',
    minute: '2-digit',
  })
}
export const day = () =>
  new Date().toLocaleDateString('en-US', {
    timeZone: 'America/New_York',
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  })
export function age(value: string | number, now: number) {
  const stamp = typeof value === 'number' ? value : Date.parse(value)
  if (!Number.isFinite(stamp)) return String(value)
  const mins = Math.floor((now - stamp) / 60000)
  if (mins < 1) return 'just now'
  if (mins < 60) return mins + ' min ago'
  if (mins < 1440) return Math.floor(mins / 60) + ' hr ago'
  return time(new Date(stamp).toISOString(), true)
}
export function stockState(s: InventorySku) {
  return !s.unitsOnHand ? 'Out of stock' : s.unitsOnHand <= s.reorderThreshold ? 'Low stock' : 'In stock'
}
export const availability: Record<Courier['status'], string> = {
  ON_ROUTE: 'On route',
  AVAILABLE: 'Available',
  OFF_SHIFT: 'Off shift',
}
export const words = (action: string) =>
  action[0]?.toUpperCase() + action.slice(1).replaceAll('_', ' ').toLowerCase()
export function recordName(event: AuditEvent, data: HubOverviewResponse) {
  return (
    data.inventory.find((i) => i.id === event.entityId)?.name ||
    data.dispatches.find((i) => i.id === event.entityId)?.manifestCode ||
    event.entityId
  )
}
export function eventInfo(e: AuditEvent) {
  const old = e.previousState,
    after = e.nextState
  if (typeof after?.unitsOnHand === 'number')
    return String(old?.unitsOnHand ?? '—') + ' → ' + after.unitsOnHand + ' units'
  if (typeof after?.status === 'string')
    return (old?.status ? words(String(old.status)) + ' → ' : '') + words(after.status)
  return e.entityType
}
export function saveCsv(rows: DispatchBatch[]) {
  const records = [
    ['Manifest', 'Recipient', 'Zone', 'SKU', 'Quantity', 'Courier', 'Priority', 'Status', 'Updated'],
    ...rows.map((d) => [
      d.manifestCode,
      d.recipientOrg,
      d.destinationZone,
      d.skuName,
      d.quantity,
      personName(d),
      d.priority,
      d.status,
      d.updatedAt,
    ]),
  ]
  // Quoting handles delimiters. The prefix prevents user-entered names from
  // being interpreted as spreadsheet formulas when the CSV is opened.
  const csv = records.map((r) => r.map(csvCell).join(',')).join('\r\n')
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }))
  link.download = 'relayops-dispatches.csv'
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}
export function csvCell(value: string | number) {
  const s = String(value)
  return '"' + (/^\s*[=+@-]|^[\r\t\n]/.test(s) ? "'" : '') + s.replaceAll('"', '""') + '"'
}
