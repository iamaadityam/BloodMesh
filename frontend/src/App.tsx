import { useCallback, useEffect, useRef, useState } from 'react'
import { FlaskConical, Plus } from 'lucide-react'
import { api, ApiError } from './api/client'
import { BenchmarkScenarioView } from './components/BenchmarkScenarioView'
import { DigitalTwinView } from './components/DigitalTwinView'
import { ForecastPanel } from './components/ForecastPanel'
import { InventoryFeedPanel } from './components/InventoryFeedPanel'
import { InventoryView } from './components/InventoryView'
import { Layout, type NavTab } from './components/Layout'
import { OverviewView } from './components/OverviewView'
import { RequestsView } from './components/RequestsView'
import { RisksForecastView } from './components/RisksForecastView'
import { TransfersQueueView } from './components/TransfersQueueView'
import { Button } from './components/ui/Button'
import { STRATEGY_SHORT, codeLabel } from './lib/labels'
import { Toasts } from './components/ui/Toasts'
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
  DonorAlert,
  HealthResponse,
  InstitutionSummary,
  InventoryBatch,
  InventoryFeedResult,
  LedgerResponse,
  NetworkSettings,
  OptimizationHistoryItem,
  OptimizationRunPayload,
  RisksResponse,
  ScreeningStatus,
  Settlement,
  Strategy,
  TransferItem,
  TwinResponse,
  TwinScenario,
  Urgency,
} from './types/api'

const PAGE_COPY: Record<NavTab, { title: string; description: string }> = {
  overview: {
    title: 'Network overview',
    description: 'What the network needs, what it can share, and the transfers waiting for a decision.',
  },
  inventory: {
    title: 'Stock & expiry',
    description: 'Find batches by blood group, check expiry dates and keep facility stock up to date.',
  },
  requests: {
    title: 'Blood requests',
    description: 'Record what a facility needs and follow each request until it is filled.',
  },
  transfers: {
    title: 'Transfer queue',
    description: 'Approve proposed movements, then track dispatch and receipt.',
  },
  risks: {
    title: 'Forecast & risks',
    description: 'See likely shortages and expiring stock before they become urgent.',
  },
  benchmark: {
    title: 'Benchmarks',
    description: 'Replan the network around a disruption, and compare planning approaches on the same simulated days.',
  },
  twin: {
    title: 'Digital twin & KPIs',
    description: 'Run the network forward hour by hour and score each planning approach on five measures.',
  },
}

