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
import { TransfersQueueView, type QueueTab } from './components/TransfersQueueView'
import { Button } from './components/ui/Button'
import { restoreFocus } from './lib/dom'
import { plural } from './lib/format'
import { LIVE_TRANSFER, STRATEGY_SHORT, codeLabel } from './lib/labels'
import { unitsByGroup } from './lib/stock'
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
  PlanView,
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

/** The API gives a hospital the transfers it receives, and a blood bank the transfers it sends. */
const isOwnTransfer = (t: TransferItem, who: ActorContext) =>
  who.role === 'NETWORK_ADMIN' || (who.role === 'HOSPITAL' ? t.destination_id : t.source_id) === who.institutionId

/** What an SOS request's new plan did. The network's totals are for the network admin only. */
const sosOutcome = ({ totals, transfers }: OptimizationRunPayload, who: ActorContext) => {
  if (who.role === 'NETWORK_ADMIN') return `The new plan matches ${totals.fulfilled} of ${totals.requested} units across the network.`
  const own = transfers.filter((t) => isOwnTransfer(t, who))
  if (own.length === 0) return 'The new plan found no stock it could send to your facility.'
  const units = own.reduce((sum, t) => sum + t.quantity, 0)
  return `The new plan proposes ${plural(own.length, 'transfer')} to your facility, ${plural(units, 'unit')} in all.`
}

