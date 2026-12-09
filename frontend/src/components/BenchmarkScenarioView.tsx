import { useState } from 'react'
import { Download, Play, Zap } from 'lucide-react'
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
<<<<<<< Updated upstream
<<<<<<< Updated upstream
import { api } from '../api/client'
=======
>>>>>>> Stashed changes
=======
>>>>>>> Stashed changes
import type {
  BenchmarkResponse,
  BenchmarkScenario,
  CompatMode,
  DisruptionResponse,
  InstitutionSummary,
  Role,
} from '../types/api'
import { Badge } from './ui/Badge'

interface BenchmarkScenarioViewProps {
  role: Role
  institutions: InstitutionSummary[]
  benchmark: BenchmarkResponse | null
  disruption: DisruptionResponse | null
  runningBenchmark: boolean
  runningDisruption: boolean
  onRunBenchmark: (params: {
    scenario: BenchmarkScenario
    seeds: number
    compat_mode: CompatMode
    horizon_hours: number
  }) => Promise<void>
  onRunDisruption: (params: {
    type: 'BANK_DOWN' | 'TRAFFIC' | 'ROUTE_BLOCKED'
    institution_id?: number
    from_id?: number
    to_id?: number
    traffic_multiplier?: number
  }) => Promise<void>
<<<<<<< Updated upstream
<<<<<<< Updated upstream
=======
  onDownloadCsv: (benchmarkId: string) => Promise<void>
>>>>>>> Stashed changes
=======
  onDownloadCsv: (benchmarkId: string) => Promise<void>
>>>>>>> Stashed changes
}

const SCENARIOS: BenchmarkScenario[] = [
  'NORMAL',
  'MULTI_EMERGENCY',
  'MASS_EXPIRY',
  'BANK_SHUTDOWN',
  'TRAFFIC_CONGESTION',
  'ALL',
]

<<<<<<< Updated upstream
=======
const SCENARIO_LABELS: Record<BenchmarkScenario, string> = {
  NORMAL: 'Typical day',
  MULTI_EMERGENCY: 'Several urgent requests',
  MASS_EXPIRY: 'Many units nearing expiry',
  BANK_SHUTDOWN: 'Facility unavailable',
  TRAFFIC_CONGESTION: 'Heavy traffic',
  ALL: 'All scenarios',
}

const STRATEGY_LABELS: Record<string, string> = {
  BLOODMESH: 'Network-wide plan',
  NEAREST_FIRST: 'Closest facility first',
  FEFO_ONLY: 'Soonest expiry first',
  INDEPENDENT: 'Facilities plan separately',
}