const errorText = (err: unknown) => (err instanceof Error ? err.message : 'Unexpected error')

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('overview')
  const [actor, setActor] = useState<ActorContext>({ role: 'NETWORK_ADMIN', institutionId: 0 })

  const [health, setHealth] = useState<HealthResponse | null>(null)
  const [dashboard, setDashboard] = useState<DashboardData | null>(null)
  const [institutions, setInstitutions] = useState<InstitutionSummary[]>([])
  const [networkRoster, setNetworkRoster] = useState<InstitutionSummary[]>([])
  const [inventory, setInventory] = useState<InventoryBatch[]>([])
  const [requests, setRequests] = useState<BloodRequest[]>([])
  const [transfers, setTransfers] = useState<TransferItem[]>([])
  const [ledger, setLedger] = useState<LedgerResponse | null>(null)
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([])
  const [risks, setRisks] = useState<RisksResponse | null>(null)
  const [horizonHours, setHorizonHours] = useState<number>(72)

  const [latestRun, setLatestRun] = useState<OptimizationRunPayload | null>(null)
  /** An earlier plan the admin opened from the list. A new plan closes it. */
  const [browsedRun, setBrowsedRun] = useState<OptimizationRunPayload | null>(null)
  const [optHistory, setOptHistory] = useState<OptimizationHistoryItem[]>([])
  const [selectedTransferId, setSelectedTransferId] = useState<number | null>(null)
  const [newRequest, setNewRequest] = useState(false)
  const [stockGroup, setStockGroup] = useState<BloodGroup | ''>('')

  const [benchmark, setBenchmark] = useState<BenchmarkResponse | null>(null)
  const [disruption, setDisruption] = useState<DisruptionResponse | null>(null)
  const [donorAlerts, setDonorAlerts] = useState<DonorAlert[]>([])
  const [networkSettings, setNetworkSettings] = useState<NetworkSettings | null>(null)
  const [twin, setTwin] = useState<TwinResponse | null>(null)
  const [runningTwin, setRunningTwin] = useState(false)

  const [resetting, setResetting] = useState(false)
  const [runningOpt, setRunningOpt] = useState(false)
  const [runningBenchmark, setRunningBenchmark] = useState(false)
  const [runningDisruption, setRunningDisruption] = useState(false)

  /** Why the last load failed. Kept apart from action errors, so a later success cannot hide it. */
  const [loadError, setLoadError] = useState<string | null>(null)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null)
  /** Goes up on every demo reset, so panels that fetch for themselves load again. */
  const [resetCount, setResetCount] = useState(0)

  // What is on screen now. An action can finish after the viewer or the look-ahead time has changed.
  const viewRef = useRef({ actor, horizonHours })
  const refreshSeq = useRef(0)
  const planSeq = useRef(0)
  /** The viewer whose data is on screen. */
  const loadedFor = useRef<ActorContext | null>(null)

  const headingRef = useRef<HTMLHeadingElement>(null)
  const focusHeading = useRef(false)
  const currentTab = useRef(activeTab)

  useEffect(() => {
    document.title = `${PAGE_COPY[activeTab].title} | BloodMesh`
    if (!focusHeading.current) return
    focusHeading.current = false
    headingRef.current?.focus({ preventScroll: true })
  }, [activeTab])

  const navigateToTab = (tab: NavTab) => {
    focusHeading.current = false
    currentTab.current = tab
    setStockGroup('')
    setNewRequest(false)
    setActiveTab(tab)
    window.scrollTo({ top: 0 })
  }

  /** For buttons inside a page: they disappear with it, so focus goes to the new page's heading. */
  const openPage = (tab: NavTab) => {
    const changes = tab !== currentTab.current
    navigateToTab(tab)
    focusHeading.current = changes
  }

  const openStockGroup = (group: BloodGroup) => {
    openPage('inventory')
    setStockGroup(group)
  }

  const openNewRequest = () => {
    openPage('requests')
    setNewRequest(true)
  }

  const notify = (msg: string) => {
    setNoticeMsg(msg)
    setErrorMsg(null)
  }

  const reportError = (err: unknown) => {
    setErrorMsg(errorText(err))
    setNoticeMsg(null)
  }

  /**
   * The plan covers the whole network, so it is kept even if the viewer changes while it loads.
   * Only a newer load, a new plan or a reset makes it out of date.
   */
  const loadPlan = useCallback(async (ctx: ActorContext) => {
    const seq = ++planSeq.current
    const [history, latest] = await Promise.all([
      api.optimizationHistory(ctx, 10),
      api.latestOptimization(ctx).catch((e: unknown) => {
        if (e instanceof ApiError && e.status === 404) return null
        throw e
      }),
    ])
    if (seq !== planSeq.current) return
    setOptHistory(history)
    setLatestRun(latest)
  }, [])

  /** Loads everything for whoever is viewing now. Only the newest call may write to the screen. */
  const refreshAll = useCallback(async () => {
    const seq = ++refreshSeq.current
    const outdated = () => seq !== refreshSeq.current
    const { actor: ctx, horizonHours: horizon } = viewRef.current

    const loadView = async () => {
      const [h, d, insts, inv, reqs, trs, led, logs, rsk, alerts, settings] = await Promise.all([
        api.health(ctx),
        api.dashboard(ctx),
        api.institutions(ctx),
        api.inventory(ctx),
        api.requests(ctx),
        api.transfers(ctx),
        api.ledger(ctx),
        api.auditLogs(ctx, 50),
        api.risks(ctx, horizon),
        api.donorAlerts(ctx),
        api.networkSettings(ctx),
      ])
      if (outdated()) return
      loadedFor.current = ctx
      setHealth(h)
      setDashboard(d)
      setInstitutions(insts)
      if (ctx.role === 'NETWORK_ADMIN') {
        setNetworkRoster(insts)
      }
      setInventory(inv)
      setRequests(reqs)
      setTransfers(trs)
      setLedger(led)
      setAuditLogs(logs)
      setRisks(rsk)
      setDonorAlerts(alerts)
      setNetworkSettings(settings)
    }

    const [view, plan] = await Promise.allSettled([
      loadView(),
      ctx.role === 'NETWORK_ADMIN' ? loadPlan(ctx) : Promise.resolve(),
    ])
    if (outdated()) return
    if (view.status === 'rejected' && loadedFor.current !== ctx) {
      // What is on screen belongs to the previous viewer. Show the error in its place.
      setDashboard(null)
      setRequests([])
      setTransfers([])
    }
    const failed = view.status === 'rejected' ? view : plan.status === 'rejected' ? plan : null
    setLoadError(failed && errorText(failed.reason))
    if (!failed) setErrorMsg(null)
  }, [loadPlan])

  useEffect(() => {
    viewRef.current = { actor, horizonHours }
    void refreshAll()
  }, [actor, horizonHours, refreshAll])

  /** For actions that write to the activity log but change nothing else on screen. */
  const refreshLogs = async () => {
    const view = viewRef.current
    try {
      const logs = await api.auditLogs(view.actor, 50)
      if (viewRef.current === view) setAuditLogs(logs)
    } catch {
      // The action itself worked. The log loads again with the next refresh.
    }
  }

  /** A new plan replaces the one on screen, and any disruption result that described it. */
  const showNewRun = (run: OptimizationRunPayload) => {
    planSeq.current++
    setLatestRun(run)
    setBrowsedRun(null)
    setDisruption(null)
  }

  const handleResetDemo = async () => {
    setResetting(true)
    try {
      await api.resetDemo(actor, 42)
      setDisruption(null)
      planSeq.current++
      setLatestRun(null)
      setBrowsedRun(null)
      setOptHistory([])
      // Their data went with the reset: the comparison's CSV is deleted, and the twin used the old stock.
      setBenchmark(null)
      setTwin(null)
      setSelectedTransferId(null)
      setResetCount((n) => n + 1)
      await refreshAll()
      notify('Demo data has been reset to its starting state.')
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
      showNewRun(run)
      await refreshAll()
      notify(`Transfer plan ready: ${run.totals.fulfilled} of ${run.totals.requested} requested units matched.`)
    } catch (err) {
      reportError(err)
    } finally {
      setRunningOpt(false)
    }
  }

  const handleUpdateDonorAlert = async (id: number, status: 'RESOLVED' | 'CANCELLED') => {
    try {
      await api.updateDonorAlert(actor, id, status)
      await refreshAll()
      notify(status === 'RESOLVED' ? 'Donor alert marked as covered by donors.' : 'Donor alert cancelled.')
    } catch (err) {
      reportError(err)
    }
  }

  const handleUpdateSettings = async (payload: Partial<Omit<NetworkSettings, 'storage_backend'>>) => {
    try {
      const updated = await api.updateNetworkSettings(actor, payload)
      setNetworkSettings(updated)
      if (payload.shadow_mode !== undefined) {
        notify(updated.shadow_mode ? 'Shadow mode on: plans are recorded but cannot be approved.' : 'Shadow mode off: approvals re-enabled.')
      } else if (payload.traffic_multiplier !== undefined) {
        notify(`Traffic multiplier set to ×${updated.traffic_multiplier}. Re-run the plan to use new travel times.`)
      }
      await refreshLogs()
    } catch (err) {
      reportError(err)
    }
  }

  const handleRunTwin = async (params: {
    scenario: TwinScenario
    seeds: number
    horizon_hours: number
    replan_hours: number
    compat_mode: CompatMode
  }) => {
    setRunningTwin(true)
    try {
      const res = await api.runTwin(actor, params)
      setTwin(res)
      notify(`Digital twin finished: ${res.scenario_description}`)
      await refreshLogs()
    } catch (err) {
      reportError(err)
    } finally {
      setRunningTwin(false)
    }
  }

  const handleInventoryFeed = async (institutionId: number, csv: string): Promise<InventoryFeedResult> => {
    try {
      const res = await api.inventoryFeed(actor, { institution_id: institutionId, csv })
      await refreshAll()
      notify(`Stock synced: ${res.created} added, ${res.updated} updated, ${res.rejected.length} rejected.`)
      return res
    } catch (err) {
      reportError(err)
      throw err
    }
  }

  const handleSelectRunId = async (runId: string) => {
    if (runId === latestRun?.id) {
      setBrowsedRun(null)
      return
    }
    try {
      setBrowsedRun(await api.getOptimizationRun(actor, runId))
    } catch (err) {
      reportError(err)
    }
  }

  const handleApproveTransfer = async (id: number, settlement: Settlement) => {
    try {
      await api.approveTransfer(actor, id, settlement)
      await refreshAll()
      notify(`Transfer #${id} approved ${settlement === 'FEE' ? 'with a fee' : 'as credit'}.`)
    } catch (err) {
      reportError(err)
    }
  }

  const handleRejectTransfer = async (id: number, reason?: string) => {
    try {
      await api.rejectTransfer(actor, id, reason)
      await refreshAll()
      notify(`Transfer #${id} rejected.`)
    } catch (err) {
      reportError(err)
    }
  }

  const handleCancelTransfer = async (id: number, reason?: string) => {
    try {
      await api.cancelTransfer(actor, id, reason)
      await refreshAll()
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
      await refreshAll()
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
      await refreshAll()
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
      await refreshAll()
      notify('Stock batch added to the demo data.')
    } catch (err) {
      reportError(err)
      throw err
    }
  }

  const handlePatchBatch = async (
    batchId: number,
    payload: { screening_status?: ScreeningStatus; quantity_available?: number },
  ) => {
    try {
      await api.patchInventory(actor, batchId, payload)
      await refreshAll()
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
        showNewRun(res.run)
        openPage('overview')
        notify(
          `SOS request #${res.request.id} created. The new plan matches ${res.run.totals.fulfilled} of ${res.run.totals.requested} units across the network.`,
        )
      } else {
        notify(`Request #${res.id} created.`)
      }
      await refreshAll()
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
      showNewRun(res.after_run)
      await refreshAll()
      setDisruption(res)
      const { fulfilled, requested } = res.after_run.totals
      notify(`Disruption simulated. The new plan matches ${fulfilled} of ${requested} units.`)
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
      notify('Scenario comparison is ready.')
    } catch (err) {
      reportError(err)
    } finally {
      setRunningBenchmark(false)
    }
  }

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

  // A facility's team only gets its own row, so the names of other sites come from the last full list.
  const allInstitutions =
    networkRoster.length > 0 ? networkRoster.map((r) => institutions.find((i) => i.id === r.id) ?? r) : institutions
  const liveTransfersById = new Map(transfers.map((t) => [t.id, t]))
  const isAdmin = actor.role === 'NETWORK_ADMIN'
  // The API gives a hospital the transfers it receives, and a blood bank the transfers it sends.
  const isOwn = (t: TransferItem) =>
    isAdmin || (actor.role === 'HOSPITAL' ? t.destination_id : t.source_id) === actor.institutionId
  const involvesActor = (...ids: Array<number | undefined>) => isAdmin || ids.includes(actor.institutionId)
  const shownRun = (isAdmin && browsedRun) || latestRun
  const syncedLatestRun = shownRun
    ? {
        ...shownRun,
        // The plan is saved once and its statuses never change, so they come from the live transfers.
        transfers: shownRun.transfers.filter(isOwn).map((t) => liveTransfersById.get(t.id) ?? t),
        unmet: shownRun.unmet.filter((u) => involvesActor(u.institution_id)),
        allocation_breakdown: shownRun.allocation_breakdown?.filter((r) =>
          involvesActor(r.institution_id, ...r.lines.map((l) => l.source_id)),
        ),
      }
    : null
  const mapTransfers = syncedLatestRun ? syncedLatestRun.transfers : transfers
  const mapInstitutions = allInstitutions.filter((i) =>
    involvesActor(i.id) || mapTransfers.some((t) => t.source_id === i.id || t.destination_id === i.id),
  )
  // The plan opens on its first transfer, so the map and the detail pane always agree.
  const activeTransferId =
    syncedLatestRun?.transfers.find((t) => t.id === selectedTransferId)?.id ?? syncedLatestRun?.transfers[0]?.id ?? null
  // The dashboard counts a closed site's stock as free to share. Its own row does not, and nor does the planner.
  const freeToShare = isAdmin ? undefined : institutions.find((i) => i.id === actor.institutionId)?.transferable_units
  // The dashboard's figure also counts batches that have already expired. Those cannot be used or moved.
  const expiringSoon = inventory
    .filter((b) => b.screening_status === 'CLEARED' && b.hours_to_expiry > 0 && b.hours_to_expiry <= 72)
    .reduce((sum, b) => sum + b.quantity_available, 0)
  const openRequests = requests.filter((r) => r.quantity_outstanding > 0).length
  const toApprove = transfers.filter((t) => t.status === 'RECOMMENDED').length
  const pipelineStats = {
    stockUnits: dashboard?.total_units ?? 0,
    projectedGaps: risks ? risks.projected_shortages.length : null,
    horizonHours,
    lastRunFulfilled: syncedLatestRun?.totals.fulfilled ?? null,
    lastRunRequested: syncedLatestRun?.totals.requested ?? null,
    solverLabel: syncedLatestRun
      ? `${STRATEGY_SHORT[syncedLatestRun.strategy]}, ${codeLabel(syncedLatestRun.solver_status).toLowerCase()} result`
      : null,
    recommendedTransfers: toApprove,
    openDonorAlerts: donorAlerts.length,
    // The API's pending_transfers also counts approved transfers that have not been dispatched.
    pendingApproval: toApprove,
  }

  return (
    <Layout
      activeTab={activeTab}
      onSelectTab={navigateToTab}
      counts={{
        requests: { value: openRequests, label: 'open' },
        transfers: { value: toApprove, label: 'awaiting approval' },
      }}
      actor={actor}
      onChangeActor={setActor}
      institutions={allInstitutions}
      health={health}
      onResetDemo={handleResetDemo}
      resetting={resetting}
    >
      <div>
        <div className="bm-page-head">
          <div>
            <h1 ref={headingRef} tabIndex={-1}>{PAGE_COPY[activeTab].title}</h1>
            <p>
              {activeTab === 'overview' && !isAdmin
                ? `What your facility needs, what it can share, and the transfers planned ${actor.role === 'HOSPITAL' ? 'for' : 'from'} it.`
                : PAGE_COPY[activeTab].description}
            </p>
          </div>
          {activeTab === 'overview' && (
            <div className="bm-page-actions">
              <Button onClick={() => openPage('transfers')}>Review transfers</Button>
              {/* The API lets hospitals and the network admin create requests, not blood banks. */}
              {actor.role !== 'BLOOD_BANK' && (
                <Button icon={<Plus size={16} aria-hidden="true" />} onClick={openNewRequest}>
                  New request
                </Button>
              )}
            </div>
          )}
        </div>

        {networkSettings?.shadow_mode && (
          <p className="bm-callout bm-callout-info mb-5" role="status">
            <FlaskConical size={16} aria-hidden="true" />
            <span>Shadow mode is on. Plans are recorded for comparison, but no transfer can be approved.</span>
          </p>
        )}

        {!dashboard ? (
          loadError ? (
            <div className="bm-loading" role="alert">
              <div className="grid justify-items-start gap-2">
                <strong>The network could not be reached</strong>
                <p>{loadError}</p>
                <Button onClick={() => void refreshAll()}>Try again</Button>
              </div>
            </div>
          ) : (
            <div className="bm-loading" role="status">
              <span className="bm-spinner" aria-hidden="true" />
              <div>
                <strong>Connecting to the demo network</strong>
                <p>Loading facilities, stock and requests…</p>
              </div>
            </div>
          )
        ) : (
          <>
            {activeTab === 'overview' && (
              <OverviewView
                dashboard={dashboard}
                freeToShare={freeToShare}
                expiringSoon={expiringSoon}
                pipeline={pipelineStats}
                onNavigate={openPage}
                onOpenGroup={openStockGroup}
                plan={{
                  role: actor.role,
                  actorInstitutionId: actor.institutionId,
                  institutions: allInstitutions,
                  latestRun: syncedLatestRun,
                  planTransfers: shownRun?.transfers,
                  history: optHistory,
                  running: runningOpt,
                  onRunOptimization: handleRunOptimization,
                  onSelectRunId: handleSelectRunId,
                  onApproveTransfer: handleApproveTransfer,
                  onRejectTransfer: handleRejectTransfer,
                  selectedTransferId: activeTransferId,
                  onSelectTransferId: setSelectedTransferId,
                  approvalsPaused: networkSettings?.shadow_mode ?? false,
                }}
                map={{
                  institutions: mapInstitutions,
                  ownId: isAdmin ? undefined : actor.institutionId,
                  transfers: mapTransfers,
                  selectedTransferId: activeTransferId,
                  onSelectTransfer: setSelectedTransferId,
                }}
                donors={{
                  alerts: donorAlerts,
                  requests,
                  institutions: allInstitutions,
                  role: actor.role,
                  actorInstitutionId: actor.institutionId,
                  onUpdate: handleUpdateDonorAlert,
                }}
              />
            )}

            {activeTab === 'inventory' && (
              <div className="bm-stack">
              <InventoryFeedPanel
                key={`${actor.role}-${actor.institutionId}`}
                role={actor.role}
                actorInstitutionId={actor.institutionId}
                institutions={allInstitutions}
                onSubmit={handleInventoryFeed}
              />
              <InventoryView
                role={actor.role}
                actorInstitutionId={actor.institutionId}
                institutions={allInstitutions}
                batches={inventory}
                onCreateBatch={handleCreateBatch}
                onPatchBatch={handlePatchBatch}
                initialGroup={stockGroup}
              />
              </div>
            )}

            {activeTab === 'requests' && (
              <RequestsView
                role={actor.role}
                actorInstitutionId={actor.institutionId}
                institutions={allInstitutions}
                requests={requests}
                onCreateRequest={handleCreateRequest}
                startWithForm={newRequest}
              />
            )}

            {activeTab === 'transfers' && (
              <TransfersQueueView
                role={actor.role}
                institutions={allInstitutions}
                transfers={transfers}
                ledger={ledger}
                auditLogs={auditLogs}
                approvalsPaused={networkSettings?.shadow_mode ?? false}
                onApprove={handleApproveTransfer}
                onReject={handleRejectTransfer}
                onCancel={handleCancelTransfer}
                onDispatch={handleDispatchTransfer}
                onReceive={handleReceiveTransfer}
              />
            )}

            {activeTab === 'risks' && (
              <div className="bm-stack">
              <ForecastPanel actor={actor} institutions={allInstitutions} refreshKey={resetCount} />
              <RisksForecastView
                risks={risks}
                institutions={allInstitutions}
                horizonHours={horizonHours}
                onChangeHorizon={setHorizonHours}
              />
              </div>
            )}

            {activeTab === 'twin' && (
              <DigitalTwinView
                role={actor.role}
                result={twin}
                running={runningTwin}
                settings={networkSettings}
                onRun={handleRunTwin}
                onUpdateSettings={handleUpdateSettings}
              />
            )}

            {activeTab === 'benchmark' && (
              <BenchmarkScenarioView
                role={actor.role}
                institutions={allInstitutions}
                benchmark={benchmark}
                disruption={disruption}
                runningBenchmark={runningBenchmark}
                runningDisruption={runningDisruption}
                onRunBenchmark={handleRunBenchmark}
                onRunDisruption={handleRunDisruption}
                onDownloadCsv={handleDownloadBenchmarkCsv}
              />
            )}
          </>
        )}
        <Toasts
          error={errorMsg ?? (dashboard && loadError ? `This page could not be refreshed: ${loadError}` : null)}
          notice={noticeMsg}
          onDismissError={() => (errorMsg ? setErrorMsg(null) : setLoadError(null))}
          onDismissNotice={() => setNoticeMsg(null)}
        />
      </div>
    </Layout>
  )
}
