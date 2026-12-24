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
import { parseUtc, plural } from './lib/format'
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
  SosPlan,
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

/** What the new plan does for an SOS request. Its other transfers are for other requests, so they are left out. */
const sosOutcome = ({ unmet }: SosPlan, { id, quantity_outstanding: needed }: BloodRequest) => {
  const missing = unmet.find((u) => u.request_id === id)
  const matched = needed - (missing?.unmet_units ?? missing?.quantity ?? 0)
  return matched > 0
    ? `The new plan matches ${matched} of its ${plural(needed, 'unit')}, once the transfers are approved.`
    : `The new plan found no stock for it, so ${plural(needed, 'unit')} ${needed === 1 ? 'is' : 'are'} still needed.`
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
  /** The transfer this viewer has just decided on. It stays in a facility's plan until they move on. */
  const [decidedId, setDecidedId] = useState<number | null>(null)
  const [newRequest, setNewRequest] = useState(false)
  const [stockGroup, setStockGroup] = useState<BloodGroup | ''>('')
  const [queueTab, setQueueTab] = useState<QueueTab>('queue')

  const [benchmark, setBenchmark] = useState<BenchmarkResponse | null>(null)
  const [disruption, setDisruption] = useState<DisruptionResponse | null>(null)
  /** Plans made with simulated heavy traffic since the page was opened. The API does not mark them. */
  const [trafficRunIds, setTrafficRunIds] = useState<ReadonlySet<string>>(new Set())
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
  const resetSeq = useRef(0)
  /** Goes up with each choice of an earlier plan, and with whatever closes one. */
  const browseSeq = useRef(0)
  const settingsSeq = useRef(0)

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
    setDecidedId(null)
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

  /** Each action starts without the messages of earlier ones. A success then never hides another action's error. */
  const clearMessages = () => {
    setErrorMsg(null)
    setNoticeMsg(null)
  }

  /** An action can finish after its team has been swapped for another. That team must not see its data. */
  const isViewing = (who: ActorContext) => {
    const now = viewRef.current.actor
    return now.role === who.role && now.institutionId === who.institutionId
  }

  const notify = (msg: string) => {
    if (isViewing(actor)) setNoticeMsg(msg)
  }

  const reportError = (err: unknown) =>
    setErrorMsg(isViewing(actor) ? errorText(err) : 'An action that was started before the viewer changed did not go through.')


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
    const settingsAtStart = settingsSeq.current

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
      // These may have been read before a change that was made while everything loaded.
      if (settingsAtStart === settingsSeq.current) setNetworkSettings(settings)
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
    setDecidedId(null)
    // These describe the previous viewer's page.
    setLoadError(null)
    clearMessages()
  }

  /** A change that is refused because the record has moved on means that the page is out of date. */
  const refused = async (err: unknown) => {
    if (err instanceof ApiError && (err.status === 409 || err.status === 404)) await refreshAll()
    reportError(err)
  }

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
  const showNewRun = (run: OptimizationRunPayload | SosPlan, who: ActorContext) => {
    planSeq.current++
    browseSeq.current++
    // A hospital only gets its own part of the plan. The admin's page loads the rest.
    setLatestRun('totals' in run ? run : undefined)
    setPlanFailed(false)
    setBrowsedRun(null)
    setDecidedId(null)
    setDisruption(null)
    if (!isViewing(who)) return
    // Update the list at once, whether or not the reload that follows succeeds. The API has
    // already replaced the proposals that nobody approved.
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
    clearMessages()
    setResetting(true)
    try {
      await api.resetDemo(actor, 42)
      setDisruption(null)
      planSeq.current++
      browseSeq.current++
      resetSeq.current++
      setLatestRun(null)
      setBrowsedRun(null)
      setOptHistory([])
      // Their data went with the reset: the comparison's CSV is deleted, and the twin used the old stock.
      setBenchmark(null)
      setTwin(null)
      setSelectedTransferId(null)
      setDecidedId(null)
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
    clearMessages()
    setRunningOpt(true)
    try {
      const run = await api.runOptimization(actor, params)
      showNewRun(run, actor)
      await refreshAll()
      const { fulfilled, requested } = run.totals
      if (isViewing(actor)) notify(`Transfer plan ready: ${fulfilled} of ${requested} requested units matched.`)
      else setNoticeMsg('The network admin’s new transfer plan is ready.')
    } catch (err) {
      await refused(err)
    } finally {
      setRunningOpt(false)
    }
  }

  /** Makes one change, loads the page again and says what happened. */
  const change = async <R,>(action: () => Promise<R>, done: (result: R) => string): Promise<R> => {
    clearMessages()
    try {
      const result = await action()
      await refreshAll()
      notify(done(result))
      return result
    } catch (err) {
      await refused(err)
      throw err
    }
  }
  /** For callers with nothing to keep open: change() has already shown the error. */
  const reported = () => undefined

  const handleUpdateDonorAlert = async (id: number, status: 'RESOLVED' | 'CANCELLED') => {
    await change(
      () => api.updateDonorAlert(actor, id, status),
      () => (status === 'RESOLVED' ? 'Donor alert marked as covered by donors.' : 'Donor alert cancelled.'),
    ).catch(reported)
  }

  const handleUpdateSettings = async (payload: Partial<Omit<NetworkSettings, 'storage_backend'>>) => {
    clearMessages()
    settingsSeq.current++
    try {
      const updated = await api.updateNetworkSettings(actor, payload)
      settingsSeq.current++
      setNetworkSettings(updated)
      if (payload.shadow_mode !== undefined) {
        notify(updated.shadow_mode ? 'Shadow mode on: plans are recorded but cannot be approved.' : 'Shadow mode off: approvals re-enabled.')
      } else if (payload.traffic_multiplier !== undefined) {
        notify(`Traffic multiplier set to ×${updated.traffic_multiplier}. Re-run the plan to use new travel times.`)
      }
      await refreshLogs()
    } catch (err) {
      await refused(err)
    }
  }

  /**
   * A simulation can take a minute. If the demo data was reset meanwhile, its result describes stock
   * that is gone, or the API refuses to save it. Say so instead of showing either.
   */
  const runSimulation = async <R,>(name: string, simulate: () => Promise<R>, show: (result: R) => Promise<void> | void) => {
    clearMessages()
    const resets = resetSeq.current
    const outdated = () => resets !== resetSeq.current
    const discard = () => notify(`The demo data was reset during the ${name}, so its result is not shown. Run it again to use the new data.`)
    try {
      const result = await simulate()
      if (outdated()) discard()
      else await show(result)
    } catch (err) {
      if (outdated()) discard()
      else await refused(err)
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
    await runSimulation('digital twin run', () => api.runTwin(actor, params), async (res) => {
      setTwin(res)
      notify(`Digital twin finished: ${res.scenario_description}`)
      await refreshLogs()
    })
    setRunningTwin(false)
  }

  const handleInventoryFeed = async (institutionId: number, csv: string): Promise<InventoryFeedResult> => {
    return change(
      () => api.inventoryFeed(actor, { institution_id: institutionId, csv }),
      (res) => `Stock synced: ${res.created} added, ${res.updated} updated, ${res.rejected.length} rejected.`,
    )
  }

  const handleSelectRunId = async (runId: string) => {
    clearMessages()
    const seq = ++browseSeq.current
    if (runId === latestRun?.id) {
      setBrowsedRun(null)
      return
    }
    try {
      const run = await api.getOptimizationRun(actor, runId)
      if (seq === browseSeq.current) setBrowsedRun(run)
    } catch (err) {
      if (seq === browseSeq.current) await refused(err)
    }
  }

  const handleApproveTransfer = async (id: number, settlement: Settlement) => {
    setDecidedId(id)
    await change(() => api.approveTransfer(actor, id, settlement), () => `Transfer #${id} approved ${settlement === 'FEE' ? 'with a fee' : 'as credit'}.`).catch(reported)
  }

  const handleRejectTransfer = async (id: number, reason?: string) => {
    setDecidedId(id)
    await change(() => api.rejectTransfer(actor, id, reason), () => `Transfer #${id} rejected.`).catch(reported)
  }

  const handleCancelTransfer = async (id: number, reason?: string) => {
    await change(() => api.cancelTransfer(actor, id, reason), () => `Transfer #${id} cancelled.`).catch(reported)
  }

  const handleDispatchTransfer = async (id: number) => {
    await change(
      () => api.dispatchTransfer(actor, id, { cold_chain_ok: true, packaging_ok: true, documents_ok: true }),
      () => `Transfer #${id} dispatched.`,
    ).catch(reported)
  }

  const handleReceiveTransfer = async (id: number) => {
    await change(
      () => api.receiveTransfer(actor, id, { visual_inspection_ok: true, temp_ok: true, documents_ok: true }),
      ({ units_unusable: lost, request_ids: ids }) => {
        if (!lost) return `Transfer #${id} received and inventory updated.`
        const inTime = requests.some((r) => ids.includes(r.id) && parseUtc(r.required_by).getTime() > Date.now())
        return `Transfer #${id} received, but ${plural(lost, 'unit')} cannot be used for this request. Check ${lost === 1 ? 'its' : 'their'} release status and expiry. ${
          inTime ? 'The request stays open.' : 'The deadline has passed, so create a new request if you still need blood.'
        }`
      },
    ).catch(reported)
  }

  const handleCreateBatch = async (payload: {
    institution_id: number
    component: ComponentType
    blood_group: BloodGroup
    quantity: number
    screening_status: ScreeningStatus
  }) => {
    await change(() => api.createInventory(actor, payload), () => 'Stock batch added to the demo data.')
  }

  const handlePatchBatch = async (
    batchId: number,
    payload: { screening_status?: ScreeningStatus; quantity_available?: number },
  ) => {
    await change(() => api.patchInventory(actor, batchId, payload), () => `Batch #${batchId} updated.`).catch(reported)
  }

  const isPlanned = (requestId: number, moves: TransferItem[]) =>
    moves.some((t) => LIVE_TRANSFER.has(t.status) && t.request_ids.includes(requestId))

  /**
   * The API saves an SOS request before it plans for it, so the request can exist although the call failed.
   * The deadline tells it from a colleague's request for the same units: the form sends it to the millisecond.
   */
  const findSavedSos = async (sent: { institution_id: number; component: ComponentType; blood_group: BloodGroup; quantity: number; required_by: string }) => {
    const [all, moves] = await Promise.all([api.requests(actor), api.transfers(actor)])
    const request = all.find(
      (r) =>
        r.is_sos &&
        r.institution_id === sent.institution_id &&
        r.component === sent.component &&
        r.blood_group === sent.blood_group &&
        r.quantity_requested === sent.quantity &&
        parseUtc(r.required_by).getTime() === parseUtc(sent.required_by).getTime(),
    )
    return request && { id: request.id, planned: isPlanned(request.id, moves) }
  }

  const sosFailed = async (err: unknown, sent: Parameters<typeof findSavedSos>[0], facility: string) => {
    // Any other refusal comes before the request is saved.
    const maybeSaved = !(err instanceof ApiError) || err.status === 409 || err.status >= 500
    const saved = maybeSaved ? await findSavedSos(sent).catch(() => null) : undefined
    await refreshAll()
    if (saved === undefined) {
      reportError(err)
    } else if (saved === null) {
      setErrorMsg(`The network did not answer, so the SOS for ${facility} may or may not be saved. Check the request list before you send it again.`)
    } else {
      sosSaved(saved.id, saved.planned, facility)
    }
  }

  const sosSaved = (id: number, planned: boolean, facility: string) => {
    if (isViewing(actor) && currentTab.current === 'requests') openPage('overview')
    const name = `SOS request #${id} for ${facility}`
    if (planned) setNoticeMsg(`${name} is saved, and a transfer plan includes units for it.`)
    else
      setErrorMsg(
        `${name} is saved, but no transfer is planned for it. Do not send it again. ${
          actor.role === 'NETWORK_ADMIN' ? 'Choose “Find transfer plan” to plan it.' : 'Ask the network admin to find a transfer plan.'
        }`,
      )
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
    clearMessages()
    const facility = networkRoster.find((i) => i.id === payload.institution_id)?.name ?? `facility #${payload.institution_id}`
    try {
      const res = await api.createRequest(actor, payload)
      const sos = 'run' in res
      const plan = sos ? res.run : null
      const name = sos ? `SOS request #${res.request.id}` : `Request #${res.id}`
      if (plan) showNewRun(plan, actor)
      if (sos && !plan) {
        // Another plan may include the request already, or this one was saved but its answer was lost.
        const moves = await api.transfers(actor).catch(() => [])
        sosSaved(res.request.id, isPlanned(res.request.id, moves), facility)
      } else if (!isViewing(actor)) {
        setNoticeMsg(`${name} created for ${facility}.`)
      } else if (sos && plan) {
        if (currentTab.current === 'requests') openPage('overview')
        notify(`${name} created. ${sosOutcome(plan, res.request)}`)
      } else {
        notify(`${name} created.`)
      }
      await refreshAll()
    } catch (err) {
      if (payload.is_sos) await sosFailed(err, payload, facility)
      else await refused(err)
    }
  }

  const handleRunDisruption = async (params: {
    type: 'BANK_DOWN' | 'TRAFFIC' | 'ROUTE_BLOCKED'
    institution_id?: number
    from_id?: number
    to_id?: number
    traffic_multiplier?: number
  }) => {
    clearMessages()
    setRunningDisruption(true)
    try {
      const res = await api.runDisruption(actor, params)
      showNewRun(res.after_run, actor)
      if (params.type === 'TRAFFIC') setTrafficRunIds((ids) => new Set(ids).add(res.after_run.id))
      setDisruption(res)
      await refreshAll()
      const { fulfilled, requested } = res.after_run.totals
      if (isViewing(actor)) notify(`Disruption simulated. The new plan matches ${fulfilled} of ${requested} units.`)
      else setNoticeMsg('Disruption simulated.')
    } catch (err) {
      await refused(err)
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
    await runSimulation('scenario comparison', () => api.runBenchmark(actor, params), (res) => {
      setBenchmark(res)
      notify('Scenario comparison is ready.')
    })
    setRunningBenchmark(false)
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

  const isAdmin = actor.role === 'NETWORK_ADMIN'
  /** Everything on the shelf that is in date. The API's totals leave out what screening has not cleared. */
  const inStock = (at?: number) =>
    inventory
      .filter((b) => b.hours_to_expiry > 0 && (at === undefined || b.institution_id === at))
      .reduce((sum, b) => sum + b.quantity_total, 0)
  // A facility's team only gets its own row, so the names of other sites come from the last full list.
  const allInstitutions = (
    networkRoster.length > 0 ? networkRoster.map((r) => institutions.find((i) => i.id === r.id) ?? r) : institutions
  ).map((i) => (isAdmin || i.id === actor.institutionId ? { ...i, total_units: inStock(i.id) } : i))
  /** Until the new viewer's data has loaded, everything below still belongs to the previous one. */
  const ready = dashboard != null && loadedActor === actor
  // A saved plan keeps the statuses it started with, so the live list has the last word on its transfers.
  const withLiveStatus = (run: OptimizationRunPayload) => run.transfers.map((t) => transfers.find((l) => l.id === t.id && l.run_id === t.run_id) ?? t)
  const adminRun = browsedRun ?? latestRun
  // The API keeps whole plans for the admin. A facility's plan is what it still has to approve, send or
  // receive: its transfers in the newest plan that involves it, then those of earlier plans.
  const ownLive = transfers.filter((t) => LIVE_TRANSFER.has(t.status))
  // A transfer they have just rejected stays too, so that another one's buttons do not take its place.
  const ownShown = transfers.filter((t) => ownLive.includes(t) || (t.id === decidedId && t.status !== 'EXPIRED'))
  const ownNewest = ownShown.reduce<TransferItem | null>((newest, t) => (newest && newest.id > t.id ? newest : t), null)
  const ownRun: PlanView | null = ownNewest && {
    id: ownNewest.run_id,
    transfers: [
      ...ownShown.filter((t) => t.run_id === ownNewest.run_id),
      ...ownShown.filter((t) => t.run_id !== ownNewest.run_id),
    ],
  }
  const plan: PlanView | null = isAdmin ? (adminRun ? { ...adminRun, transfers: withLiveStatus(adminRun) } : null) : ownRun
  const planState = !isAdmin || adminRun !== undefined ? 'ready' : planFailed ? 'failed' : 'loading'
  const mapTransfers = plan ? plan.transfers : transfers
  const mapInstitutions = allInstitutions.filter(
    (i) => isAdmin || i.id === actor.institutionId || mapTransfers.some((t) => t.source_id === i.id || t.destination_id === i.id),
  )
  // The plan opens on its first transfer, so the map and the detail pane always agree.
  const activeTransferId = plan?.transfers.find((t) => t.id === selectedTransferId)?.id ?? plan?.transfers[0]?.id ?? null
  // The health check only says which source is set up. A plan and its transfers say which one they used.
  const planSource = (isAdmin ? plan?.routing_source : ownNewest?.routing_source) || undefined
  const travelTimes =
    isAdmin && plan && trafficRunIds.has(plan.id)
      ? 'Simulated heavy traffic'
      : (planSource ?? health?.routing_source) === 'google_live'
        ? 'Live travel times'
        : 'Estimated travel times'
  // The dashboard counts a closed site's stock as free to share. Its own row does not, and nor does the planner.
  const freeToShare = isAdmin ? undefined : institutions.find((i) => i.id === actor.institutionId)?.transferable_units
  const openRequests = requests.filter((r) => r.quantity_outstanding > 0).length
  const toApprove = transfers.filter((t) => t.status === 'RECOMMENDED').length
  const pipelineStats = {
    stockUnits: inStock(),
    projectedGaps: risks ? risks.data.projected_shortages.length : null,
    horizonHours: risks?.hours ?? horizonHours,
    planResult: !isAdmin
      ? `${plural(ownLive.length, 'transfer')} ${actor.role === 'HOSPITAL' ? 'for' : 'from'} you`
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
                inStock={inStock()}
                expiringSoon={dashboard.near_expiry_units}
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
                // Someone else may have made a newer plan since.
                disruption={disruption && latestRun && latestRun.id !== disruption.after_run.id ? null : disruption}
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
