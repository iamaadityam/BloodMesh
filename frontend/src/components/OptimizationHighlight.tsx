import { useState } from 'react'
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  Cpu,
  Info,
  Play,
  XCircle,
} from 'lucide-react'
import type {
  CompatMode,
  InstitutionSummary,
  OptimizationHistoryItem,
  OptimizationRunPayload,
  Role,
  Settlement,
  Strategy,
  TransferItem,
} from '../types/api'
import { Badge, statusTone } from './ui/Badge'

interface OptimizationHighlightProps {
  role: Role
  institutions: InstitutionSummary[]
  latestRun: OptimizationRunPayload | null
  history: OptimizationHistoryItem[]
  running: boolean
  onRunOptimization: (params: {
    strategy: Strategy
    compat_mode: CompatMode
    time_budget_s: number
  }) => void
  onSelectRunId: (runId: string) => void
  onApproveTransfer: (transferId: number, settlement: Settlement) => Promise<void>
  onRejectTransfer: (transferId: number) => Promise<void>
  selectedTransferId: number | null
  onSelectTransferId: (id: number | null) => void
}

export function OptimizationHighlight({
  role,
  institutions,
  latestRun,
  history,
  running,
  onRunOptimization,
  onSelectRunId,
  onApproveTransfer,
  onRejectTransfer,
  selectedTransferId,
  onSelectTransferId,
}: OptimizationHighlightProps) {
  const [strategy, setStrategy] = useState<Strategy>('BLOODMESH')
  const [compatMode, setCompatMode] = useState<CompatMode>('STRICT')
  const [timeBudget, setTimeBudget] = useState(2)
  const [busyId, setBusyId] = useState<number | null>(null)
  const [expandedAltId, setExpandedAltId] = useState<number | null>(null)

  const instName = (id: number) => institutions.find((i) => i.id === id)?.name ?? `Facility #${id}`
<<<<<<< Updated upstream
=======
  const strategyName = (value: Strategy) => ({
    BLOODMESH: 'Network-wide plan',
    NEAREST_FIRST: 'Closest facility first',
    FEFO_ONLY: 'Soonest expiry first',
    INDEPENDENT: 'Keep facilities separate',
  })[value]
  const compatibilityName = (value: CompatMode) =>
    value === 'STRICT' ? 'Exact blood group only' : 'Compatible blood groups'
>>>>>>> Stashed changes

  const handleAction = async (fn: () => Promise<void>, id: number) => {
    setBusyId(id)
    try {
      await fn()
    } finally {
      setBusyId(null)
    }
  }

  return (
    <section className="bg-white rounded-lg border-2 border-[#0B1F3A]/15 shadow-sm overflow-hidden">
      {/* Header & Controls */}
      <div className="bg-[#0B1F3A] text-white px-6 py-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="h-9 w-9 rounded-md bg-white/10 flex items-center justify-center">
            <Cpu className="h-5 w-5 text-white" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-base font-bold tracking-tight">
<<<<<<< Updated upstream
                Global Optimization Engine Result
              </h2>
              <Badge tone="red">SYNTHETIC</Badge>
            </div>
            <p className="text-xs text-slate-300">
              Deterministic OR-Tools allocation · FEFO + travel-time + compatibility + reserve
              floors
=======
                Recommended transfer plan
              </h2>
              <Badge tone="red">DEMO DATA</Badge>
            </div>
            <p className="text-xs text-slate-300">
              Checks available stock, expiry, travel time, blood group compatibility, and facility reserves.
>>>>>>> Stashed changes
            </p>
          </div>
        </div>

        {role === 'NETWORK_ADMIN' && (
          <div className="flex flex-wrap items-center gap-2.5">
            <select
              aria-label="Optimization Strategy"
              value={strategy}
              onChange={(e) => setStrategy(e.target.value as Strategy)}
              className="rounded bg-[#142F54] border border-white/20 px-2.5 py-1.5 text-xs text-white"
            >
<<<<<<< Updated upstream
              <option value="BLOODMESH">BLOODMESH (Global)</option>
              <option value="NEAREST_FIRST">NEAREST_FIRST (Baseline)</option>
              <option value="FEFO_ONLY">FEFO_ONLY (Baseline)</option>
              <option value="INDEPENDENT">INDEPENDENT (No Sharing)</option>
=======
              <option value="BLOODMESH">Network-wide plan</option>
              <option value="NEAREST_FIRST">Closest facility first</option>
              <option value="FEFO_ONLY">Soonest expiry first</option>
              <option value="INDEPENDENT">Keep facilities separate</option>
>>>>>>> Stashed changes
            </select>

            <select
              aria-label="Compatibility Mode"
              value={compatMode}
              onChange={(e) => setCompatMode(e.target.value as CompatMode)}
              className="rounded bg-[#142F54] border border-white/20 px-2.5 py-1.5 text-xs text-white"
            >
<<<<<<< Updated upstream
              <option value="STRICT">STRICT (Exact Match)</option>
              <option value="COMPATIBLE">COMPATIBLE (ABO/Rh)</option>
=======
              <option value="STRICT">Exact blood group only</option>
              <option value="COMPATIBLE">Compatible blood groups</option>
>>>>>>> Stashed changes
            </select>

            <select
              aria-label="Time Budget"
              value={timeBudget}
              onChange={(e) => setTimeBudget(Number(e.target.value))}
              className="rounded bg-[#142F54] border border-white/20 px-2.5 py-1.5 text-xs text-white"
            >
              <option value={2}>2s budget</option>
              <option value={5}>5s budget</option>
              <option value={10}>10s budget</option>
            </select>

            <button
              type="button"
              disabled={running}
              onClick={() =>
                onRunOptimization({ strategy, compat_mode: compatMode, time_budget_s: timeBudget })
              }
              className="inline-flex items-center gap-1.5 rounded-md bg-[#D62839] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#b8202f] disabled:opacity-60 shadow-xs"
            >
              <Play className="h-3.5 w-3.5" />
<<<<<<< Updated upstream
              <span>{running ? 'Solving...' : 'Run Optimization'}</span>
=======
                <span>{running ? 'Finding a plan…' : 'Find transfer plan'}</span>
>>>>>>> Stashed changes
            </button>
          </div>
        )}
      </div>

      {/* Body */}
      {!latestRun ? (
        <div className="p-8 text-center text-sm text-slate-500">
<<<<<<< Updated upstream
          No optimization run recorded yet.{' '}
          {role === 'NETWORK_ADMIN'
            ? 'Click "Run Optimization" above to compute a global transfer plan.'
            : 'Switch to NETWORK_ADMIN to run global optimization.'}
=======
          No transfer plan yet.{' '}
          {role === 'NETWORK_ADMIN'
            ? 'Choose your settings above, then find a plan for the network.'
            : 'A network admin can create a transfer plan for review.'}
>>>>>>> Stashed changes
        </div>
      ) : (
        <div className="p-6 space-y-5">
          {/* Summary Metrics Row */}
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
            <div className="rounded-md bg-[#F3F5F8] p-3 border border-slate-200">
<<<<<<< Updated upstream
              <div className="text-[11px] font-medium text-slate-500 uppercase">Solver Status</div>
=======
              <div className="text-[11px] font-medium text-slate-500 uppercase">Plan status</div>
>>>>>>> Stashed changes
              <div className="mt-1 flex items-center gap-2">
                <Badge tone={statusTone(latestRun.solver_status)}>{latestRun.solver_status}</Badge>
                <span className="text-xs text-slate-600">{latestRun.runtime_ms.toFixed(1)} ms</span>
              </div>
            </div>

            <div className="rounded-md bg-[#F3F5F8] p-3 border border-slate-200">
<<<<<<< Updated upstream
              <div className="text-[11px] font-medium text-slate-500 uppercase">Strategy / Mode</div>
              <div className="mt-1 text-sm font-semibold text-[#0B1F3A]">
                {latestRun.strategy} · {latestRun.compat_mode}
=======
              <div className="text-[11px] font-medium text-slate-500 uppercase">Plan settings</div>
              <div className="mt-1 text-sm font-semibold text-[#0B1F3A]">
                {strategyName(latestRun.strategy)} · {compatibilityName(latestRun.compat_mode)}
>>>>>>> Stashed changes
              </div>
            </div>

            <div className="rounded-md bg-[#F3F5F8] p-3 border border-slate-200">
              <div className="text-[11px] font-medium text-slate-500 uppercase">
<<<<<<< Updated upstream
                Fulfilled / Requested
=======
                Units matched
>>>>>>> Stashed changes
              </div>
              <div className="mt-1 text-sm font-bold text-[#0B1F3A]">
                {latestRun.totals.fulfilled} / {latestRun.totals.requested} units
              </div>
            </div>

            <div className="rounded-md bg-[#F3F5F8] p-3 border border-slate-200">
<<<<<<< Updated upstream
              <div className="text-[11px] font-medium text-slate-500 uppercase">Unmet Demand</div>
=======
              <div className="text-[11px] font-medium text-slate-500 uppercase">Still needed</div>
>>>>>>> Stashed changes
              <div
                className={`mt-1 text-sm font-bold ${
                  latestRun.totals.unmet > 0 ? 'text-[#D62839]' : 'text-emerald-700'
                }`}
              >
                {latestRun.totals.unmet} units
              </div>
            </div>

            <div className="rounded-md bg-[#F3F5F8] p-3 border border-slate-200">
<<<<<<< Updated upstream
              <div className="text-[11px] font-medium text-slate-500 uppercase">Run History</div>
=======
              <div className="text-[11px] font-medium text-slate-500 uppercase">Previous plans</div>
>>>>>>> Stashed changes
              <select
                aria-label="Select Optimization Run"
                value={latestRun.id}
                onChange={(e) => onSelectRunId(e.target.value)}
                className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs text-[#0B1F3A]"
              >
                {history.length > 0 ? (
                  history.map((h) => (
                    <option key={h.id} value={h.id}>
<<<<<<< Updated upstream
                      {h.strategy} ({h.totals.fulfilled}/{h.totals.requested}u)
=======
                      {strategyName(h.strategy)} · {h.totals.fulfilled}/{h.totals.requested} units
>>>>>>> Stashed changes
                    </option>
                  ))
                ) : (
                  <option value={latestRun.id}>{latestRun.id.slice(0, 8)}</option>
                )}
              </select>
            </div>
          </div>

          {/* Urgency Breakdown */}
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <span className="font-semibold text-slate-600">By Urgency:</span>
            {(['CRITICAL', 'URGENT', 'ROUTINE'] as const).map((u) => {
              const item = latestRun.totals.by_urgency?.[u]
              if (!item) return null
              return (
                <div
                  key={u}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1"
                >
                  <Badge tone={u === 'CRITICAL' ? 'red' : u === 'URGENT' ? 'amber' : 'slate'}>
                    {u}
                  </Badge>
                  <span className="font-semibold text-[#0B1F3A]">
                    {item.fulfilled}/{item.requested}u
                  </span>
                </div>
              )
            })}
          </div>

          {/* Proposed Transfers List */}
          {latestRun.transfers.length === 0 ? (
            <div className="rounded-md border border-slate-200 bg-[#F3F5F8] p-5 text-sm text-slate-600">
              No inter-facility transfers proposed in this run (demand may already be met locally or
              constrained by reserves/expiry).
            </div>
          ) : (
            <div className="space-y-3">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
<<<<<<< Updated upstream
                Proposed Transfer Plan ({latestRun.transfers.length} transfer
                {latestRun.transfers.length === 1 ? '' : 's'})
=======
                Transfers to review ({latestRun.transfers.length})
>>>>>>> Stashed changes
              </h3>
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
                {latestRun.transfers.map((t: TransferItem) => {
                  const isSelected = t.id === selectedTransferId
                  const showAlts = expandedAltId === t.id
                  return (
                    <div
                      key={t.id}
<<<<<<< Updated upstream
                      onClick={() => onSelectTransferId(isSelected ? null : t.id)}
                      className={`rounded-lg border p-4 transition-all cursor-pointer ${
=======
                      className={`rounded-lg border p-4 transition-all ${
>>>>>>> Stashed changes
                        isSelected
                          ? 'border-[#D62839] bg-[#D62839]/[0.02] shadow-sm'
                          : 'border-slate-200 bg-white hover:border-[#0B1F3A]/40'
                      }`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
<<<<<<< Updated upstream
                        <div className="flex items-center gap-2 text-sm font-semibold text-[#0B1F3A]">
                          <span>{instName(t.source_id)}</span>
                          <ArrowRight className="h-4 w-4 text-slate-400 shrink-0" />
                          <span>{instName(t.destination_id)}</span>
                        </div>
=======
                        <button
                          type="button"
                          aria-pressed={isSelected}
                          aria-label={`${isSelected ? 'Hide' : 'Show'} route from ${instName(t.source_id)} to ${instName(t.destination_id)} on the map`}
                          onClick={() => onSelectTransferId(isSelected ? null : t.id)}
                          className="bm-transfer-route"
                        >
                          <span>{instName(t.source_id)}</span>
                          <ArrowRight className="h-4 w-4 text-slate-400 shrink-0" />
                          <span>{instName(t.destination_id)}</span>
                        </button>
>>>>>>> Stashed changes
                        <div className="flex items-center gap-1.5">
                          <Badge tone="navy">
                            {t.quantity}u · {t.blood_group} {t.component}
                          </Badge>
                          <Badge tone={statusTone(t.status)}>{t.status}</Badge>
                        </div>
                      </div>

                      {/* Key Metrics */}
                      <div className="mt-3 grid grid-cols-4 gap-2 text-xs">
                        <div className="rounded bg-[#F3F5F8] px-2.5 py-1.5">
                          <div className="text-[10px] text-slate-500">ETA</div>
                          <div className="font-semibold text-[#0B1F3A] flex items-center gap-1">
                            <Clock className="h-3 w-3 text-slate-400" />
                            {t.eta_minutes} min
                          </div>
                        </div>
                        <div className="rounded bg-[#F3F5F8] px-2.5 py-1.5">
                          <div className="text-[10px] text-slate-500">Distance</div>
                          <div className="font-semibold text-[#0B1F3A]">{t.distance_km} km</div>
                        </div>
                        <div className="rounded bg-[#F3F5F8] px-2.5 py-1.5">
<<<<<<< Updated upstream
                          <div className="text-[10px] text-slate-500">Expiry Margin</div>
=======
                          <div className="text-[10px] text-slate-500">Time before expiry</div>
>>>>>>> Stashed changes
                          <div
                            className={`font-semibold ${
                              t.expiry_margin_hours < 24 ? 'text-[#D62839]' : 'text-[#0B1F3A]'
                            }`}
                          >
                            {t.expiry_margin_hours.toFixed(1)} h
                          </div>
                        </div>
                        <div className="rounded bg-[#F3F5F8] px-2.5 py-1.5">
                          <div className="text-[10px] text-slate-500">Est. Cost</div>
                          <div className="font-semibold text-[#0B1F3A]">
                            ₹{t.transport_cost_inr.toFixed(0)}
                          </div>
                        </div>
                      </div>

                      {/* Explanation */}
                      <div className="mt-3 rounded-md bg-[#F3F5F8] border border-slate-200/80 px-3 py-2 text-xs text-slate-700 flex items-start gap-2">
                        <Info className="h-3.5 w-3.5 text-[#0B1F3A] shrink-0 mt-0.5" />
                        <span>{t.explanation}</span>
                      </div>

                      {/* Clinical Substitution Warning */}
                      {t.requires_clinical_approval && (
                        <div className="mt-2 flex items-center gap-1.5 text-[11px] font-medium text-[#D62839]">
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                          <span>
<<<<<<< Updated upstream
                            Compatible non-identical substitution — requires clinical sign-off
=======
                            Compatibility exception — clinical review required before use
>>>>>>> Stashed changes
                          </span>
                        </div>
                      )}

                      {/* Checks */}
                      {t.checks && t.checks.length > 0 && (
                        <div className="mt-2.5 flex flex-wrap gap-1.5">
                          {t.checks.map((chk) => (
                            <span
                              key={chk.name}
                              className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium ${
                                chk.passed
                                  ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                                  : 'bg-[#D62839]/10 text-[#D62839] border border-[#D62839]/30'
                              }`}
                            >
                              {chk.passed ? (
                                <CheckCircle2 className="h-2.5 w-2.5" />
                              ) : (
                                <XCircle className="h-2.5 w-2.5" />
                              )}
                              {chk.name}
                            </span>
                          ))}
                        </div>
                      )}

                      {/* Footer Actions */}
                      <div
                        className="mt-3 pt-2.5 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          onClick={() => setExpandedAltId(showAlts ? null : t.id)}
                          className="text-[11px] font-medium text-slate-500 hover:text-[#0B1F3A]"
                        >
                          {showAlts
                            ? 'Hide alternatives'
                            : `Alternatives (${t.alternatives_rejected?.length ?? 0})`}
                        </button>

                        {t.status === 'RECOMMENDED' &&
                          (role === 'NETWORK_ADMIN' || role === 'BLOOD_BANK') && (
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={busyId === t.id}
                                onClick={() =>
                                  handleAction(() => onApproveTransfer(t.id, 'FEE'), t.id)
                                }
                                className="rounded bg-[#0B1F3A] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#142F54] disabled:opacity-50"
                              >
                                Approve (Fee)
                              </button>
                              <button
                                type="button"
                                disabled={busyId === t.id}
                                onClick={() =>
                                  handleAction(() => onApproveTransfer(t.id, 'CREDIT'), t.id)
                                }
                                className="rounded border border-[#0B1F3A] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#0B1F3A] hover:bg-slate-50 disabled:opacity-50"
                              >
                                Approve (Credit)
                              </button>
                              <button
                                type="button"
                                disabled={busyId === t.id}
                                onClick={() => handleAction(() => onRejectTransfer(t.id), t.id)}
                                className="rounded border border-[#D62839]/40 bg-white px-2.5 py-1 text-[11px] font-semibold text-[#D62839] hover:bg-[#D62839]/5 disabled:opacity-50"
                              >
                                Reject
                              </button>
                            </div>
                          )}
                      </div>

                      {showAlts && t.alternatives_rejected && t.alternatives_rejected.length > 0 && (
                        <div className="mt-2 rounded bg-slate-50 p-2.5 text-[11px] text-slate-600 space-y-1 border border-slate-200">
                          {t.alternatives_rejected.slice(0, 5).map((alt) => (
                            <div key={alt.source_id} className="flex justify-between gap-2">
                              <span className="font-medium text-[#0B1F3A]">
                                {instName(alt.source_id)}
                              </span>
                              <span className="text-right">{alt.reason}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            </div>
          )}

          {/* Unmet Demand / Donation Recommendations */}
          {latestRun.unmet && latestRun.unmet.length > 0 && (
            <div className="rounded-lg border border-[#D62839]/30 bg-[#D62839]/[0.03] p-4">
              <div className="flex items-center gap-2 text-xs font-bold text-[#D62839] uppercase tracking-wide">
                <AlertTriangle className="h-4 w-4" />
<<<<<<< Updated upstream
                <span>Unmet Demand — Targeted Donation / External Sourcing Needed</span>
=======
                <span>Still needed — consider a donation request or outside supply</span>
>>>>>>> Stashed changes
              </div>
              <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                {latestRun.unmet.map((u, idx) => (
                  <div
                    key={`${u.request_id}-${idx}`}
                    className="rounded bg-white border border-slate-200 px-3 py-2 text-xs"
                  >
                    <div className="font-semibold text-[#0B1F3A]">
                      Request #{u.request_id}{' '}
                      {u.institution_id ? `· ${instName(u.institution_id)}` : ''}
                    </div>
                    <div className="text-slate-600 mt-0.5">
                      {u.blood_group ?? ''} {u.component ?? ''} ·{' '}
                      <strong className="text-[#D62839]">
                        {u.unmet_units ?? u.quantity ?? 0}u unmet
                      </strong>
                    </div>
                    {u.reason && <div className="text-[11px] text-slate-500 mt-0.5">{u.reason}</div>}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  )
}
