import { useId, useState, useRef, type PointerEvent } from 'react'
import { Expand, Minus, Plus, Truck, Warehouse } from 'lucide-react'
import type { DispatchBatch } from '../types/dispatch.ts'
import type { Open } from '../model/display.ts'
import { directoryId } from '../model/connection.ts'
import { HUB_RECIPIENT_DIRECTORY } from '../data/recipientDirectory.ts'

// Preset zones are schematics. The REST contract has no GPS coordinates.
// Only join on known hub + zone pairs and keep custom destinations in the list.
type Path = [number, number, string]
const brooklyn: Path[] = [
  [247, 158, '306,141 280,157 265,147 236,165 209,149'],
  [269, 74, '307,122 287,128 269,74 241,65'],
  [373, 58, '353,118 343,98 373,82 373,42 394,31'],
  [466, 92, '373,124 399,137 455,90 489,98'],
  [142, 229, '305,163 249,206 193,203 142,229 134,259'],
  [219, 197, '295,162 269,199 230,188 206,213'],
  [178, 265, '296,164 270,212 219,228 171,266 163,284'],
  [102, 269, '293,171 253,225 198,245 102,269 72,255'],
  [309, 236, '351,165 322,186 322,210 295,252 315,276'],
  [336, 255, '357,175 350,206 332,259 310,283'],
  [206, 263, '278,195 240,205 194,268 175,280'],
  [231, 265, '330,189 269,211 230,265 226,279'],
  [518, 170, '374,158 404,136 447,155 480,137 533,183 554,174 589,203'],
  [488, 231, '355,169 474,198 492,249 540,260'],
  [144, 272, '326,201 258,236 171,263 123,285'],
]
const queens: Path[] = [
  [182, 68, '306,122 249,153 215,117 175,62 129,87'],
  [144, 187, '297,141 231,199 190,169 144,187 103,183'],
  [258, 112, '301,133 266,143 254,100 195,86'],
  [304, 221, '351,170 315,199 304,221 279,266'],
  [481, 87, '383,117 411,139 475,84 520,99 546,74'],
  [510, 229, '391,172 420,152 473,191 506,226 545,255'],
]
const points: Record<string, Map<string, Path>> = {}
for (const [id, paths] of [
  ['tenant-bk-north', brooklyn],
  ['tenant-qns-central', queens],
] as const) {
  // Use a stable directory ID even if recipients are reordered or added.
  const byId = new Map(
    HUB_RECIPIENT_DIRECTORY[id].flatMap((g) => g.recipients).map((r) => [r.id, r.zone]),
  )
  const prefix = id === 'tenant-bk-north' ? 'rec-bk-' : 'rec-qn-'
  const zones = new Map<string, Path>()
  paths.forEach((path, i) => {
    const zone = byId.get(prefix + String(i + 1).padStart(2, '0'))
    if (zone) zones.set(zone, path)
  })
  points[id] = zones
}
const avenues = [
  'M-20 140L102 96 128 103 235 133 308 139 390 161 441 185 498 203 559 228 686 267',
  'M-20 274L84 255 187 214 Q207 206 224 211L287 226 379 240 516 276 671 304',
  'M164 326L236 234 262 207 323 166 376 123 443 67 504 -10',
  'M190 320L281 272 370 242 418 209 540 139 690 54',
  'M422 -24L408 78 454 119 522 175 590 230 672 286',
  'M-20 205L86 181 156 132 221 96 293 50 408 -21',
  'M494 -10L567 69 641 123 688 155',
  'M285 323L321 207 323 172 327 147 309 92 268 -28',
  'M92 326L164 235 199 209 229 164 262 143 358 77 450 -15',
]
function Streets({ queens: q }: { queens: boolean }) {
  const id = useId().replaceAll(':', '')
  const pattern = (i: number) => 'url(#' + id + i + ')'
  return (
    <svg viewBox="0 0 660 300" preserveAspectRatio="none" className="streets" aria-hidden="true">
      <defs>
        {[22, -31, 12, 43, -15].map((angle, i) => (
          <pattern
            key={angle}
            id={id + i}
            patternUnits="userSpaceOnUse"
            width={i === 2 ? 75 : 87}
            height={i === 3 ? 46 : 52}
            patternTransform={'rotate(' + angle + ')'}
          >
            <rect width="100%" height="100%" fill="var(--blocks)" />
            <path
              d="M0 0H88V52H0z M42 0V52 M0 13H88M0 26H88M0 39H88"
              fill="none"
              stroke="var(--roads)"
              strokeWidth="2.8"
            />
            <path d="M0 0H88V52H0z" strokeWidth="4" stroke="var(--roads)" fill="none" />
            <path d="M7 6H29M51 33H68M46 20H56M17 44H35" stroke="var(--lot)" strokeWidth="4" />
          </pattern>
        ))}
      </defs>
      <rect width="660" height="300" fill={pattern(0)} />
      <path d="M0 0H409L389 84 234 162 0 286Z" fill={pattern(1)} />
      <path d="M180 300L264 160 414 217 478 197 660 266V300Z" fill={pattern(2)} />
      <path d="M425 0H660V142L450 180 397 114Z" fill={pattern(4)} />
      <path d="M660 63L568 115 487 129 406 199 659 264Z" fill={pattern(3)} />
      <g fill="var(--park)">
        <path d="M13 67l45-27 17 28-46 24z M387 209l35-21 20 23-37 16z M539 61l43-12 21 36-39 24-11-9z M586 211l60-21 13 52-35 12z M221 271l26-18 22 21-28 27-22-9z M347 30l26-15 12 18-24 13z M278 94l24-15 15 23-29 12z M384 92l24-4 3 17-21 3z" />
        <path d="M51 255l21-7 5 14-23 10z M490 296l33-13 12 19h-49z M600 28l31-17 9 18-28 15zM487 64l18-4 6 21-17 8z" />
      </g>
      <g fill="var(--water)" stroke="var(--bank)" strokeWidth="1.6">
        {q ? (
          <path d="M46 -10Q-3 94 33 170L83 222 109 280 176 306H127L66 269 36 220 0 178V-10z" />
        ) : (
          <>
            <path d="M188 -10L166 29 170 71 161 103 148 125 132 146 94 175 39 193-5 202V261L35 249 81 229 114 207 142 193 161 180 178 164 204 148 214 127 221 99 232 77 229 49 246 19 268 -15Z" />
            <path d="M108 205l35-8 25-14 22 3-6 21 21-10 4 11-24 15-9-12-10 8-18-15-27 12zM227 42l16-13 48 17 12-4-5-20 24-8 12-21h10l-17 28-20 5 6 26-24 3-38-16-22 10z" />
            <path d="M181 163l20 5 9-8-18-6z M204 144l21 4 1-4-19-6z M222 92l14-4-2-5-12 5z" />
          </>
        )}
      </g>
      <g fill="none" strokeLinecap="round" strokeLinejoin="round">
        {avenues.map((d, i) => (
          <g key={i}>
            <path d={d} stroke="var(--curb)" strokeWidth={i < 2 ? 8 : 5.2} />
            <path d={d} stroke="var(--roads)" strokeWidth={i < 2 ? 6 : 4} />
          </g>
        ))}
        <path
          d="M92 310Q150 250 200 246T283 212L293 187Q302 168 340 168T412 149Q448 129 435 111T420 72L451 -9"
          stroke="var(--curb)"
          strokeWidth="8"
        />
        <path
          d="M92 310Q150 250 200 246T283 212L293 187Q302 168 340 168T412 149Q448 129 435 111T420 72L451 -9"
          stroke="var(--roads)"
          strokeWidth="5.4"
        />
      </g>
    </svg>
  )
}
const bkLabels = [
  ['LOWER EAST SIDE', 13, 26],
  ['East River', 26, 16],
  ['Greenpoint', 47, 10],
  ['Williamsburg', 45, 30],
  ['DUMBO', 17, 80],
  ['Bushwick', 86, 43],
  ['Bedford-Stuyvesant', 68, 86],
  ['Navy Yard', 30, 78],
  ['East Williamsburg', 74, 21],
  ['Fort Greene', 37, 95],
] as const
const qnLabels = [
  ['Astoria', 18, 11],
  ['Sunnyside', 33, 54],
  ['Jackson Heights', 64, 17],
  ['Ridgewood', 53, 65],
  ['Maspeth', 34, 73],
  ['Forest Hills', 83, 57],
  ['Queens', 60, 87],
] as const

