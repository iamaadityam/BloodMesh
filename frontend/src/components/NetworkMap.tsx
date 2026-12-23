import { useEffect, useRef, useState } from 'react'
import L from 'leaflet'
import { X } from 'lucide-react'
import { reducedMotion, restoreFocus } from '../lib/dom'
import { COMPONENT_LABEL, FACILITY_LABEL, FACILITY_TONE, TRANSFER_LABEL, facilityType } from '../lib/labels'
import { minutes, plural } from '../lib/format'
import type { InstitutionSummary, TransferItem } from '../types/api'
import { Badge } from './ui/Badge'
import { Select } from './ui/Field'

interface NetworkMapProps {
  institutions: InstitutionSummary[]
  transfers: TransferItem[]
  selectedTransferId: number | null
  onSelectTransfer?: (transferId: number | null) => void
  /** Set for a single facility's team: only its own stock is shown, partner sites by name. */
  ownId?: number
}

const ROUTE = '#0b1f3a'
const SELECTED = '#1b64be'
/** Finished or refused movements are not drawn: nothing is travelling on those routes. */
const LIVE = new Set(['RECOMMENDED', 'APPROVED', 'DISPATCHED'])

/** A shallow curve, so routes that share endpoints or cross stay distinguishable. */
function arc(from: InstitutionSummary, to: InstitutionSummary): Array<[number, number]> {
  const bend = 0.14
  const midLat = (from.lat + to.lat) / 2 + (to.lng - from.lng) * bend
  const midLng = (from.lng + to.lng) / 2 - (to.lat - from.lat) * bend
  return Array.from({ length: 25 }, (_, i) => {
    const t = i / 24
    const a = (1 - t) ** 2
    const b = 2 * t * (1 - t)
    return [a * from.lat + b * midLat + t * t * to.lat, a * from.lng + b * midLng + t * t * to.lng]
  })
}

/** Facility names come from the API, so tooltips are built from text nodes, never markup. */
function tip(title: string, ...lines: string[]) {
  const root = document.createElement('div')
  const strong = document.createElement('strong')
  strong.textContent = title
  root.append(strong)
  for (const line of lines) {
    const row = document.createElement('div')
    row.textContent = line
    root.append(row)
  }
  return root
}

