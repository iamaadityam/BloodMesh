import { useCallback, useEffect, useState } from 'react'
<<<<<<< Updated upstream
import { AlertCircle, CheckCircle2 } from 'lucide-react'
=======
import { AlertCircle, ArrowRight, CheckCircle2, Clock3, FileText, Package, Plus } from 'lucide-react'
>>>>>>> Stashed changes
import { api, ApiError } from './api/client'
import { BenchmarkScenarioView } from './components/BenchmarkScenarioView'
import { InventoryView } from './components/InventoryView'
import { Layout, type NavTab } from './components/Layout'
import { NetworkMap } from './components/NetworkMap'
import { OptimizationHighlight } from './components/OptimizationHighlight'
import { RequestsView } from './components/RequestsView'
import { RisksForecastView } from './components/RisksForecastView'
import { TransfersQueueView } from './components/TransfersQueueView'
import { Badge } from './components/ui/Badge'
import type {
  ActorContext,
  AuditLogEntry,
  BenchmarkResponse,
  BenchmarkScenario,
  BloodGroup,
  BloodRequest,
  CompatMode,
  ComponentType,
  DashboardData,
  DisruptionResponse,
  HealthResponse,
  InstitutionSummary,
  InventoryBatch,
  LedgerResponse,
  OptimizationHistoryItem,
  OptimizationRunPayload,
  RisksResponse,
  ScreeningStatus,
  Settlement,
  Strategy,
  TransferItem,
  Urgency,
} from './types/api'

<<<<<<< Updated upstream
=======
const PAGE_COPY: Record<NavTab, { eyebrow: string; title: string; description: string }> = {
  overview: {
    eyebrow: 'NETWORK OPERATIONS',
    title: 'Network overview',
    description: 'See available stock, open needs, and the next actions for your network.',
  },
  inventory: {
    eyebrow: 'STOCK MANAGEMENT',
    title: 'Stock & expiry',
    description: 'Find available batches, check expiry dates, and keep facility stock up to date.',
  },
  requests: {
    eyebrow: 'DEMAND MANAGEMENT',
    title: 'Blood requests',
    description: 'Record a facility request and follow its progress through the network.',
  },
  transfers: {
    eyebrow: 'HUMAN REVIEW REQUIRED',
    title: 'Transfer queue',
    description: 'Review proposed movements, then track approvals, dispatch, and receipt.',
  },
  risks: {
    eyebrow: 'LOOKING AHEAD',
    title: 'Forecast & risks',
    description: 'Spot possible shortages and soon-to-expire stock before they become urgent.',
  },
  benchmark: {
    eyebrow: 'PLANNING TOOLS',
    title: 'Scenarios',
    description: 'Explore how the network responds to changing demand and disruptions.',
  },
}

>>>>>>> Stashed changes
export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('overview')
  const [actor, setActor] = useState<ActorContext>({ role: 'NETWORK_ADMIN', institutionId: 0 })

  const [health, setHealth] = useState<HealthResponse | null>(null)
  const [dashboard, setDashboard] = useState<DashboardData | null>(null)
  const [institutions, setInstitutions] = useState<InstitutionSummary[]>([])
<<<<<<< Updated upstream
<<<<<<< Updated upstream
=======
  const [networkRoster, setNetworkRoster] = useState<InstitutionSummary[]>([])
>>>>>>> Stashed changes
=======
  const [networkRoster, setNetworkRoster] = useState<InstitutionSummary[]>([])
>>>>>>> Stashed changes
  const [inventory, setInventory] = useState<InventoryBatch[]>([])
  const [requests, setRequests] = useState<BloodRequest[]>([])
  const [transfers, setTransfers] = useState<TransferItem[]>([])
  const [ledger, setLedger] = useState<LedgerResponse | null>(null)
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([])
  const [risks, setRisks] = useState<RisksResponse | null>(null)
  const [horizonHours, setHorizonHours] = useState<number>(72)

  const [latestRun, setLatestRun] = useState<OptimizationRunPayload | null>(null)
  const [optHistory, setOptHistory] = useState<OptimizationHistoryItem[]>([])
  const [selectedTransferId, setSelectedTransferId] = useState<number | null>(null)

  const [benchmark, setBenchmark] = useState<BenchmarkResponse | null>(null)
  const [disruption, setDisruption] = useState<DisruptionResponse | null>(null)

  const [loading, setLoading] = useState(true)
  const [resetting, setResetting] = useState(false)
  const [runningOpt, setRunningOpt] = useState(false)
  const [runningBenchmark, setRunningBenchmark] = useState(false)
  const [runningDisruption, setRunningDisruption] = useState(false)

  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null)

