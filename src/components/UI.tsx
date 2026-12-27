import {
  useEffect,
  useId,
  useRef,
  type ReactNode,
  type InputHTMLAttributes,
  type SelectHTMLAttributes,
} from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  CircleX,
  Inbox,
  LoaderCircle,
  Search,
  X,
  Zap,
} from 'lucide-react'
import type { Courier, DispatchBatch, DispatchStatus } from '../types/dispatch.ts'
import { statusLabel } from '../model/rules.ts'
import { useResizableSplit } from '../hooks/useResizableSplit.ts'

const portraits: Record<string, number> = {
  'cour-01': 0,
  'cour-02': 1,
  'cour-03': 2,
  'tenant-bk-north-driver-0': 3,
  'cour-04': 3,
  'tenant-qns-central-driver-0': 0,
  'tenant-qns-central-driver-1': 1,
  'tenant-qns-central-driver-2': 2,
}
export function Avatar({ name, id }: { name: string; id?: string | null }) {
  const pos = id ? portraits[id.replace(/^demo-/, '')] : undefined
  const initials = name
    .split(/\s+/)
    .slice(0, 2)
    .map((n) => n[0])
    .join('')
    .toUpperCase()
  return (
    <span aria-hidden="true" className={'avatar ' + (pos === undefined ? '' : 'photo portrait-' + pos)}>
      {pos === undefined ? initials : ''}
    </span>
  )
}
export function Status({ value }: { value: DispatchStatus }) {
  return (
    <span className={'badge ' + value}>
      <i />
      {statusLabel[value]}
    </span>
  )
}
export function Priority({ row }: { row: DispatchBatch }) {
  return row.priority === 'EXPRESS' ? (
    <span className="express">
      <Zap size={14} fill="currentColor" />
      Express
    </span>
  ) : (
    <span className="standard">Standard</span>
  )
}
export function Meter({ courier: c }: { courier: Courier }) {
  const pct = c.maxCapacity ? Math.min(100, (100 * c.activeLoadCount) / c.maxCapacity) : 0
  return (
    <div className="load">
      <span>
        {c.activeLoadCount} <span>/ {c.maxCapacity}</span>
      </span>
      <div className="bar">
        <i style={{ width: pct + '%' }} className={pct >= 90 ? 'high' : ''} />
      </div>
    </div>
  )
}
export function SearchInput({
  value,
  label,
  onChange,
  ...rest
}: { value: string; label: string; onChange: (value: string) => void } & Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'onChange'
>) {
  return (
    <div className="input-search">
      <Search size={17} />
      <input
        type="search"
        value={value}
        aria-label={label}
        placeholder={label}
        onChange={(e) => onChange(e.target.value)}
        {...rest}
      />
      {value && (
        <button aria-label="Clear search" onClick={() => onChange('')}>
          <CircleX size={17} />
        </button>
      )}
    </div>
  )
}
export function Select({ children, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <span className="select">
      <select {...props}>{children}</select>
      <ChevronDown size={16} aria-hidden="true" />
    </span>
  )
}
export function Empty({ clear, text = 'No results found' }: { clear?: () => void; text?: string }) {
  return (
    <div className="empty">
      <Inbox size={28} />
      <p>{text}</p>
      {clear && (
        <button className="link" onClick={clear}>
          Clear filters
        </button>
      )}
    </div>
  )
}
export function Loading() {
  return (
    <div className="empty" role="status">
      <LoaderCircle className="spin" />
      Loading workspace…
    </div>
  )
}
export function Facts({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="facts">
      {items.map(([key, value]) => (
        <div key={key}>
          <dt>{key}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  )
}
export function Notice({ text, dismiss }: { text: string; dismiss: () => void }) {
  useEffect(() => {
    const timer = setTimeout(dismiss, 3800)
    return () => clearTimeout(timer)
  }, [text, dismiss])
  return (
    <div role="status" className="notice">
      <CheckCircle2 size={19} />
      {text}
      <button onClick={dismiss} aria-label="Dismiss">
        <X size={16} />
      </button>
    </div>
  )
}
export function Issue({ text }: { text: string }) {
  return (
    <p className="issue" role="alert">
      <AlertTriangle size={17} />
      {text}
    </p>
  )
}

export function Dialog({
  title,
  children,
  close,
  kind,
  locked = false,
}: {
  title: string
  children: ReactNode
  close: () => void
  kind: string
  locked?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()
  useEffect(() => {
    const element = ref.current!
    element.showModal()
    element.querySelector<HTMLInputElement>('input[type=search]')?.focus()
    return () => element.close()
  }, [])
  return (
    <dialog
      ref={ref}
      aria-labelledby={id}
      className={'modal ' + kind}
      onCancel={(e) => {
        e.preventDefault()
        if (!locked) close()
      }}
      onClick={(e) => {
        if (e.target === ref.current && !locked) close()
      }}
    >
      <div className="dialog-body">
        <div className="dialog-head">
          <h2 id={id}>{title}</h2>
          <button className="icon" onClick={close} disabled={locked} aria-label="Close dialog">
            <X size={21} />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  )
}
export function Divider({
  split,
  label,
}: {
  split: ReturnType<typeof useResizableSplit>
  label: string
}) {
  if (!split.isSplitActive) return null
  return (
    <div
      role="separator"
      tabIndex={0}
      className={'divider' + (split.isDragging ? ' dragged' : '')}
      aria-orientation="vertical"
      aria-label={label}
      title="Drag to resize. Double-click to reset."
      aria-valuemin={split.minWidth}
      aria-valuemax={split.effectiveMax}
      aria-valuenow={split.width}
      onPointerDown={split.handlePointerDown}
      onKeyDown={split.handleKeyDown}
      onDoubleClick={split.resetWidth}
    />
  )
}