export function NetworkMap({ institutions, transfers, selectedTransferId, onSelectTransfer, ownId }: NetworkMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const mapRef = useRef<L.Map | null>(null)
  const layerRef = useRef<L.LayerGroup | null>(null)
  const fittedRef = useRef('')
  const fittedTransferRef = useRef<number | null>(null)
  const findRef = useRef<HTMLSelectElement>(null)
  const [facilityId, setFacilityId] = useState<number | null>(null)
  const facility = institutions.find((i) => i.id === facilityId) ?? null
  const facilityStock = facility != null && (ownId == null || facility.id === ownId)

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return
    const map = L.map(containerRef.current, {
      center: [28.6139, 77.209],
      zoom: 11,
      zoomSnap: 0.25,
      // The map sits in the middle of a scrolling page; the wheel must keep scrolling it.
      scrollWheelZoom: false,
    })
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 18,
    }).addTo(map)
    mapRef.current = map
    layerRef.current = L.layerGroup().addTo(map)

    const observer = new ResizeObserver(() => map.invalidateSize())
    observer.observe(containerRef.current)
    return () => {
      observer.disconnect()
      map.remove()
      mapRef.current = null
      layerRef.current = null
      fittedRef.current = ''
      fittedTransferRef.current = null
    }
  }, [])

  // Frame the network once per set of facilities, so refreshes keep the user's own view.
  useEffect(() => {
    const map = mapRef.current
    const key = institutions.map((i) => i.id).join(',')
    if (!map || !key || fittedRef.current === key) return
    fittedRef.current = key
    map.fitBounds(L.latLngBounds(institutions.map((i) => [i.lat, i.lng])), { padding: [36, 36], maxZoom: 13, animate: false })
  }, [institutions])

  useEffect(() => {
    const map = mapRef.current
    const layer = layerRef.current
    if (!map || !layer) return
    layer.clearLayers()

    const byId = new Map(institutions.map((i) => [i.id, i]))
    const selected = transfers.find((t) => t.id === selectedTransferId) ?? null

    // One line per pair of facilities, weighted by the units moving between them.
    const pairs = new Map<string, TransferItem[]>()
    for (const t of transfers) {
      if (!LIVE.has(t.status)) continue
      const key = `${t.source_id}-${t.destination_id}`
      pairs.set(key, [...(pairs.get(key) ?? []), t])
    }
    for (const group of pairs.values()) {
      const from = byId.get(group[0].source_id)
      const to = byId.get(group[0].destination_id)
      if (!from || !to) continue
      const units = group.reduce((sum, t) => sum + t.quantity, 0)
      const proposed = group.every((t) => t.status === 'RECOMMENDED')
      const points = arc(from, to)
      L.polyline(points, {
        color: ROUTE,
        weight: Math.min(6, 1.4 + units * 0.35),
        opacity: selected ? 0.32 : 0.6,
        dashArray: proposed ? '5 6' : undefined,
        interactive: false,
      }).addTo(layer)
      // A wide invisible line makes thin routes easy to hit.
      L.polyline(points, { color: ROUTE, weight: 16, opacity: 0 })
        .bindTooltip(
          tip(`${from.name} → ${to.name}`, ...group.map((t) => `${t.quantity} × ${t.blood_group} ${COMPONENT_LABEL[t.component].toLowerCase()}, ${minutes(t.eta_minutes)}, ${TRANSFER_LABEL[t.status].toLowerCase()}`)),
          { sticky: true },
        )
        .on('click', () => {
          const current = group.findIndex((t) => t.id === selectedTransferId)
          onSelectTransfer?.(group[(current + 1) % group.length].id)
        })
        .addTo(layer)
    }

    const from = selected && byId.get(selected.source_id)
    const to = selected && byId.get(selected.destination_id)
    if (selected && from && to) {
      const points = arc(from, to)
      L.polyline(points, { color: '#fff', weight: 9, opacity: 0.95, interactive: false }).addTo(layer)
      L.polyline(points, { color: SELECTED, weight: 4.5, opacity: 1, interactive: false }).addTo(layer)
      // Bring a newly chosen route into view once. After that the view is the user's.
      if (fittedTransferRef.current !== selected.id) {
        fittedTransferRef.current = selected.id
        const bounds = L.latLngBounds([from.lat, from.lng], [to.lat, to.lng])
        if (!map.getBounds().contains(bounds)) {
          map.fitBounds(bounds, { padding: [60, 60], maxZoom: 13, animate: !reducedMotion() })
        }
      }
    }

    for (const inst of institutions) {
      const bank = inst.type === 'BLOOD_BANK'
      const stockVisible = ownId == null || inst.id === ownId
      const need = stockVisible ? inst.open_demand_units : 0
      const closed = stockVisible && inst.status_summary === 'UNAVAILABLE'
      const ends = inst.id === selected?.source_id || inst.id === selected?.destination_id
      const pin = document.createElement('span')
      pin.textContent = need > 0 ? String(need) : ''
      const size = need > 0 ? 24 : bank ? 16 : 14
      L.marker([inst.lat, inst.lng], {
        icon: L.divIcon({
          className: `bm-pin ${bank ? 'is-bank' : ''} ${need > 0 ? 'has-need' : ''} ${closed ? 'is-closed' : ''} ${ends ? 'is-end' : ''} ${inst.id === facilityId ? 'is-open' : ''}`,
          html: pin,
          iconSize: [size, size],
        }),
        // Keyboard users pick a facility from the list above the map instead of 15 tab stops.
        keyboard: false,
        zIndexOffset: ends ? 500 : need > 0 ? 200 : 0,
      })
        .bindTooltip(
          stockVisible
            ? tip(inst.name, `${facilityType(inst.type)}, ${(FACILITY_LABEL[inst.status_summary] ?? inst.status_summary).toLowerCase()}`, `${inst.total_units} in stock, ${need} still needed`)
            : tip(inst.name, facilityType(inst.type)),
          { direction: 'top', offset: [0, -size / 2] },
        )
        .on('click', () => setFacilityId(inst.id))
        .addTo(layer)
    }
  }, [institutions, transfers, selectedTransferId, onSelectTransfer, facilityId, ownId])

  const openFacility = (id: number | null) => {
    setFacilityId(id)
    const inst = institutions.find((i) => i.id === id)
    if (inst) mapRef.current?.panTo([inst.lat, inst.lng], { animate: !reducedMotion() })
  }

  const closeFacility = () => {
    setFacilityId(null)
    restoreFocus(() => findRef.current)
  }

  return (
    <section className="bm-map" aria-label="Facility network map">
      <div ref={containerRef} className="bm-map-canvas" />

      <div className="bm-map-find">
        <Select
          ref={findRef}
          aria-label="Find a facility"
          value={facilityId ?? ''}
          onValue={(v) => openFacility(v ? Number(v) : null)}
          options={[
            { value: '', label: 'Find a facility' },
            ...institutions.map((i) => ({ value: i.id, label: i.name })),
          ]}
        />
      </div>

      {facility ? (
        <div className="bm-map-card">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3>{facility.name}</h3>
              <div className="mt-1 flex flex-wrap gap-1.5">
                <Badge>{facilityType(facility.type)}</Badge>
                {facilityStock && (
                  <Badge tone={FACILITY_TONE[facility.status_summary] ?? 'neutral'}>
                    {FACILITY_LABEL[facility.status_summary] ?? facility.status_summary}
                  </Badge>
                )}
              </div>
            </div>
            <button type="button" className="bm-btn bm-btn-quiet" aria-label={`Close ${facility.name}`} onClick={closeFacility}>
              <X size={18} aria-hidden="true" />
            </button>
          </div>
          {facilityStock ? (
            <dl className="bm-facts !mt-3">
              <div><dt>In stock</dt><dd>{plural(facility.total_units, 'unit')}</dd></div>
              <div><dt>Can share</dt><dd>{plural(facility.transferable_units, 'unit')}</dd></div>
              <div>
                <dt>Still needs</dt>
                <dd className={facility.open_demand_units > 0 ? 'text-critical' : ''}>{plural(facility.open_demand_units, 'unit')}</dd>
              </div>
            </dl>
          ) : (
            <p className="mt-2 text-ink-2">Its stock is visible to its own team and the network admin.</p>
          )}
        </div>
      ) : (
        <ul className="bm-map-key" aria-label="Map key">
          <li><span className="bm-pin is-bank" />Blood bank</li>
          <li><span className="bm-pin" />Hospital</li>
          <li><span className="bm-pin has-need"><span>4</span></span>Units still needed</li>
          <li><span className="bm-pin is-closed" />Unavailable</li>
          <li><span className="bm-map-dash" />Proposed route</li>
        </ul>
      )}
    </section>
  )
}
