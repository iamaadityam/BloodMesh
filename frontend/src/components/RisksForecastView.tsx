import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import type { DashboardData, InstitutionSummary, RisksResponse } from '../types/api'
import { Badge } from './ui/Badge'

interface RisksForecastViewProps {
  dashboard: DashboardData | null
  risks: RisksResponse | null
  institutions: InstitutionSummary[]
  horizonHours: number
  onChangeHorizon: (hours: number) => void
}

export function RisksForecastView({
  dashboard,
  risks,
  institutions,
  horizonHours,
  onChangeHorizon,
}: RisksForecastViewProps) {
  const instName = (id: number) => institutions.find((i) => i.id === id)?.name ?? `#${id}`

  // Group stock by blood_group for stacked bar chart
  const stockByGroupMap = new Map<
    string,
    { blood_group: string; RBC: number; PLATELETS: number; PLASMA: number; CRYO: number }
  >()
  for (const item of dashboard?.units_by_group ?? []) {
    const entry = stockByGroupMap.get(item.blood_group) ?? {
      blood_group: item.blood_group,
      RBC: 0,
      PLATELETS: 0,
      PLASMA: 0,
      CRYO: 0,
    }
    entry[item.component] = (entry[item.component] ?? 0) + item.units
    stockByGroupMap.set(item.blood_group, entry)
  }
  const stockChartData = Array.from(stockByGroupMap.values())

  const shortageChartData = (risks?.projected_shortages ?? []).slice(0, 10).map((s) => ({
    label: `${instName(s.institution_id).split(' ')[0]} (${s.blood_group} ${s.component})`,
    gap_units: s.projected_gap_units,
  }))

  return (
    <div className="space-y-6">
      <div className="bg-white rounded-lg border border-slate-200 p-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-base font-bold text-[#0B1F3A]">
<<<<<<< Updated upstream
              Demand Forecast, Shortage Risks &amp; Expiry Exposure
            </h2>
            <Badge tone="red">SYNTHETIC</Badge>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            Projected gaps from weighted moving average demand vs. available stock
=======
              Demand and stock outlook
            </h2>
            <Badge tone="red">DEMO DATA</Badge>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            A planning estimate based on recent requests and available stock
>>>>>>> Stashed changes
          </p>
        </div>

        <div className="flex items-center gap-2 text-xs">
<<<<<<< Updated upstream
          <span className="font-medium text-slate-600">Forecast Horizon:</span>
=======
          <span className="font-medium text-slate-600">Look ahead:</span>
>>>>>>> Stashed changes
          {[24, 48, 72, 120].map((h) => (
            <button
              key={h}
              type="button"
              onClick={() => onChangeHorizon(h)}
<<<<<<< Updated upstream
=======
              aria-pressed={horizonHours === h}
>>>>>>> Stashed changes
              className={`rounded px-2.5 py-1 font-semibold border ${
                horizonHours === h
                  ? 'bg-[#0B1F3A] text-white border-[#0B1F3A]'
                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
              }`}
            >
              {h}h
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Inventory by Blood Group */}
        <div className="bg-white rounded-lg border border-slate-200 p-5">
          <h3 className="text-sm font-bold text-[#0B1F3A] mb-4">
<<<<<<< Updated upstream
            Available Stock by Blood Group &amp; Component (Synthetic)
=======
            Available stock by blood group and component
>>>>>>> Stashed changes
          </h3>
          <div className="h-[280px]">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={stockChartData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="blood_group" tick={{ fontSize: 11, fill: '#0B1F3A' }} />
                <YAxis tick={{ fontSize: 11, fill: '#0B1F3A' }} />
                <Tooltip />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Bar dataKey="RBC" stackId="a" fill="#0B1F3A" />
                <Bar dataKey="PLATELETS" stackId="a" fill="#D62839" />
                <Bar dataKey="PLASMA" stackId="a" fill="#475569" />
                <Bar dataKey="CRYO" stackId="a" fill="#94A3B8" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Projected Shortages */}
        <div className="bg-white rounded-lg border border-slate-200 p-5">
          <h3 className="text-sm font-bold text-[#0B1F3A] mb-4">
<<<<<<< Updated upstream
            Projected Shortage Gaps ({horizonHours}h Horizon)
=======
            Possible shortages in the next {horizonHours} hours
>>>>>>> Stashed changes
          </h3>
          {shortageChartData.length === 0 ? (
            <div className="h-[280px] flex items-center justify-center text-xs text-slate-500">
              No projected shortage gaps within {horizonHours} hours.
            </div>
          ) : (
            <div className="h-[280px]">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={shortageChartData} layout="vertical" margin={{ left: 20 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis type="number" tick={{ fontSize: 11, fill: '#0B1F3A' }} />
                  <YAxis
                    type="category"
                    dataKey="label"
                    width={140}
                    tick={{ fontSize: 10, fill: '#0B1F3A' }}
                  />
                  <Tooltip />
                  <Bar dataKey="gap_units" name="Shortage Gap (units)" fill="#D62839" radius={3} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>

      {/* Expiring Batches Table */}
      <div className="bg-white rounded-lg border border-slate-200 overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <h3 className="text-sm font-bold text-[#0B1F3A]">
<<<<<<< Updated upstream
            Batches Expiring Within 7 Days ({risks?.expiring.length ?? 0})
          </h3>
          <Badge tone="amber">FEFO Priority Candidates</Badge>
=======
            Batches expiring within 7 days ({risks?.expiring.length ?? 0})
          </h3>
          <Badge tone="amber">Use soonest-expiring stock first</Badge>
>>>>>>> Stashed changes
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#F3F5F8] text-slate-600 uppercase text-[11px]">
              <tr>
                <th className="px-4 py-2.5">Batch</th>
                <th className="px-4 py-2.5">Facility</th>
                <th className="px-4 py-2.5">Type</th>
                <th className="px-4 py-2.5">Units</th>
                <th className="px-4 py-2.5">Hours Remaining</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(risks?.expiring ?? []).length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-6 text-center text-slate-500">
                    No batches expiring within 168 hours.
                  </td>
                </tr>
              ) : (
                (risks?.expiring ?? []).map((e) => (
                  <tr key={e.batch_id}>
                    <td className="px-4 py-2.5 font-mono text-slate-600">#{e.batch_id}</td>
                    <td className="px-4 py-2.5 font-medium text-[#0B1F3A]">
                      {instName(e.institution_id)}
                    </td>
                    <td className="px-4 py-2.5">
                      <Badge tone="navy">
                        {e.blood_group} {e.component}
                      </Badge>
                    </td>
                    <td className="px-4 py-2.5 font-bold">{e.units}</td>
                    <td className="px-4 py-2.5">
                      <Badge tone={e.hours_to_expiry <= 24 ? 'red' : 'amber'}>
                        {e.hours_to_expiry.toFixed(1)}h
                      </Badge>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