>>>>>>> Stashed changes
export function BenchmarkScenarioView({
  role,
  institutions,
  benchmark,
  disruption,
  runningBenchmark,
  runningDisruption,
  onRunBenchmark,
  onRunDisruption,
<<<<<<< Updated upstream
<<<<<<< Updated upstream
=======
  onDownloadCsv,
>>>>>>> Stashed changes
=======
  onDownloadCsv,
>>>>>>> Stashed changes
}: BenchmarkScenarioViewProps) {
  const [scenario, setScenario] = useState<BenchmarkScenario>('NORMAL')
  const [seeds, setSeeds] = useState<number>(5)
  const [compatMode, setCompatMode] = useState<CompatMode>('STRICT')
  const [horizonHours, setHorizonHours] = useState<number>(72)

  // Disruption state
  const [disruptionType, setDisruptionType] = useState<'BANK_DOWN' | 'TRAFFIC' | 'ROUTE_BLOCKED'>(
    'TRAFFIC',
  )
  const [downBankId, setDownBankId] = useState<number>(institutions[0]?.id ?? 1)
  const [trafficMult, setTrafficMult] = useState<number>(1.8)
  const [fromId, setFromId] = useState<number>(institutions[0]?.id ?? 1)
  const [toId, setToId] = useState<number>(institutions[1]?.id ?? 2)

  const activeScenario = benchmark?.scenarios[0]
  const chartData =
    activeScenario?.strategies.map((s) => ({
<<<<<<< Updated upstream
      strategy: s.strategy,
=======
      strategy: STRATEGY_LABELS[s.strategy] ?? s.strategy,
>>>>>>> Stashed changes
      fulfilled_pct: Number((s.metrics.fulfilled_pct?.mean ?? 0).toFixed(1)),
      critical_pct: Number((s.metrics.critical_fulfilled_pct?.mean ?? 0).toFixed(1)),
      expired_units: Number((s.metrics.expired_units?.mean ?? 0).toFixed(1)),
      avg_delivery_min: Number((s.metrics.avg_delivery_min?.mean ?? 0).toFixed(1)),
    })) ?? []

  return (
    <div className="space-y-6">
      {/* Live Disruption Simulator */}
      <section className="bg-white rounded-lg border border-slate-200 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-base font-bold text-[#0B1F3A]">
<<<<<<< Updated upstream
                Live Disruption &amp; Re-Optimization
              </h2>
              <Badge tone="red">SYNTHETIC</Badge>
            </div>
            <p className="text-xs text-slate-500">
              Inject a shock into the current state and inspect the exact plan diff
=======
                Try a what-if change
              </h2>
              <Badge tone="red">DEMO DATA</Badge>
            </div>
            <p className="text-xs text-slate-500">
              Change traffic or facility availability, then see how the suggested plan responds.
>>>>>>> Stashed changes
            </p>
          </div>

          {role === 'NETWORK_ADMIN' ? (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <select
                aria-label="Disruption Type"
                value={disruptionType}
                onChange={(e) =>
                  setDisruptionType(e.target.value as 'BANK_DOWN' | 'TRAFFIC' | 'ROUTE_BLOCKED')
                }
                className="rounded border border-slate-300 px-2.5 py-1.5"
              >
                <option value="TRAFFIC">Traffic Congestion</option>
                <option value="BANK_DOWN">Facility Shutdown</option>
                <option value="ROUTE_BLOCKED">Route Blocked</option>
              </select>

              {disruptionType === 'TRAFFIC' && (
                <select
                  aria-label="Traffic Multiplier"
                  value={trafficMult}
                  onChange={(e) => setTrafficMult(Number(e.target.value))}
                  className="rounded border border-slate-300 px-2.5 py-1.5"
                >
                  <option value={1.5}>1.5x ETA</option>
                  <option value={1.8}>1.8x ETA</option>
                  <option value={2.5}>2.5x ETA</option>
                </select>
              )}

              {disruptionType === 'BANK_DOWN' && (
                <select
                  aria-label="Facility Down"
                  value={downBankId}
                  onChange={(e) => setDownBankId(Number(e.target.value))}
                  className="rounded border border-slate-300 px-2.5 py-1.5"
                >
                  {institutions.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.name}
                    </option>
                  ))}
                </select>
              )}

              {disruptionType === 'ROUTE_BLOCKED' && (
                <>
                  <select
                    aria-label="From Facility"
                    value={fromId}
                    onChange={(e) => setFromId(Number(e.target.value))}
                    className="rounded border border-slate-300 px-2.5 py-1.5"
                  >
                    {institutions.map((i) => (
                      <option key={i.id} value={i.id}>
                        From: {i.name}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="To Facility"
                    value={toId}
                    onChange={(e) => setToId(Number(e.target.value))}
                    className="rounded border border-slate-300 px-2.5 py-1.5"
                  >
                    {institutions.map((i) => (
                      <option key={i.id} value={i.id}>
                        To: {i.name}
                      </option>
                    ))}
                  </select>
                </>
              )}

              <button
                type="button"
                disabled={runningDisruption}
                onClick={() =>
                  onRunDisruption({
                    type: disruptionType,
                    institution_id: disruptionType === 'BANK_DOWN' ? downBankId : undefined,
                    traffic_multiplier: disruptionType === 'TRAFFIC' ? trafficMult : undefined,
                    from_id: disruptionType === 'ROUTE_BLOCKED' ? fromId : undefined,
                    to_id: disruptionType === 'ROUTE_BLOCKED' ? toId : undefined,
                  })
                }
                className="inline-flex items-center gap-1.5 rounded bg-[#D62839] px-3 py-1.5 font-semibold text-white hover:bg-[#b8202f] disabled:opacity-50"
              >
                <Zap className="h-3.5 w-3.5" />
<<<<<<< Updated upstream
                <span>{runningDisruption ? 'Simulating...' : 'Inject Disruption'}</span>
=======
                <span>{runningDisruption ? 'Simulating…' : 'Simulate change'}</span>
>>>>>>> Stashed changes
              </button>
            </div>
          ) : (
            <span className="text-xs text-slate-500">
              Switch to NETWORK_ADMIN to run disruptions.
            </span>
          )}
        </div>

        {disruption && (
          <div className="rounded-md bg-[#F3F5F8] border border-slate-200 p-4 text-xs space-y-2">
            <div className="font-semibold text-[#0B1F3A]">{disruption.diff.summary}</div>
            <div className="text-slate-600">
<<<<<<< Updated upstream
              New Run: {disruption.after_run.totals.fulfilled}/
=======
              Updated plan: {disruption.after_run.totals.fulfilled}/
>>>>>>> Stashed changes
              {disruption.after_run.totals.requested} units fulfilled (
              {disruption.after_run.runtime_ms.toFixed(1)} ms)
            </div>
          </div>
        )}
      </section>

      {/* Benchmark Runner & KPI Comparison */}
      <section className="bg-white rounded-lg border border-slate-200 p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-base font-bold text-[#0B1F3A]">
<<<<<<< Updated upstream
                Strategy Benchmark: BloodMesh vs. Baselines
              </h2>
              <Badge tone="red">SYNTHETIC</Badge>
            </div>
            <p className="text-xs text-slate-500">
              Identical seeded inputs across BLOODMESH, NEAREST_FIRST, FEFO_ONLY, and INDEPENDENT
=======
                Compare planning approaches
              </h2>
              <Badge tone="red">DEMO DATA</Badge>
            </div>
            <p className="text-xs text-slate-500">
              Compare different ways to share stock using the same simulated conditions.
>>>>>>> Stashed changes
            </p>
          </div>

          {role === 'NETWORK_ADMIN' && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <select
                aria-label="Benchmark Scenario"
                value={scenario}
                onChange={(e) => setScenario(e.target.value as BenchmarkScenario)}
                className="rounded border border-slate-300 px-2.5 py-1.5"
              >
                {SCENARIOS.map((s) => (
                  <option key={s} value={s}>
<<<<<<< Updated upstream
                    {s}
=======
                    {SCENARIO_LABELS[s]}
>>>>>>> Stashed changes
                  </option>
                ))}
              </select>

              <select
                aria-label="Benchmark Seeds"
                value={seeds}
                onChange={(e) => setSeeds(Number(e.target.value))}
                className="rounded border border-slate-300 px-2.5 py-1.5"
              >
                <option value={5}>5 seeds</option>
                <option value={10}>10 seeds</option>
                <option value={20}>20 seeds</option>
              </select>

              <select
                aria-label="Benchmark Compatibility"
                value={compatMode}
                onChange={(e) => setCompatMode(e.target.value as CompatMode)}
                className="rounded border border-slate-300 px-2.5 py-1.5"
              >
<<<<<<< Updated upstream
                <option value="STRICT">STRICT</option>
                <option value="COMPATIBLE">COMPATIBLE</option>
=======
                <option value="STRICT">Exact blood group only</option>
                <option value="COMPATIBLE">Compatible blood groups</option>
>>>>>>> Stashed changes
              </select>

              <select
                aria-label="Benchmark Horizon"
                value={horizonHours}
                onChange={(e) => setHorizonHours(Number(e.target.value))}
                className="rounded border border-slate-300 px-2.5 py-1.5"
              >
<<<<<<< Updated upstream
                <option value={72}>72h</option>
                <option value={168}>168h</option>
=======
                  <option value={72}>3 days</option>
                  <option value={168}>7 days</option>
>>>>>>> Stashed changes
              </select>

              <button
                type="button"
                disabled={runningBenchmark}
                onClick={() =>
                  onRunBenchmark({
                    scenario,
                    seeds,
                    compat_mode: compatMode,
                    horizon_hours: horizonHours,
                  })
                }
                className="inline-flex items-center gap-1.5 rounded bg-[#0B1F3A] px-3.5 py-1.5 font-semibold text-white hover:bg-[#142F54] disabled:opacity-50"
              >
                <Play className="h-3.5 w-3.5" />
<<<<<<< Updated upstream
                <span>{runningBenchmark ? 'Running...' : 'Run Benchmark'}</span>
              </button>

              {benchmark && (
<<<<<<< Updated upstream
                <a
                  href={api.benchmarkCsvUrl(benchmark.id)}
                  target="_blank"
                  rel="noreferrer"
=======
                <button
                  type="button"
                  onClick={() => void onDownloadCsv(benchmark.id)}
>>>>>>> Stashed changes
                  className="inline-flex items-center gap-1 rounded border border-slate-300 px-2.5 py-1.5 font-medium text-[#0B1F3A] hover:bg-slate-50"
                >
                  <Download className="h-3.5 w-3.5" />
                  CSV
<<<<<<< Updated upstream
                </a>
=======
                </button>
>>>>>>> Stashed changes
=======
                <span>{runningBenchmark ? 'Comparing…' : 'Compare approaches'}</span>
              </button>

              {benchmark && (
                <button
                  type="button"
                  onClick={() => void onDownloadCsv(benchmark.id)}
                  className="inline-flex items-center gap-1 rounded border border-slate-300 px-2.5 py-1.5 font-medium text-[#0B1F3A] hover:bg-slate-50"
                >
                  <Download className="h-3.5 w-3.5" />
                  Download CSV
                </button>
>>>>>>> Stashed changes
              )}
            </div>
          )}
        </div>

        {!benchmark ? (
          <div className="rounded-md bg-[#F3F5F8] p-8 text-center text-xs text-slate-500">
<<<<<<< Updated upstream
            Click <strong>Run Benchmark</strong> to compare BloodMesh against baselines on
            synthetic scenarios.
=======
            Choose a scenario above and compare approaches to see how they perform on the same demo data.
>>>>>>> Stashed changes
          </div>
        ) : (
          <div className="space-y-6">
            {/* Charts */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="rounded-lg border border-slate-200 p-4">
                <h3 className="text-xs font-bold text-[#0B1F3A] uppercase mb-3">
<<<<<<< Updated upstream
                  Demand Fulfilment % ({activeScenario?.scenario})
=======
                  Requests filled (%) · {activeScenario ? SCENARIO_LABELS[activeScenario.scenario] : ''}
>>>>>>> Stashed changes
                </h3>
                <div className="h-[260px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={chartData}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                      <XAxis dataKey="strategy" tick={{ fontSize: 10, fill: '#0B1F3A' }} />
                      <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: '#0B1F3A' }} />
                      <Tooltip />
                      <Legend wrapperStyle={{ fontSize: 11 }} />
                      <Bar dataKey="fulfilled_pct" name="All Fulfilled %" fill="#0B1F3A" />
                      <Bar dataKey="critical_pct" name="Critical Fulfilled %" fill="#D62839" />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="rounded-lg border border-slate-200 p-4">
                <h3 className="text-xs font-bold text-[#0B1F3A] uppercase mb-3">
<<<<<<< Updated upstream
                  Expired Units &amp; Avg Delivery Time ({activeScenario?.scenario})
=======
                  Expired units and delivery time · {activeScenario ? SCENARIO_LABELS[activeScenario.scenario] : ''}
>>>>>>> Stashed changes
                </h3>
                <div className="h-[260px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={chartData}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                      <XAxis dataKey="strategy" tick={{ fontSize: 10, fill: '#0B1F3A' }} />
                      <YAxis tick={{ fontSize: 11, fill: '#0B1F3A' }} />
                      <Tooltip />
                      <Legend wrapperStyle={{ fontSize: 11 }} />
                      <Bar dataKey="expired_units" name="Expired Units" fill="#D62839" />
                      <Bar dataKey="avg_delivery_min" name="Avg Delivery (min)" fill="#0B1F3A" />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </div>

            {/* Honest Notes */}
            {benchmark.notes.length > 0 && (
              <div className="rounded-md bg-[#F3F5F8] border border-slate-200 p-4 text-xs space-y-1">
<<<<<<< Updated upstream
                <div className="font-bold text-[#0B1F3A]">Measured Benchmark Notes</div>
=======
                <div className="font-bold text-[#0B1F3A]">How to read these results</div>
>>>>>>> Stashed changes
                {benchmark.notes.map((n, idx) => (
                  <div key={idx} className="text-slate-700">
                    • {n}
                  </div>
                ))}
              </div>
            )}

            {/* Metrics Table */}
            {benchmark.scenarios.map((sc) => (
              <div key={sc.scenario} className="overflow-x-auto border border-slate-200 rounded-lg">
                <div className="bg-[#F3F5F8] px-4 py-2 text-xs font-bold text-[#0B1F3A] border-b border-slate-200">
<<<<<<< Updated upstream
                  Scenario: {sc.scenario} ({benchmark.seeds} seeds)
=======
                  {SCENARIO_LABELS[sc.scenario]} ({benchmark.seeds} simulated runs)
>>>>>>> Stashed changes
                </div>
                <table className="w-full text-left text-xs">
                  <thead className="bg-white text-slate-500 uppercase text-[11px] border-b border-slate-200">
                    <tr>
<<<<<<< Updated upstream
                      <th className="px-3 py-2">Strategy</th>
                      <th className="px-3 py-2">Fulfilled %</th>
                      <th className="px-3 py-2">Critical %</th>
                      <th className="px-3 py-2">Expired</th>
                      <th className="px-3 py-2">Avg ETA</th>
                      <th className="px-3 py-2">Cost (INR)</th>
                      <th className="px-3 py-2">Runtime</th>
=======
                      <th className="px-3 py-2">Approach</th>
                      <th className="px-3 py-2">Requests filled</th>
                      <th className="px-3 py-2">Urgent requests filled</th>
                      <th className="px-3 py-2">Expired units</th>
                      <th className="px-3 py-2">Average travel</th>
                      <th className="px-3 py-2">Estimated cost</th>
                      <th className="px-3 py-2">Calculation time</th>
>>>>>>> Stashed changes
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {sc.strategies.map((st) => (
                      <tr key={st.strategy}>
<<<<<<< Updated upstream
                        <td className="px-3 py-2 font-semibold text-[#0B1F3A]">{st.strategy}</td>
=======
                        <td className="px-3 py-2 font-semibold text-[#0B1F3A]">{STRATEGY_LABELS[st.strategy] ?? st.strategy}</td>
>>>>>>> Stashed changes
                        <td className="px-3 py-2">
                          {(st.metrics.fulfilled_pct?.mean ?? 0).toFixed(1)}%
                        </td>
                        <td className="px-3 py-2">
                          {(st.metrics.critical_fulfilled_pct?.mean ?? 0).toFixed(1)}%
                        </td>
                        <td className="px-3 py-2">
                          {(st.metrics.expired_units?.mean ?? 0).toFixed(1)}
                        </td>
                        <td className="px-3 py-2">
                          {(st.metrics.avg_delivery_min?.mean ?? 0).toFixed(1)}m
                        </td>
                        <td className="px-3 py-2">
                          ₹{(st.metrics.logistics_cost_inr?.mean ?? 0).toFixed(0)}
                        </td>
                        <td className="px-3 py-2">
                          {(st.metrics.runtime_ms_avg?.mean ?? 0).toFixed(1)}ms
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}