<<<<<<< Updated upstream
=======
  const navigateToTab = (tab: NavTab) => {
    setActiveTab(tab)
  }

>>>>>>> Stashed changes
  const notify = (msg: string) => {
    setNoticeMsg(msg)
    setErrorMsg(null)
  }

  const reportError = (err: unknown) => {
    const message = err instanceof Error ? err.message : 'Unexpected error'
    setErrorMsg(message)
  }

  const refreshAll = useCallback(
    async (ctx: ActorContext = actor, horizon: number = horizonHours) => {
      try {
        const [h, d, insts, inv, reqs, trs, led, logs, rsk] = await Promise.all([
          api.health(ctx),
          api.dashboard(ctx),
          api.institutions(ctx),
          api.inventory(ctx),
          api.requests(ctx),
          api.transfers(ctx),
          api.ledger(ctx),
          api.auditLogs(ctx, 50),
          api.risks(ctx, horizon),
        ])
        setHealth(h)
        setDashboard(d)
        setInstitutions(insts)
<<<<<<< Updated upstream
<<<<<<< Updated upstream
=======
        if (ctx.role === 'NETWORK_ADMIN') {
          setNetworkRoster(insts)
        }
>>>>>>> Stashed changes
=======
        if (ctx.role === 'NETWORK_ADMIN') {
          setNetworkRoster(insts)
        }
>>>>>>> Stashed changes
        setInventory(inv)
        setRequests(reqs)
        setTransfers(trs)
        setLedger(led)
        setAuditLogs(logs)
        setRisks(rsk)

        if (ctx.role === 'NETWORK_ADMIN') {
          const hist = await api.optimizationHistory(ctx, 10)
          setOptHistory(hist)
          try {
            const latest = await api.latestOptimization(ctx)
            setLatestRun(latest)
          } catch (e) {
            if (e instanceof ApiError && e.status === 404) {
              setLatestRun(null)
            } else {
              throw e
            }
          }
        }
        setErrorMsg(null)
      } catch (err) {
        reportError(err)
      } finally {
        setLoading(false)
      }
    },
    [actor, horizonHours],
  )

  useEffect(() => {
    void refreshAll(actor, horizonHours)
  }, [actor, horizonHours, refreshAll])

  const handleResetDemo = async () => {
    setResetting(true)
    try {
      await api.resetDemo(actor, 42)
      setDisruption(null)
      setSelectedTransferId(null)
      await refreshAll(actor, horizonHours)
<<<<<<< Updated upstream
      notify('Synthetic demo network reset to seed 42.')
=======
      notify('Demo data has been reset to its starting state.')
>>>>>>> Stashed changes
    } catch (err) {
      reportError(err)
    } finally {
      setResetting(false)
    }
  }

  const handleRunOptimization = async (params: {
    strategy: Strategy
    compat_mode: CompatMode
    time_budget_s: number
  }) => {
    setRunningOpt(true)
    try {
      const run = await api.runOptimization(actor, params)
      setLatestRun(run)
      await refreshAll(actor, horizonHours)
<<<<<<< Updated upstream
      notify(
        `Optimization (${run.strategy}) finished in ${run.runtime_ms.toFixed(1)} ms: ${run.totals.fulfilled}/${run.totals.requested} units fulfilled.`,
      )
=======
      notify(`Transfer plan ready: ${run.totals.fulfilled} of ${run.totals.requested} requested units matched.`)
>>>>>>> Stashed changes
    } catch (err) {
      reportError(err)
    } finally {
      setRunningOpt(false)
    }
  }

  const handleSelectRunId = async (runId: string) => {
    try {
<<<<<<< Updated upstream
<<<<<<< Updated upstream
      const res = await fetch(`/api/optimization/${runId}`, {
        headers: {
          'X-Role': actor.role,
          'X-Institution-Id': String(actor.institutionId),
        },
      })
      if (res.ok) {
        const data = (await res.json()) as OptimizationRunPayload
        setLatestRun(data)
      }
=======
      const data = await api.getOptimizationRun(actor, runId)
      setLatestRun(data)
>>>>>>> Stashed changes
=======
      const data = await api.getOptimizationRun(actor, runId)
      setLatestRun(data)
>>>>>>> Stashed changes
    } catch (err) {
      reportError(err)
    }
  }

  const handleApproveTransfer = async (id: number, settlement: Settlement) => {
    try {
      await api.approveTransfer(actor, id, settlement)
      await refreshAll(actor, horizonHours)
      notify(`Transfer #${id} approved (${settlement}).`)
    } catch (err) {
      reportError(err)
    }
  }

  const handleRejectTransfer = async (id: number, reason?: string) => {
    try {
      await api.rejectTransfer(actor, id, reason)
      await refreshAll(actor, horizonHours)
      notify(`Transfer #${id} rejected.`)
    } catch (err) {
      reportError(err)
    }
  }

  const handleCancelTransfer = async (id: number, reason?: string) => {
    try {
      await api.cancelTransfer(actor, id, reason)
      await refreshAll(actor, horizonHours)
      notify(`Transfer #${id} cancelled.`)
    } catch (err) {
      reportError(err)
    }
  }

  const handleDispatchTransfer = async (id: number) => {
    try {
      await api.dispatchTransfer(actor, id, {
        cold_chain_ok: true,
        packaging_ok: true,
        documents_ok: true,
      })
      await refreshAll(actor, horizonHours)
      notify(`Transfer #${id} dispatched.`)
    } catch (err) {
      reportError(err)
    }
  }

  const handleReceiveTransfer = async (id: number) => {
    try {
      await api.receiveTransfer(actor, id, {
        visual_inspection_ok: true,
        temp_ok: true,
        documents_ok: true,
      })
      await refreshAll(actor, horizonHours)
      notify(`Transfer #${id} received and inventory updated.`)
    } catch (err) {
      reportError(err)
    }
  }

  const handleCreateBatch = async (payload: {
    institution_id: number
    component: ComponentType
    blood_group: BloodGroup
    quantity: number
    collected_at: string
    screening_status: ScreeningStatus
  }) => {
    try {
      await api.createInventory(actor, payload)
      await refreshAll(actor, horizonHours)
<<<<<<< Updated upstream
      notify('Synthetic batch added.')
=======
      notify('Stock batch added to the demo data.')
>>>>>>> Stashed changes
    } catch (err) {
      reportError(err)
    }
  }

  const handlePatchBatch = async (
    batchId: number,
    payload: { screening_status?: ScreeningStatus; quantity_available?: number },
  ) => {
    try {
      await api.patchInventory(actor, batchId, payload)
      await refreshAll(actor, horizonHours)
      notify(`Batch #${batchId} updated.`)
    } catch (err) {
      reportError(err)
    }
  }

  const handleCreateRequest = async (payload: {
    institution_id: number
    component: ComponentType
    blood_group: BloodGroup
    quantity: number
    urgency: Urgency
    required_by: string
    is_sos: boolean
  }) => {
    try {
      const res = await api.createRequest(actor, payload)
      if ('run' in res) {
        setLatestRun(res.run)
<<<<<<< Updated upstream
        setActiveTab('overview')
        notify(
          `SOS request #${res.request.id} created & optimization run completed (${res.run.totals.fulfilled}/${res.run.totals.requested}u).`,
=======
        navigateToTab('overview')
        notify(
          `Urgent request #${res.request.id} created. The network matched ${res.run.totals.fulfilled} of ${res.run.totals.requested} units.`,
>>>>>>> Stashed changes
        )
      } else {
        notify(`Request #${res.id} created.`)
      }
      await refreshAll(actor, horizonHours)
    } catch (err) {
      reportError(err)
    }
  }

  const handleRunDisruption = async (params: {
    type: 'BANK_DOWN' | 'TRAFFIC' | 'ROUTE_BLOCKED'
    institution_id?: number
    from_id?: number
    to_id?: number
    traffic_multiplier?: number
  }) => {
    setRunningDisruption(true)
    try {
      const res = await api.runDisruption(actor, params)
      setDisruption(res)
      setLatestRun(res.after_run)
      await refreshAll(actor, horizonHours)
      notify(`Disruption simulated: ${res.diff.summary}`)
    } catch (err) {
      reportError(err)
    } finally {
      setRunningDisruption(false)
    }
  }

  const handleRunBenchmark = async (params: {
    scenario: BenchmarkScenario
    seeds: number
    compat_mode: CompatMode
    horizon_hours: number
  }) => {
    setRunningBenchmark(true)
    try {
      const res = await api.runBenchmark(actor, params)
      setBenchmark(res)
<<<<<<< Updated upstream
      notify(`Benchmark (${params.scenario}, ${params.seeds} seeds) completed.`)
=======
      notify('Scenario comparison is ready.')
>>>>>>> Stashed changes
    } catch (err) {
      reportError(err)
    } finally {
      setRunningBenchmark(false)
    }
  }

<<<<<<< Updated upstream
<<<<<<< Updated upstream
=======
=======
>>>>>>> Stashed changes
  const handleDownloadBenchmarkCsv = async (benchmarkId: string) => {
    try {
      const csv = await api.downloadBenchmarkCsv(actor, benchmarkId)
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = `bloodmesh-benchmark-${benchmarkId.slice(0, 8)}.csv`
      document.body.appendChild(link)
      link.click()
      document.body.removeChild(link)
      URL.revokeObjectURL(url)
    } catch (err) {
      reportError(err)
    }
  }

  const allInstitutions = networkRoster.length > 0 ? networkRoster : institutions
<<<<<<< Updated upstream
>>>>>>> Stashed changes
=======
>>>>>>> Stashed changes
  const liveTransfersById = new Map(transfers.map((t) => [t.id, t]))
  const syncedLatestRun = latestRun
    ? {
        ...latestRun,
        transfers: latestRun.transfers.map((t) => liveTransfersById.get(t.id) ?? t),
      }
    : null
  const mapTransfers = syncedLatestRun ? syncedLatestRun.transfers : transfers

  return (
    <Layout
      activeTab={activeTab}
<<<<<<< Updated upstream
      onSelectTab={setActiveTab}
      actor={actor}
      onChangeActor={setActor}
<<<<<<< Updated upstream
      institutions={institutions}
=======
      institutions={allInstitutions}
>>>>>>> Stashed changes
=======
      onSelectTab={navigateToTab}
      actor={actor}
      onChangeActor={setActor}
      institutions={allInstitutions}
>>>>>>> Stashed changes
      health={health}
      onResetDemo={handleResetDemo}
      resetting={resetting}
    >
<<<<<<< Updated upstream
      <div className="max-w-7xl mx-auto space-y-5">
        {errorMsg && (
          <div className="rounded-md border border-[#D62839]/40 bg-[#D62839]/10 px-4 py-2.5 text-xs text-[#D62839] flex items-center justify-between">
=======
      <div className="bm-page-wrap">
        <div className="bm-page-heading">
          <div className="bm-page-heading-copy">
            <p className="bm-eyebrow">{PAGE_COPY[activeTab].eyebrow}</p>
            <h1>{PAGE_COPY[activeTab].title}</h1>
            <p className="bm-page-description">{PAGE_COPY[activeTab].description}</p>
          </div>
          {activeTab === 'overview' && (
            <div className="bm-page-actions">
              <button type="button" className="bm-button bm-button-secondary" onClick={() => navigateToTab('transfers')}>
                <CheckCircle2 size={17} />
                <span>Review transfers</span>
              </button>
              <button type="button" className="bm-button bm-button-primary" onClick={() => navigateToTab('requests')}>
                <Plus size={17} />
                <span>New request</span>
              </button>
            </div>
          )}
        </div>

        {errorMsg && (
          <div className="bm-message bm-message-error" role="alert">
>>>>>>> Stashed changes
            <div className="flex items-center gap-2 font-medium">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
            <button
              type="button"
              onClick={() => setErrorMsg(null)}
<<<<<<< Updated upstream
              className="font-semibold hover:underline"
=======
              className="bm-message-dismiss"
>>>>>>> Stashed changes
            >
              Dismiss
            </button>
          </div>
        )}

        {noticeMsg && !errorMsg && (
<<<<<<< Updated upstream
          <div className="rounded-md border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-900 flex items-center justify-between">
=======
          <div className="bm-message bm-message-success" role="status">
>>>>>>> Stashed changes
            <div className="flex items-center gap-2 font-medium">
              <CheckCircle2 className="h-4 w-4 text-emerald-700 shrink-0" />
              <span>{noticeMsg}</span>
            </div>
            <button
              type="button"
              onClick={() => setNoticeMsg(null)}
<<<<<<< Updated upstream
              className="font-semibold hover:underline"
=======
              className="bm-message-dismiss"
>>>>>>> Stashed changes
            >
              Dismiss
            </button>
          </div>
        )}

        {loading && !dashboard ? (
<<<<<<< Updated upstream
          <div className="bg-white rounded-lg border border-slate-200 p-12 text-center text-sm text-slate-500">
            Loading BloodMesh synthetic network...
=======
          <div className="bm-loading-card" role="status" aria-live="polite">
            <span className="bm-loading-indicator" aria-hidden="true" />
            <div>
              <strong>Connecting to the demo network</strong>
              <p>Loading facilities, stock, and requests…</p>
            </div>
>>>>>>> Stashed changes
          </div>
        ) : (
          <>
            {activeTab === 'overview' && (
<<<<<<< Updated upstream
              <div className="space-y-6">
                {/* KPI Strip */}
                <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3.5">
                  <div className="bg-white rounded-lg border border-slate-200 p-4">
                    <div className="text-[11px] font-medium text-slate-500 uppercase">
                      Total Stock
                    </div>
                    <div className="mt-1 text-2xl font-bold text-[#0B1F3A]">
                      {dashboard?.total_units ?? 0}
                    </div>
                    <div className="text-[11px] text-slate-400 mt-0.5">synthetic units</div>
                  </div>
                  <div className="bg-white rounded-lg border border-slate-200 p-4">
                    <div className="text-[11px] font-medium text-slate-500 uppercase">
                      Transferable
                    </div>
                    <div className="mt-1 text-2xl font-bold text-[#0B1F3A]">
                      {dashboard?.transferable_units ?? 0}
                    </div>
                    <div className="text-[11px] text-slate-400 mt-0.5">above reserve</div>
                  </div>
                  <div className="bg-white rounded-lg border border-slate-200 p-4">
                    <div className="text-[11px] font-medium text-slate-500 uppercase">
                      Near Expiry (&le;72h)
                    </div>
                    <div className="mt-1 text-2xl font-bold text-amber-700">
                      {dashboard?.near_expiry_units ?? 0}
                    </div>
                    <div className="text-[11px] text-slate-400 mt-0.5">FEFO priority</div>
                  </div>
                  <div className="bg-white rounded-lg border border-slate-200 p-4">
                    <div className="text-[11px] font-medium text-slate-500 uppercase">
                      Open Demand
                    </div>
                    <div className="mt-1 text-2xl font-bold text-[#D62839]">
                      {dashboard?.unmet_units ?? 0}
                    </div>
                    <div className="text-[11px] text-slate-400 mt-0.5">units needed</div>
                  </div>
                  <div className="bg-white rounded-lg border border-slate-200 p-4">
                    <div className="text-[11px] font-medium text-slate-500 uppercase">
                      Critical Requests
                    </div>
                    <div className="mt-1 text-2xl font-bold text-[#D62839]">
                      {dashboard?.critical_open_requests ?? 0}
                    </div>
                    <div className="text-[11px] text-slate-400 mt-0.5">open critical</div>
                  </div>
                  <div className="bg-white rounded-lg border border-slate-200 p-4">
                    <div className="text-[11px] font-medium text-slate-500 uppercase">
                      Pending Queue
                    </div>
                    <div className="mt-1 text-2xl font-bold text-[#0B1F3A]">
                      {dashboard?.pending_transfers ?? 0}
                    </div>
                    <div className="text-[11px] text-slate-400 mt-0.5">awaiting action</div>
                  </div>
=======
              <div className="bm-overview-content">
                <div className="bm-section-heading">
                  <div>
                    <h2>Today at a glance</h2>
                    <p>Key numbers from across the demo network</p>
                  </div>
                  <span className="bm-demo-pill"><span /> Sample network</span>
                </div>

                <div className="bm-stat-grid">
                  <button type="button" className="bm-stat-card" onClick={() => navigateToTab('inventory')}>
                    <span className="bm-stat-icon bm-stat-icon-blue"><Package size={19} /></span>
                    <span className="bm-stat-label">Total stock</span>
                    <strong>{dashboard?.total_units ?? 0}</strong>
                    <span className="bm-stat-hint">units across all facilities <ArrowRight size={14} /></span>
                  </button>
                  <button type="button" className="bm-stat-card" onClick={() => navigateToTab('requests')}>
                    <span className="bm-stat-icon bm-stat-icon-red"><FileText size={19} /></span>
                    <span className="bm-stat-label">Still needed</span>
                    <strong className="bm-stat-alert">{dashboard?.unmet_units ?? 0}</strong>
                    <span className="bm-stat-hint">unfilled units <ArrowRight size={14} /></span>
                  </button>
                  <button type="button" className="bm-stat-card" onClick={() => navigateToTab('transfers')}>
                    <span className="bm-stat-icon bm-stat-icon-green"><CheckCircle2 size={19} /></span>
                    <span className="bm-stat-label">Needs review</span>
                    <strong>{dashboard?.pending_transfers ?? 0}</strong>
                    <span className="bm-stat-hint">proposed transfers <ArrowRight size={14} /></span>
                  </button>
                  <button type="button" className="bm-stat-card" onClick={() => navigateToTab('inventory')}>
                    <span className="bm-stat-icon bm-stat-icon-amber"><Clock3 size={19} /></span>
                    <span className="bm-stat-label">Expiring soon</span>
                    <strong className="bm-stat-warn">{dashboard?.near_expiry_units ?? 0}</strong>
                    <span className="bm-stat-hint">units within 72 hours <ArrowRight size={14} /></span>
                  </button>
>>>>>>> Stashed changes
                </div>

                {/* Alerts */}
                {dashboard && dashboard.alerts.length > 0 && (
<<<<<<< Updated upstream
                  <div className="flex flex-wrap gap-2">
                    {dashboard.alerts.map((a, idx) => (
                      <div
                        key={idx}
                        className="inline-flex items-center gap-2 rounded-md bg-white border border-slate-200 px-3 py-1.5 text-xs"
                      >
                        <Badge
                          tone={
                            a.severity === 'CRITICAL'
                              ? 'red'
                              : a.severity === 'WARNING'
                                ? 'amber'
                                : 'navy'
                          }
                        >
                          {a.severity}
                        </Badge>
                        <span className="text-slate-700">{a.text}</span>
                      </div>
                    ))}
                  </div>
=======
                  <section className="bm-alert-region" aria-label="Network alerts">
                    <h2>Needs attention</h2>
                    <div className="bm-alert-list">
                      {dashboard.alerts.map((a, idx) => (
                        <div
                          key={idx}
                          className={`bm-alert-item ${a.severity === 'CRITICAL' ? 'is-critical' : a.severity === 'WARNING' ? 'is-warning' : ''}`}
                        >
                          <Badge
                            tone={
                              a.severity === 'CRITICAL'
                                ? 'red'
                                : a.severity === 'WARNING'
                                  ? 'amber'
                                  : 'navy'
                            }
                          >
                            {a.severity}
                          </Badge>
                          <span className="text-slate-700">{a.text}</span>
                        </div>
                      ))}
                    </div>
                  </section>
>>>>>>> Stashed changes
                )}

                {/* Visual Highlight: Optimization Result */}
                <OptimizationHighlight
                  role={actor.role}
                  institutions={institutions}
                  latestRun={syncedLatestRun}
                  history={optHistory}
                  running={runningOpt}
                  onRunOptimization={handleRunOptimization}
                  onSelectRunId={handleSelectRunId}
                  onApproveTransfer={handleApproveTransfer}
                  onRejectTransfer={handleRejectTransfer}
                  selectedTransferId={selectedTransferId}
                  onSelectTransferId={setSelectedTransferId}
                />

                {/* Network Map */}
                <NetworkMap
                  institutions={institutions}
                  transfers={mapTransfers}
                  selectedTransferId={selectedTransferId}
                  onSelectTransfer={setSelectedTransferId}
                />
              </div>
            )}

            {activeTab === 'inventory' && (
              <InventoryView
                role={actor.role}
                actorInstitutionId={actor.institutionId}
<<<<<<< Updated upstream
<<<<<<< Updated upstream
                institutions={institutions}
=======
                institutions={allInstitutions}
>>>>>>> Stashed changes
=======
                institutions={allInstitutions}
>>>>>>> Stashed changes
                batches={inventory}
                onCreateBatch={handleCreateBatch}
                onPatchBatch={handlePatchBatch}
              />
            )}

            {activeTab === 'requests' && (
              <RequestsView
                role={actor.role}
                actorInstitutionId={actor.institutionId}
<<<<<<< Updated upstream
<<<<<<< Updated upstream
                institutions={institutions}
=======
                institutions={allInstitutions}
>>>>>>> Stashed changes
=======
                institutions={allInstitutions}
>>>>>>> Stashed changes
                requests={requests}
                onCreateRequest={handleCreateRequest}
              />
            )}

            {activeTab === 'transfers' && (
              <TransfersQueueView
                role={actor.role}
<<<<<<< Updated upstream
<<<<<<< Updated upstream
                institutions={institutions}
=======
                institutions={allInstitutions}
>>>>>>> Stashed changes
=======
                institutions={allInstitutions}
>>>>>>> Stashed changes
                transfers={transfers}
                ledger={ledger}
                auditLogs={auditLogs}
                onApprove={handleApproveTransfer}
                onReject={handleRejectTransfer}
                onCancel={handleCancelTransfer}
                onDispatch={handleDispatchTransfer}
                onReceive={handleReceiveTransfer}
              />
            )}

            {activeTab === 'risks' && (
              <RisksForecastView
                dashboard={dashboard}
                risks={risks}
<<<<<<< Updated upstream
<<<<<<< Updated upstream
                institutions={institutions}
=======
                institutions={allInstitutions}
>>>>>>> Stashed changes
=======
                institutions={allInstitutions}
>>>>>>> Stashed changes
                horizonHours={horizonHours}
                onChangeHorizon={setHorizonHours}
              />
            )}

            {activeTab === 'benchmark' && (
              <BenchmarkScenarioView
                role={actor.role}
<<<<<<< Updated upstream
<<<<<<< Updated upstream
                institutions={institutions}
=======
                institutions={allInstitutions}
>>>>>>> Stashed changes
=======
                institutions={allInstitutions}
>>>>>>> Stashed changes
                benchmark={benchmark}
                disruption={disruption}
                runningBenchmark={runningBenchmark}
                runningDisruption={runningDisruption}
                onRunBenchmark={handleRunBenchmark}
                onRunDisruption={handleRunDisruption}
<<<<<<< Updated upstream
<<<<<<< Updated upstream
=======
                onDownloadCsv={handleDownloadBenchmarkCsv}
>>>>>>> Stashed changes
=======
                onDownloadCsv={handleDownloadBenchmarkCsv}
>>>>>>> Stashed changes
              />
            )}
          </>
        )}
      </div>
    </Layout>
  )
}
