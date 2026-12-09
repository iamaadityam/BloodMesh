import { useEffect, useRef, useState } from 'react'
import L from 'leaflet'
import type { InstitutionSummary, TransferItem } from '../types/api'
import { Badge, statusTone } from './ui/Badge'

interface NetworkMapProps {
  institutions: InstitutionSummary[]
  transfers: TransferItem[]
  selectedTransferId: number | null
  onSelectTransfer?: (transferId: number | null) => void
}

const STATUS_COLOR: Record<string, string> = {
  SURPLUS: '#059669',
  BALANCED: '#0B1F3A',
  AT_RISK: '#D97706',
  SHORTAGE: '#D62839',
  UNAVAILABLE: '#64748B',
}

<<<<<<< Updated upstream
=======
const STATUS_LABEL: Record<string, string> = {
  SURPLUS: 'Stock available',
  BALANCED: 'Balanced',
  AT_RISK: 'Needs attention',
  SHORTAGE: 'Shortage',
  UNAVAILABLE: 'Unavailable',
}

>>>>>>> Stashed changes
export function NetworkMap({
  institutions,
  transfers,
  selectedTransferId,
  onSelectTransfer,
}: NetworkMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const mapRef = useRef<L.Map | null>(null)
  const layerGroupRef = useRef<L.LayerGroup | null>(null)
  const [selectedInst, setSelectedInst] = useState<InstitutionSummary | null>(null)

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return

    const map = L.map(containerRef.current, {
      center: [28.6139, 77.209],
      zoom: 11,
      zoomControl: true,
    })

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 18,
    }).addTo(map)

    const group = L.layerGroup().addTo(map)
    mapRef.current = map
    layerGroupRef.current = group

    return () => {
      map.remove()
      mapRef.current = null
      layerGroupRef.current = null
    }
  }, [])

  useEffect(() => {
    const map = mapRef.current
    const group = layerGroupRef.current
    if (!map || !group) return

    group.clearLayers()
    const instById = new Map(institutions.map((i) => [i.id, i]))

    // Draw transfer edges
    transfers.forEach((t) => {
      const src = instById.get(t.source_id)
      const dst = instById.get(t.destination_id)
      if (!src || !dst) return
      const isSelected = t.id === selectedTransferId
      const isRecommended = t.status === 'RECOMMENDED'
      const line = L.polyline(
        [
          [src.lat, src.lng],
          [dst.lat, dst.lng],
        ],
        {
          color: isSelected ? '#D62839' : isRecommended ? '#1E40AF' : '#0B1F3A',
          weight: isSelected ? 4 : 2.5,
          opacity: isSelected ? 0.95 : 0.72,
          dashArray: isRecommended ? '6, 6' : undefined,
        },
      )
      line.bindTooltip(
        `${src.name} → ${dst.name}<br/><strong>${t.quantity}u ${t.blood_group} ${t.component}</strong> · ${t.eta_minutes} min (${t.status})`,
        { sticky: true },
      )
      line.on('click', () => {
        onSelectTransfer?.(t.id)
      })
      line.addTo(group)
    })

    // Draw institution nodes
    institutions.forEach((inst) => {
      const color = STATUS_COLOR[inst.status_summary] ?? '#0B1F3A'
      const marker = L.circleMarker([inst.lat, inst.lng], {
        radius: inst.type === 'BLOOD_BANK' ? 9 : 7,
        color: '#FFFFFF',
        weight: 2,
        fillColor: color,
        fillOpacity: 0.92,
      })
      marker.bindTooltip(
        `<div style="font-size:12px">
          <strong>${inst.name}</strong><br/>
<<<<<<< Updated upstream
          ${inst.type} · ${inst.status_summary}<br/>
=======
          ${inst.type === 'BLOOD_BANK' ? 'Blood bank' : 'Hospital'} · ${STATUS_LABEL[inst.status_summary] ?? inst.status_summary}<br/>
>>>>>>> Stashed changes
          Stock: ${inst.total_units}u · Demand: ${inst.open_demand_units}u
        </div>`,
      )
      marker.on('click', () => {
        setSelectedInst(inst)
      })
      marker.addTo(group)
    })

    if (institutions.length > 0) {
      const bounds = L.latLngBounds(institutions.map((i) => [i.lat, i.lng] as [number, number]))
      map.fitBounds(bounds.pad(0.15), { maxZoom: 12 })
    }
  }, [institutions, transfers, selectedTransferId, onSelectTransfer])

  return (
    <div className="bg-white rounded-lg border border-slate-200 shadow-xs overflow-hidden flex flex-col">
      <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-[#0B1F3A]">
<<<<<<< Updated upstream
            Network Topology &amp; Redistribution Edges
          </h2>
          <p className="text-xs text-slate-500">
            Synthetic Delhi NCR network · Coordinates approximate (verify before use)
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-[11px] font-medium text-slate-600">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-emerald-600" /> Surplus
=======
            Facility network map
          </h2>
          <p className="text-xs text-slate-500">
            Demo facilities near Delhi · Map locations are approximate
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-[11px] font-medium text-slate-600">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-emerald-600" /> Stock available
>>>>>>> Stashed changes
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-[#0B1F3A]" /> Balanced
          </span>
          <span className="inline-flex items-center gap-1.5">
<<<<<<< Updated upstream
            <span className="h-2.5 w-2.5 rounded-full bg-amber-600" /> At Risk
=======
              <span className="h-2.5 w-2.5 rounded-full bg-amber-600" /> Needs attention
>>>>>>> Stashed changes
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-[#D62839]" /> Shortage
          </span>
        </div>
      </div>

      <div ref={containerRef} className="h-[360px] w-full z-0" />

<<<<<<< Updated upstream
=======
      <details className="bm-facility-directory">
        <summary>Browse facilities ({institutions.length})</summary>
        <div className="bm-facility-list">
          {institutions.map((inst) => (
            <button
              key={inst.id}
              type="button"
              aria-pressed={selectedInst?.id === inst.id}
              onClick={() => setSelectedInst(inst)}
              className="bm-facility-link"
            >
              <span className="bm-facility-link-name">{inst.name}</span>
              <span className="bm-facility-link-meta">{inst.type === 'BLOOD_BANK' ? 'Blood bank' : 'Hospital'} · {inst.total_units} units</span>
            </button>
          ))}
        </div>
      </details>

>>>>>>> Stashed changes
      {selectedInst && (
        <div className="px-5 py-3 bg-[#F3F5F8] border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2.5">
            <span className="font-semibold text-[#0B1F3A]">{selectedInst.name}</span>
<<<<<<< Updated upstream
            <Badge tone="outline">{selectedInst.type}</Badge>
            <Badge tone={statusTone(selectedInst.status_summary)}>
              {selectedInst.status_summary}
=======
            <Badge tone="outline">{selectedInst.type === 'BLOOD_BANK' ? 'Blood bank' : 'Hospital'}</Badge>
            <Badge tone={statusTone(selectedInst.status_summary)}>
              {STATUS_LABEL[selectedInst.status_summary] ?? selectedInst.status_summary}
>>>>>>> Stashed changes
            </Badge>
          </div>
          <div className="flex items-center gap-4 text-slate-600">
            <span>
<<<<<<< Updated upstream
              Total Stock: <strong className="text-[#0B1F3A]">{selectedInst.total_units}u</strong>
            </span>
            <span>
              Transferable:{' '}
              <strong className="text-[#0B1F3A]">{selectedInst.transferable_units}u</strong>
            </span>
            <span>
              Open Demand:{' '}
              <strong className="text-[#D62839]">{selectedInst.open_demand_units}u</strong>
=======
              Total stock: <strong className="text-[#0B1F3A]">{selectedInst.total_units} units</strong>
            </span>
            <span>
              Available to share:{' '}
              <strong className="text-[#0B1F3A]">{selectedInst.transferable_units} units</strong>
            </span>
            <span>
              Still needed:{' '}
              <strong className="text-[#D62839]">{selectedInst.open_demand_units} units</strong>
>>>>>>> Stashed changes
            </span>
            <button
              type="button"
              onClick={() => setSelectedInst(null)}
              className="text-slate-500 hover:text-[#0B1F3A] font-medium"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