export default function RouteMap({
  id,
  rows,
  open,
  expanded = false,
}: {
  id: string
  rows: DispatchBatch[]
  open: Open
  expanded?: boolean
}) {
  const [zoom, setZoom] = useState(1)
  const [pos, setPos] = useState([0, 0])
  const drag = useRef<number[]>([])
  const hub = directoryId(id)
  const q = hub === 'tenant-qns-central'
  const zones = points[hub]
  // Keep the most recently updated manifest for each shared destination.
  const routes = Array.from(
    new Map(
      rows
        .slice()
        .reverse()
        .filter((d) => d.status === 'IN_TRANSIT' && zones?.has(d.destinationZone))
        .map((d) => [d.destinationZone, d]),
    ).values(),
  )
  function move(x: number, y: number, z = zoom) {
    const limit = 50 * (z - 1)
    setPos([x, y].map((n) => Math.max(-limit, Math.min(limit, n))))
  }
  function resize(delta: number) {
    const z = Math.max(1, Math.min(2.5, zoom + delta))
    setZoom(z)
    move(pos[0], pos[1], z)
  }
  function start(e: PointerEvent<HTMLDivElement>) {
    if (zoom <= 1 || (e.target as Element).closest('button')) return
    drag.current = [e.clientX, e.clientY, ...pos]
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  function pan(e: PointerEvent<HTMLDivElement>) {
    if (!e.currentTarget.hasPointerCapture(e.pointerId) || !drag.current.length) return
    const [x, y, a, b] = drag.current
    move(
      a + (100 * (e.clientX - x)) / e.currentTarget.clientWidth,
      b + (100 * (e.clientY - y)) / e.currentTarget.clientHeight,
    )
  }
  if (!zones) return <div className="empty">No schematic map is available for this hub.</div>
  return (
    <div
      className={'map-window' + (zoom > 1 ? ' magnified' : '')}
      onPointerDown={start}
      onPointerMove={pan}
      tabIndex={zoom > 1 ? 0 : -1}
      role="group"
      aria-label="Illustrative routes by zone. Zoom, then drag or use the arrow keys to pan."
      onKeyDown={(e) => {
        const offset: Record<string, number[]> = {
          ArrowLeft: [10, 0],
          ArrowRight: [-10, 0],
          ArrowUp: [0, 10],
          ArrowDown: [0, -10],
        }
        const delta = offset[e.key]
        if (delta && zoom > 1) {
          e.preventDefault()
          move(pos[0] + delta[0], pos[1] + delta[1])
        }
      }}
    >
      <div
        className="map-world"
        style={{ transform: 'translate(' + pos[0] + '%,' + pos[1] + '%) scale(' + zoom + ')' }}
      >
        <Streets queens={q} />
        {(q ? qnLabels : bkLabels).map(([label, x, y], i) => (
          <span
            className={'map-label ' + (q ? 'qn-label-' : 'label-') + i}
            key={label}
            style={{ left: x + '%', top: y + '%' }}
          >
            {label}
          </span>
        ))}
        <svg viewBox="0 0 660 300" preserveAspectRatio="none" className="routes" aria-hidden="true">
          {routes.map((d) => {
            const path = zones.get(d.destinationZone)![2]
            const [x, y] = path.split(' ').at(-1)!.split(',')
            return (
              <g key={d.id}>
                <polyline points={'332,143 ' + path} stroke="var(--roads)" strokeWidth="7" />
                <polyline points={'332,143 ' + path} stroke="var(--path)" strokeWidth="3.8" />
                <circle cx={x} cy={y} r="5" stroke="var(--path)" strokeWidth="3" fill="white" />
              </g>
            )
          })}
        </svg>
        <span className="hub-marker" title="Dispatch hub" style={{ scale: 1 / zoom }}>
          <Warehouse size={20} />
        </span>
        {routes.map((row) => {
          const [x, y] = zones.get(row.destinationZone)!
          return (
            <button
              className="driver-marker"
              key={row.id}
              onClick={() => open({ kind: 'dispatch', id: row.id })}
              style={{ left: x / 6.6 + '%', top: y / 3 + '%', scale: 1 / zoom }}
              title={row.manifestCode + ' · ' + row.destinationZone}
              aria-label={'Open ' + row.manifestCode + ' to ' + row.destinationZone}
            >
              <Truck size={16} />
            </button>
          )
        })}
      </div>
      <div className="zoom">
        <button onClick={() => resize(0.5)} aria-label="Zoom in" disabled={zoom >= 2.5}>
          <Plus size={17} />
        </button>
        <button onClick={() => resize(-0.5)} aria-label="Zoom out" disabled={zoom === 1}>
          <Minus size={17} />
        </button>
      </div>
      {!expanded && (
        <button
          className="expand-map"
          onClick={() => open({ kind: 'map' })}
          aria-label="Expand route map"
        >
          <Expand size={17} />
        </button>
      )}
      <span className="map-note">{routes.length ? 'Illustrative routes' : 'No mapped routes'}</span>
    </div>
  )
}