const errorText = (err: unknown) => (err instanceof Error ? err.message : 'Unexpected error')

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('overview')
  const [actor, setActor] = useState<ActorContext>({ role: 'NETWORK_ADMIN', institutionId: 0 })
  /** The viewer that the loaded data belongs to. */
  const [loadedActor, setLoadedActor] = useState<ActorContext | null>(null)

  /** Undefined until the first answer, null when the API could not be reached. */
  const [health, setHealth] = useState<HealthResponse | null>()
  const [dashboard, setDashboard] = useState<DashboardData | null>(null)
  const [institutions, setInstitutions] = useState<InstitutionSummary[]>([])
  const [networkRoster, setNetworkRoster] = useState<InstitutionSummary[]>([])
  const [inventory, setInventory] = useState<InventoryBatch[]>([])
  const [requests, setRequests] = useState<BloodRequest[]>([])
  const [transfers, setTransfers] = useState<TransferItem[]>([])
  const [ledger, setLedger] = useState<LedgerResponse | null>(null)
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([])
  /** Kept with the look-ahead time it was loaded for, which lags the choice while new data loads. */
  const [risks, setRisks] = useState<{ data: RisksResponse; hours: number } | null>(null)
  const [horizonHours, setHorizonHours] = useState<number>(72)

  /** The admin's newest plan: null when there is none, undefined while that is not known. */
  const [latestRun, setLatestRun] = useState<OptimizationRunPayload | null>()
  const [planFailed, setPlanFailed] = useState(false)
  /** An earlier plan the admin opened from the list. A new plan closes it. */
  const [browsedRun, setBrowsedRun] = useState<OptimizationRunPayload | null>(null)
  const [optHistory, setOptHistory] = useState<OptimizationHistoryItem[]>([])
  const [selectedTransferId, setSelectedTransferId] = useState<number | null>(null)
  const [newRequest, setNewRequest] = useState(false)
  const [stockGroup, setStockGroup] = useState<BloodGroup | ''>('')
  const [queueTab, setQueueTab] = useState<QueueTab>('queue')

  const [benchmark, setBenchmark] = useState<BenchmarkResponse | null>(null)
  const [disruption, setDisruption] = useState<DisruptionResponse | null>(null)
  /** The last plan made with simulated heavy traffic. The API does not mark such a plan. */
  const [trafficRunId, setTrafficRunId] = useState<string | null>(null)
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
    setQueueTab('queue')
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
   * Loads the admin's plans. They are kept even if the viewer changes meanwhile: only a newer
   * load, a new plan or a reset makes them out of date.
   */
  const loadPlan = useCallback(async (ctx: ActorContext) => {
    const seq = ++planSeq.current
    try {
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
      // A reset made elsewhere removes the earlier plans too.
      setBrowsedRun((run) => (run && history.some((h) => h.id === run.id) ? run : null))
      setPlanFailed(false)
    } catch (err) {
      if (seq === planSeq.current) setPlanFailed(true)
      throw err
    }
  }, [])

  /** Loads everything for whoever is viewing now. Only the newest call may write to the screen. */
  const refreshAll = useCallback(async () => {
    const seq = ++refreshSeq.current
    const outdated = () => seq !== refreshSeq.current
    const { actor: ctx, horizonHours: horizon } = viewRef.current

    const loadView = async () => {
      const [d, insts, inv, reqs, trs, led, logs, rsk, alerts, settings] = await Promise.all([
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
      setLoadedActor(ctx)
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
      setRisks({ data: rsk, hours: horizon })
      setDonorAlerts(alerts)
      setNetworkSettings(settings)
    }

    const [view, plan, status] = await Promise.allSettled([
      loadView(),
      ctx.role === 'NETWORK_ADMIN' ? loadPlan(ctx) : Promise.resolve(),
      api.health(ctx),
    ])
    if (outdated()) return
    setHealth(status.status === 'fulfilled' ? status.value : null)
    const failed = view.status === 'rejected' ? view : plan.status === 'rejected' ? plan : null
    setLoadError(failed && errorText(failed.reason))
    if (!failed) setErrorMsg(null)
  }, [loadPlan])

  useEffect(() => {
    viewRef.current = { actor, horizonHours }
    void refreshAll()
  }, [actor, horizonHours, refreshAll])

  const retry = async () => {
    await refreshAll()
    // The button is gone if it worked.
    restoreFocus(() => headingRef.current)
  }

  const changeActor = (next: ActorContext) => {
    setActor(next)
    // The page opens afresh for the new viewer, without the filter or form that a link asked for.
    setStockGroup('')
    setNewRequest(false)
    // These describe the previous viewer's page.
    setLoadError(null)
    setErrorMsg(null)
    setNoticeMsg(null)
  }

  /** An action can finish after its team has been swapped for another. That team must not see its data. */
  const isViewing = (who: ActorContext) => viewRef.current.actor === who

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
  const showNewRun = (run: OptimizationRunPayload, who: ActorContext) => {
    planSeq.current++
    setLatestRun(run)
    setPlanFailed(false)
    setBrowsedRun(null)
    setDisruption(null)
    if (!isViewing(who)) return
    // Update the list at once, whether or not the reload that follows succeeds. The API has
    // already replaced the proposals that nobody approved, and it answers with the whole network's plan.
    setTransfers((current) => {
      const added = run.transfers.filter((t) => isOwnTransfer(t, who))
      return [
        ...current
          .filter((t) => !added.some((a) => a.id === t.id))
          .map((t): TransferItem => (t.status === 'RECOMMENDED' ? { ...t, status: 'EXPIRED' } : t)),
        ...added,
      ]
    })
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
      showNewRun(run, actor)
      await refreshAll()
      const { fulfilled, requested } = run.totals
      notify(
        isViewing(actor)
          ? `Transfer plan ready: ${fulfilled} of ${requested} requested units matched.`
          : 'The network admin’s new transfer plan is ready.',
      )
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
      const sos = 'run' in res
      const name = sos ? `SOS request #${res.request.id}` : `Request #${res.id}`
      if (sos) showNewRun(res.run, actor)
      if (!isViewing(actor)) {
        const facility = networkRoster.find((i) => i.id === payload.institution_id)?.name ?? `facility #${payload.institution_id}`
        notify(`${name} created for ${facility}.`)
      } else if (sos) {
        openPage('overview')
        notify(`${name} created. ${sosOutcome(res.run, actor)}`)
      } else {
        notify(`${name} created.`)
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
      showNewRun(res.after_run, actor)
      if (params.type === 'TRAFFIC') setTrafficRunId(res.after_run.id)
      await refreshAll()
      setDisruption(res)
      const { fulfilled, requested } = res.after_run.totals
      notify(`Disruption simulated.${isViewing(actor) ? ` The new plan matches ${fulfilled} of ${requested} units.` : ''}`)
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
  const isAdmin = actor.role === 'NETWORK_ADMIN'
  /** Until the new viewer's data has loaded, everything below still belongs to the previous one. */
  const ready = dashboard != null && loadedActor === actor
  // A saved plan keeps the statuses it started with, so its transfers always come from the live list.
  const inRun = (runId: string) => transfers.filter((t) => t.run_id === runId)
  const adminRun = browsedRun ?? latestRun
  // The API keeps whole plans for the admin. A facility's plan is its own part of the newest one that
  // involves it, then the transfers of earlier plans that are still to be sent or received.
  const ownNewest = transfers.reduce<TransferItem | null>((newest, t) => (newest && newest.id > t.id ? newest : t), null)
  const ownCurrent = ownNewest
    ? [
        // The API marks a proposal as expired when a newer plan replaces it.
        ...inRun(ownNewest.run_id).filter((t) => t.status !== 'EXPIRED'),
        ...transfers.filter((t) => t.run_id !== ownNewest.run_id && LIVE_TRANSFER.has(t.status)),
      ]
    : []
  const ownRun: PlanView | null = ownNewest && ownCurrent.length > 0 ? { id: ownNewest.run_id, transfers: ownCurrent } : null
  const plan: PlanView | null = isAdmin ? (adminRun ? { ...adminRun, transfers: inRun(adminRun.id) } : null) : ownRun
  const planState = !isAdmin || adminRun !== undefined ? 'ready' : planFailed ? 'failed' : 'loading'
  const mapTransfers = plan ? plan.transfers : transfers
  const mapInstitutions = allInstitutions.filter(
    (i) => isAdmin || i.id === actor.institutionId || mapTransfers.some((t) => t.source_id === i.id || t.destination_id === i.id),
  )
  // The plan opens on its first transfer, so the map and the detail pane always agree.
  const activeTransferId = plan?.transfers.find((t) => t.id === selectedTransferId)?.id ?? plan?.transfers[0]?.id ?? null
  // The health check only says which source is set up. A plan says which one it used.
  const planSource = isAdmin ? plan?.routing_source : undefined
  const travelTimes =
    isAdmin && plan && plan.id === trafficRunId
      ? 'Simulated heavy traffic'
      : (planSource ?? health?.routing_source) === 'google_live'
        ? 'Live travel times'
        : 'Estimated travel times'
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
    projectedGaps: risks ? risks.data.projected_shortages.length : null,
    horizonHours: risks?.hours ?? horizonHours,
    planResult: !isAdmin
      ? `${plural(ownCurrent.length, 'transfer')} ${actor.role === 'HOSPITAL' ? 'for' : 'from'} you`
      : plan?.totals
        ? `${plan.totals.fulfilled}/${plan.totals.requested} units matched`
        : { ready: 'Not run yet', loading: 'Loading…', failed: 'Not available' }[planState],
    solverLabel:
      plan?.strategy && plan.solver_status
        ? `${STRATEGY_SHORT[plan.strategy]}, ${codeLabel(plan.solver_status).toLowerCase()} result`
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
      counts={
        ready
          ? {
              requests: { value: openRequests, label: 'open' },
              transfers: { value: toApprove, label: 'awaiting approval' },
            }
          : undefined
      }
      actor={actor}
      onChangeActor={changeActor}
      institutions={allInstitutions}
      health={health}
      travelTimes={travelTimes}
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

        {!ready ? (
          loadError ? (
            <div className="bm-loading" role="alert">
              <div className="grid justify-items-start gap-2">
                <strong>{health ? 'This page could not be loaded' : 'The network could not be reached'}</strong>
                <p>{loadError}</p>
                <Button onClick={() => void retry()}>Try again</Button>
              </div>
            </div>
          ) : (
            <div className="bm-loading" role="status">
              <span className="bm-spinner" aria-hidden="true" />
              <div>
                <strong>{loadedActor ? 'Changing the view' : 'Connecting to the demo network'}</strong>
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
                stock={unitsByGroup(inventory)}
                pipeline={pipelineStats}
                onNavigate={openPage}
                onOpenGroup={openStockGroup}
                plan={{
                  role: actor.role,
                  actorInstitutionId: actor.institutionId,
                  institutions: allInstitutions,
                  latestRun: plan,
                  planState,
                  onRetryPlan: () => void retry(),
                  allTransfers: transfers,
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
                tab={queueTab}
                onSelectTab={setQueueTab}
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
                risks={risks?.data ?? null}
                institutions={allInstitutions}
                loadedHours={risks?.hours ?? horizonHours}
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
          error={errorMsg ?? (ready && loadError ? `This page could not be refreshed: ${loadError}` : null)}
          notice={noticeMsg}
          onDismissError={() => (errorMsg ? setErrorMsg(null) : setLoadError(null))}
          onDismissNotice={() => setNoticeMsg(null)}
        />
      </div>
    </Layout>
  )
}
