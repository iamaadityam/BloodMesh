import { useCallback, useEffect, useRef, useState } from 'react'
import { CircleCheck, FlaskConical, Route } from 'lucide-react'
import { api, ApiError } from './api/client'
import { CurrentPlan, WorkflowStages } from './components/CurrentPlan'
import { DigitalTwinView } from './components/DigitalTwinView'
import type { UpdateAlert } from './components/DonorCall'
import { ForecastPanel } from './components/ForecastPanel'
import { AdminHome, BankHome, HospitalHome } from './components/Homes'
import { FirstVisit, GuidePage, Steps } from './components/HowItWorks'
import { InventoryView, type BatchChange, type NewBatch } from './components/InventoryView'
import { Layout } from './components/Layout'
import { CoverCard, ReadyStock } from './components/Overview'
import { NetworkSettingsView } from './components/NetworkSettingsView'
import { PlanButton } from './components/PlanButton'
import { PlanningTabs } from './components/PlanningTabs'
import { ActivityPanel, LedgerPanel, PastTransfersPage } from './components/RecordsViews'
import { PastRequests, RequestCards, type RequestListProps } from './components/RequestCards'
import { RequestForm, type RequestPayload, type RequestStart } from './components/RequestForm'
import { RisksForecastView } from './components/RisksForecastView'
import { CompareView, DisruptionView } from './components/TestViews'
import type { TransferContext } from './components/TransferTasks'
import { Button } from './components/ui/Button'
import { EmptyState, Panel } from './components/ui/Panel'
import { Toasts } from './components/ui/Toasts'
import { restoreFocus } from './lib/dom'
import { parseUtc, plural } from './lib/format'
import { FORECAST_COMPONENTS, LIVE_TRANSFER, bloodText, refusalText } from './lib/labels'
import { PAGE_COPY, canOpen, type Page, type PlanningTab } from './lib/pages'
import { DEFAULT_OPTIONS, type PlanOptions } from './lib/plan'
import { closedReason, coverageOf, homeText, isTooLate, notPlanned, waitingFor } from './lib/tasks'
import type {
  ActorContext,
  AuditLogEntry,
  BenchmarkResponse,
  BenchmarkScenario,
  BloodRequest,
  CompatMode,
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
  Settlement,
  SosPlan,
  TransferItem,
  TwinResponse,
  TwinScenario,
} from './types/api'

/** The API gives a hospital the transfers it receives, and a blood bank the transfers it sends. */
const isOwnTransfer = (t: TransferItem, who: ActorContext) =>
  who.role === 'NETWORK_ADMIN' || (who.role === 'HOSPITAL' ? t.destination_id : t.source_id) === who.institutionId

/** What the new plan does for an emergency request, which the API calls SOS. Its other transfers are for other requests, so they are left out. */
const sosOutcome = ({ unmet }: SosPlan, { id, quantity_outstanding: needed }: BloodRequest, closed: string | null) => {
  if (closed) return `No plan can send blood there, because the facility ${closed}.`
  const missing = unmet.find((u) => u.request_id === id)
  const matched = needed - (missing?.unmet_units ?? missing?.quantity ?? 0)
  return matched > 0
    ? `The new plan matches ${matched} of its ${plural(needed, 'unit')}, once the transfers are approved.`
    : 'The new plan found no stock for it. Ask donors from the request below.'
}

const errorText = (err: unknown) => (err instanceof Error ? refusalText(err.message) : 'Unexpected error')

export default function App() {
  const [page, setPage] = useState<Page>('home')
  const [planningTab, setPlanningTab] = useState<PlanningTab>('plan')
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
  /** Used by every button that makes a plan. Set under Planning. */
  const [planOptions, setPlanOptions] = useState<PlanOptions>(DEFAULT_OPTIONS)
  /** What a link asked the next page to start with. */
  const [startExpiring, setStartExpiring] = useState(false)
  const [startMissing, setStartMissing] = useState(false)
  const [formStart, setFormStart] = useState<RequestStart | null>(null)
  const [newRequestId, setNewRequestId] = useState<number | null>(null)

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
  const currentPage = useRef(page)

  const facilityName = (id: number) => (networkRoster.length > 0 ? networkRoster : institutions).find((i) => i.id === id)?.name
  const title =
    page === 'requests' && actor.role === 'BLOOD_BANK' ? 'Requests for your site' : page !== 'home' ? PAGE_COPY[page].title : actor.role === 'NETWORK_ADMIN' ? 'Network today' : (facilityName(actor.institutionId) ?? 'Home')

  useEffect(() => {
    document.title = `${title} | BloodMesh`
  }, [title])

  useEffect(() => {
    if (!focusHeading.current) return
    focusHeading.current = false
    // The card of a new request has taken the focus already.
    if (document.activeElement?.closest('article')) return
    headingRef.current?.focus({ preventScroll: true })
  }, [page])

  /** Forgets what links asked the current page to start with. */
  const startAfresh = () => {
    setStartExpiring(false)
    setStartMissing(false)
    setFormStart(null)
    setNewRequestId(null)
  }

  const navigate = (next: Page) => {
    focusHeading.current = false
    currentPage.current = next
    startAfresh()
    setPage(next)
    window.scrollTo({ top: 0 })
  }

  /** For buttons inside a page: they disappear with it, so focus goes to the new page's heading. */
  const openPage = (next: Page) => {
    const changes = next !== currentPage.current
    navigate(next)
    focusHeading.current = changes
  }

  const openExpiring = () => {
    openPage('stock')
    setStartExpiring(true)
  }

  const openMissing = () => {
    openPage('requests')
    setStartMissing(true)
  }

  const askAgain = (r: BloodRequest, units: number) => {
    openPage('request')
    setFormStart({ institution_id: r.institution_id, component: r.component, blood_group: r.blood_group, quantity: units, required_phenotype_tags: r.required_phenotype_tags })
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
    // The page opens afresh for the new viewer, or their home page if they do not have it.
    startAfresh()
    // For a blood bank the list of its own requests is not a usual page, and most have none.
    if (!canOpen(next.role, page) || (next.role === 'BLOOD_BANK' && page === 'requests')) {
      currentPage.current = 'home'
      setPage('home')
    }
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
      setResetCount((n) => n + 1)
      await refreshAll()
      notify('The demo data is back to its starting state.')
    } catch (err) {
      reportError(err)
    } finally {
      setResetting(false)
    }
  }

  const handleRunOptimization = async () => {
    clearMessages()
    setRunningOpt(true)
    try {
      const run = await api.runOptimization(actor, planOptions)
      showNewRun(run, actor)
      await refreshAll()
      const { fulfilled, requested } = run.totals
      if (isViewing(actor)) notify(`Plan ready: ${fulfilled} of ${requested} units matched. Nothing moves until staff approve it.`)
      else setNoticeMsg('The network admin’s new plan is ready.')
    } catch (err) {
      await refused(err)
    } finally {
      setRunningOpt(false)
      // The button that asked first is another one than the button for the first plan.
      restoreFocus(() => headingRef.current)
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

  const handleUpdateDonorAlert: UpdateAlert = async (id, status) => {
    await change(
      () => api.updateDonorAlert(actor, id, status),
      () => 'The call for donors is closed. The request stays open until units arrive.',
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
        notify(updated.shadow_mode ? 'Shadow mode is on. Plans are recorded, but no transfer can be approved.' : 'Shadow mode is off. Transfers can be approved again.')
      } else if (payload.traffic_multiplier !== undefined) {
        notify(`Traffic is set to ${updated.traffic_multiplier === 1 ? 'normal' : `${updated.traffic_multiplier} times normal`}. Find a new plan to use the new travel times.`)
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
      (res) => `Stock updated: ${res.created} added, ${res.updated} changed, ${res.rejected.length} rejected.`,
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

  /** "2 units of B+ platelets to Safdarjung Hospital", for the message after an action. */
  const describe = (id: number) => {
    const t = transfers.find((x) => x.id === id)
    return t ? `${bloodText(t.quantity, t.blood_group, t.component)} to ${facilityName(t.destination_id) ?? `facility #${t.destination_id}`}` : `transfer #${id}`
  }

  const actions = {
    onApprove: async (id: number, settlement: Settlement) => {
      await change(() => api.approveTransfer(actor, id, settlement), () => `Approved: ${describe(id)}. Next: mark it as sent when it leaves.`).catch(reported)
    },
    onReject: async (id: number, reason?: string) => {
      await change(() => api.rejectTransfer(actor, id, reason), () => `Rejected: ${describe(id)}. The request stays open.`).catch(reported)
    },
    onCancel: async (id: number, reason?: string) => {
      await change(() => api.cancelTransfer(actor, id, reason), () => `Cancelled: ${describe(id)}. The units are back in free stock.`).catch(reported)
    },
    onDispatch: async (id: number) => {
      await change(
        () => api.dispatchTransfer(actor, id, { cold_chain_ok: true, packaging_ok: true, documents_ok: true }),
        () => `Marked as sent: ${describe(id)}. Next: the hospital confirms receipt.`,
      ).catch(reported)
    },
    onReceive: async (id: number) => {
      await change(
        () => api.receiveTransfer(actor, id, { visual_inspection_ok: true, temp_ok: true, documents_ok: true }),
        ({ units_unusable: lost, request_ids: ids }) => {
          if (!lost) return `Received: ${describe(id)}. The units are now in ${actor.role === 'HOSPITAL' ? 'your' : 'its'} stock.`
          const inTime = requests.some((r) => ids.includes(r.id) && parseUtc(r.required_by).getTime() > Date.now())
          return `Received, but ${plural(lost, 'unit')} cannot be used for this request. Check ${lost === 1 ? 'its' : 'their'} release status and expiry. ${
            inTime ? 'The request stays open.' : 'The deadline has passed, so ask again if you still need blood.'
          }`
        },
      ).catch(reported)
    },
  }

  const handleCreateBatch = async (payload: NewBatch) => {
    await change(() => api.createInventory(actor, payload), () => 'Batch added to your stock list.')
  }

  /** Passes a failure on, so that the form stays open with what was entered. */
  const handlePatchBatch = async (batchId: number, payload: BatchChange) => {
    await change(() => api.patchInventory(actor, batchId, payload), () => `Batch #${batchId} updated.`)
  }

  const isPlanned = (requestId: number, moves: TransferItem[]) =>
    moves.some((t) => LIVE_TRANSFER.has(t.status) && t.request_ids.includes(requestId))

  /**
   * The API saves an SOS request before it plans for it, so the request can exist although the call failed.
   * The deadline tells it from a colleague's request for the same units: the form sends it to the millisecond.
   */
  const findSavedSos = async (sent: RequestPayload) => {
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

  const sosFailed = async (err: unknown, sent: RequestPayload, facility: string) => {
    // Any other refusal comes before the request is saved.
    const maybeSaved = !(err instanceof ApiError) || err.status === 409 || err.status >= 500
    const saved = maybeSaved ? await findSavedSos(sent).catch(() => null) : undefined
    await refreshAll()
    if (saved === undefined) {
      reportError(err)
    } else if (saved === null) {
      setErrorMsg(`The network did not answer, so the emergency request for ${facility} may or may not be saved. Check ${actor.role === 'HOSPITAL' ? 'your open requests' : 'the request list'} before you send it again.`)
    } else {
      sosSaved(saved.id, saved.planned, facility)
    }
  }

  const sosSaved = (id: number, planned: boolean, facility: string) => {
    if (isViewing(actor) && currentPage.current === 'request') {
      openPage('home')
      setNewRequestId(id)
    }
    const name = `Emergency request #${id} for ${facility}`
    if (planned) setNoticeMsg(`${name} is saved, and a plan includes units for it.`)
    else
      setErrorMsg(
        `${name} is saved, but no transfer is planned for it. Do not send it again. ${
          actor.role === 'NETWORK_ADMIN' ? 'Find a new plan on the home page to include it.' : 'Ask the network admin to find a new plan.'
        }`,
      )
  }

  const handleCreateRequest = async (payload: RequestPayload) => {
    clearMessages()
    const facility = facilityName(payload.institution_id) ?? `facility #${payload.institution_id}`
    const closed = closedReason(institutions.find((i) => i.id === payload.institution_id))
    try {
      const res = await api.createRequest(actor, payload)
      const sos = 'run' in res
      const plan = sos ? res.run : null
      const saved = sos ? res.request : res
      const id = saved.id
      const name = `${sos ? 'Emergency request' : 'Request'} #${id}`
      /** Leaves the form, unless the user has gone elsewhere meanwhile. The new card then takes the focus. */
      const leaveForm = (next: Page) => {
        if (currentPage.current !== 'request') return
        openPage(next)
        setNewRequestId(id)
      }
      if (plan) showNewRun(plan, actor)
      // Show it at once, whether or not the reload that follows succeeds.
      if (isViewing(actor)) setRequests((current) => [...current.filter((r) => r.id !== id), saved])
      if (sos && !plan) {
        // Another plan may include the request already, or this one was saved but its answer was lost.
        const moves = await api.transfers(actor).catch(() => [])
        sosSaved(res.request.id, isPlanned(res.request.id, moves), facility)
      } else if (!isViewing(actor)) {
        setNoticeMsg(`${name} for ${facility} was sent.`)
      } else if (sos && plan) {
        // The admin goes on to approve what was found, or to the request that still needs a source.
        const found = plan.transfers.some((t) => t.request_ids.includes(id))
        leaveForm(actor.role === 'NETWORK_ADMIN' && !found ? 'requests' : 'home')
        notify(`Emergency request sent. ${sosOutcome(plan, res.request, closed)}`)
      } else {
        leaveForm(actor.role === 'NETWORK_ADMIN' ? 'requests' : 'home')
        notify(closed ? `Request saved. No plan can send blood there, because the facility ${closed}.` : `Request sent. Next: ${actor.role === 'NETWORK_ADMIN' ? 'find a new plan on the home page.' : 'the network admin looks for matching stock.'}`)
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
      if (isViewing(actor)) notify(`Disruption tested. The new plan matches ${fulfilled} of ${requested} units.`)
      else setNoticeMsg('The disruption test is finished.')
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
    await runSimulation('comparison', () => api.runBenchmark(actor, params), (res) => {
      setBenchmark(res)
      notify('The comparison is ready.')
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
  const shownRun = browsedRun ?? latestRun
  const plan = shownRun
    ? { ...shownRun, transfers: shownRun.transfers.map((t) => transfers.find((l) => l.id === t.id && l.run_id === t.run_id) ?? t) }
    : null
  const planState = shownRun !== undefined ? 'ready' : planFailed ? 'failed' : 'loading'
  const toApprove = transfers.filter((t) => t.status === 'RECOMMENDED').length
  const paused = networkSettings?.shadow_mode ?? false
  const byDeadline = [...requests].sort((x, y) => parseUtc(x.required_by).getTime() - parseUtc(y.required_by).getTime())
  // A new plan cannot help a facility that is closed or unlicensed.
  const reachable = byDeadline.filter((r) => !closedReason(allInstitutions.find((i) => i.id === r.institution_id)))
  const unplanned = isAdmin ? notPlanned(reachable, transfers, latestRun) : []
  const noSource = donorAlerts.filter((x) => x.units_needed > 0)
  const work: TransferContext = {
    role: actor.role,
    institutions: allInstitutions,
    transfers,
    requests,
    approvalsPaused: paused,
    trafficRuns: trafficRunIds,
    ...actions,
  }
  const list: RequestListProps = {
    role: actor.role,
    requests: byDeadline,
    transfers,
    alerts: donorAlerts,
    institutions: allInstitutions,
    latestRun: isAdmin ? latestRun : null,
    trafficRuns: trafficRunIds,
    newId: newRequestId,
    // The API lets the hospital that asked, or the admin, close a call for donors.
    onUpdateAlert: actor.role === 'BLOOD_BANK' ? undefined : handleUpdateDonorAlert,
    onAskAgain: actor.role === 'BLOOD_BANK' ? undefined : askAgain,
  }
  const expiring = dashboard?.near_expiry_units ?? 0
  const instName = (id: number) => allInstitutions.find((i) => i.id === id)?.name ?? `Facility #${id}`
  const planButton = (
    <PlanButton
      hasPlan={latestRun !== null}
      waiting={toApprove}
      running={runningOpt}
      // Also when what is proposed can no longer arrive in time: only a new plan helps then.
      solid={latestRun === null || unplanned.length > 0 || transfers.some((t) => t.status === 'RECOMMENDED' && isTooLate(t, requests))}
      onRun={handleRunOptimization}
    />
  )
  const customOptions = Object.entries(planOptions).some(([key, value]) => value !== DEFAULT_OPTIONS[key as keyof PlanOptions])
  const pageText = !ready
    ? ''
    : page === 'home'
      ? homeText(actor.role, requests, transfers, isAdmin ? latestRun : undefined, donorAlerts)
      : page === 'stock'
        ? `${plural(inStock(), 'unit')} in stock. ${expiring.toLocaleString()} cleared ${expiring === 1 ? 'unit expires' : 'units expire'} within 72 hours.`
        : PAGE_COPY[page].text
  const largestShortage = risks?.data.projected_shortages
    .filter((s) => FORECAST_COMPONENTS.includes(s.component))
    .reduce<RisksResponse['projected_shortages'][number] | undefined>((most, s) => (most && most.projected_gap_units >= s.projected_gap_units ? most : s), undefined)
  const forecast = (
    <div className="bm-stack">
      <RisksForecastView
        showExpiring={isAdmin}
        risks={risks?.data ?? null}
        institutions={allInstitutions}
        loadedHours={risks?.hours ?? horizonHours}
        horizonHours={horizonHours}
        onChangeHorizon={setHorizonHours}
      />
      <ForecastPanel actor={actor} institutions={allInstitutions} start={largestShortage} refreshKey={resetCount} />
      {!isAdmin && (
        <p>
          <button type="button" className="bm-link min-h-6 pointer-coarse:min-h-11" onClick={openExpiring}>See your expiring stock</button>
        </p>
      )}
    </div>
  )

  return (
    <Layout
      page={page}
      onSelectPage={navigate}
      waiting={ready ? waitingFor(actor.role, transfers) : 0}
      hasRequests={ready && requests.length > 0}
      actor={actor}
      onChangeActor={changeActor}
      institutions={allInstitutions}
      health={health}
      onResetDemo={handleResetDemo}
      resetting={resetting}
    >
      <div className="bm-page">
        <div className="bm-page-head">
          <div>
            <h1 ref={headingRef} tabIndex={-1}>{title}</h1>
            {pageText && <p>{pageText}</p>}
          </div>
          {ready && page === 'home' && actor.role !== 'BLOOD_BANK' && (
            <div className="bm-page-actions">
              {isAdmin ? (
                planButton
              ) : (
                <Button variant={waitingFor(actor.role, transfers) > 0 ? 'secondary' : 'primary'} onClick={() => openPage('request')}>
                  Request blood
                </Button>
              )}
              {isAdmin && customOptions && <p className="text-[13px] text-ink-2">Uses the options set under Planning.</p>}
            </div>
          )}
          {ready && page === 'requests' && isAdmin && (
            <div className="bm-page-actions">
              <Button variant="primary" onClick={() => openPage('request')}>New request</Button>
            </div>
          )}
        </div>

        {paused && (
          <p className="bm-callout bm-callout-info mb-5" role="status">
            <FlaskConical size={16} aria-hidden="true" />
            <span>
              {isAdmin
                ? 'Shadow mode is on. Plans are recorded for comparison, but no transfer can be approved.'
                : actor.role === 'BLOOD_BANK'
                  ? 'The network admin has paused approvals. You can look at transfers and reject them, but not approve them.'
                  : 'The network admin has paused approvals, so new transfers have to wait.'}
            </span>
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
            <div className="bm-stack">
              <div className="bm-loading" role="status">
                <span className="bm-spinner" aria-hidden="true" />
                <div>
                  <strong>{loadedActor ? 'Changing the view' : 'Connecting to the demo network'}</strong>
                  <p>Loading facilities, stock and requests…</p>
                </div>
              </div>
              {/* The shape of the page that is coming. */}
              <div className="bm-split" aria-hidden="true">
                <div className="bm-skeleton"><i /><i /><i /><i /></div>
                <div className="bm-skeleton"><i /><i /><i /></div>
              </div>
            </div>
          )
        ) : (
          <>
            {page === 'home' && (
              <div className="bm-stack">
                <FirstVisit key={actor.role} role={actor.role} />
                <div className="bm-split">
                  <div className="bm-stack">
                    {actor.role === 'HOSPITAL' && (
                      <HospitalHome
                        facility={institutions.find((i) => i.id === actor.institutionId)}
                        work={work}
                        list={list}
                      />
                    )}
                    {actor.role === 'BLOOD_BANK' && (
                      <BankHome work={work} alerts={donorAlerts} />
                    )}
                    {isAdmin && planState === 'failed' && (
                      <div className="bm-callout bm-callout-warn bm-callout-action" role="alert">
                        <span>The newest plan could not be loaded, so some figures may be missing.</span>
                        <Button onClick={() => void retry()}>Try again</Button>
                      </div>
                    )}
                    {isAdmin && (
                      <AdminHome
                        work={work}
                        unplanned={unplanned}
                        noSource={noSource}
                        onOpenRequests={openMissing}
                        empty={
                          planState !== 'ready' ? null : (
                            <div className="bm-panel">
                              {latestRun ? (
                                <EmptyState title="No transfer is waiting for approval" icon={CircleCheck}>
                                  {latestRun.transfers.length > 0 ? 'Every proposed transfer has a decision.' : 'The current plan moves nothing.'}
                                </EmptyState>
                              ) : (
                                <EmptyState title="No transfers yet" icon={Route}>
                                  Choose Find transfers to match the open requests with stock across the network. Nothing moves
                                  until staff approve it.
                                </EmptyState>
                              )}
                            </div>
                          )
                        }
                      />
                    )}
                  </div>
                  <aside className="bm-stack" aria-label="At a glance">
                    {actor.role !== 'BLOOD_BANK' && (!isAdmin || planState === 'ready') && (
                      <CoverCard
                        cover={coverageOf(requests, transfers, donorAlerts, isAdmin ? latestRun : undefined)}
                        unplannedLabel={isAdmin && latestRun?.strategy === 'INDEPENDENT' ? 'Not in a transfer' : 'Not planned yet'}
                      />
                    )}
                    <ReadyStock
                      batches={isAdmin ? inventory.filter((b) => !closedReason(institutions.find((i) => i.id === b.institution_id))) : inventory}
                      title={isAdmin ? 'Ready across the network' : 'Ready on your shelf'}
                      note={isAdmin ? 'Cleared units, in date and not reserved, at sites that can send.' : 'Cleared units, in date and not reserved.'}
                      expiring={expiring}
                      onOpenExpiring={isAdmin ? undefined : openExpiring}
                    />
                  </aside>
                </div>
              </div>
            )}

            {page === 'request' && (
              <div className="bm-split">
                <RequestForm
                  role={actor.role}
                  actorInstitutionId={actor.institutionId}
                  institutions={allInstitutions}
                  start={formStart}
                  onSubmit={handleCreateRequest}
                  onCancel={() => openPage(isAdmin ? 'requests' : 'home')}
                />
                <aside>
                  <Panel title="What happens next">
                    <Steps role={actor.role} from={1} upright />
                  </Panel>
                </aside>
              </div>
            )}

            {page === 'requests' && (
              <div className="bm-stack">
                <RequestCards
                  {...list}
                  title="Open requests"
                  startMissing={startMissing}
                  empty={isAdmin ? 'When a hospital asks for blood, it appears here.' : 'Requests that the network admin makes for your site appear here.'}
                />
                <PastRequests {...list} />
              </div>
            )}

            {page === 'stock' && (
              <InventoryView
                role={actor.role}
                actorInstitutionId={actor.institutionId}
                institutions={allInstitutions}
                batches={inventory}
                transfers={transfers}
                onCreateBatch={handleCreateBatch}
                onPatchBatch={handlePatchBatch}
                onSubmitFile={handleInventoryFeed}
                startExpiring={startExpiring}
              />
            )}

            {page === 'planning' && (
              <div className="bm-stack">
                <PlanningTabs tab={planningTab} onSelect={setPlanningTab} />
                {planningTab === 'plan' && (
                  <>
                    <WorkflowStages
                      stats={{
                        stockUnits: inStock(),
                        shortages: risks ? risks.data.projected_shortages.length : null,
                        hours: risks?.hours ?? horizonHours,
                        plan: plan
                          ? `${plan.totals.fulfilled} of ${plan.totals.requested} units matched`
                          : { ready: 'Not made yet', loading: 'Loading…', failed: 'Not available' }[planState],
                        donorCalls: donorAlerts.length,
                        toApprove,
                      }}
                    />
                    <CurrentPlan
                      {...work}
                      run={plan}
                      planState={planState}
                      onRetryPlan={() => void retry()}
                      isEarlier={browsedRun !== null && browsedRun.id !== latestRun?.id}
                      onBackToNewest={() => {
                        browseSeq.current++
                        setBrowsedRun(null)
                        restoreFocus(() => headingRef.current)
                      }}
                      history={optHistory}
                      onSelectRunId={(id) => void handleSelectRunId(id)}
                      options={planOptions}
                      onChangeOptions={setPlanOptions}
                      planButton={planButton}
                      selectedTransferId={selectedTransferId}
                      onSelectTransferId={setSelectedTransferId}
                    />
                  </>
                )}
                {planningTab === 'forecast' && forecast}
                {planningTab === 'disruption' && (
                  <DisruptionView
                    institutions={allInstitutions}
                    // Someone else may have made a newer plan since.
                    result={disruption && latestRun && latestRun.id !== disruption.after_run.id ? null : disruption}
                    running={runningDisruption}
                    onRun={handleRunDisruption}
                  />
                )}
                {planningTab === 'twin' && (
                  <DigitalTwinView result={twin} running={runningTwin} traffic={networkSettings?.traffic_multiplier} onRun={handleRunTwin} />
                )}
                {planningTab === 'compare' && (
                  <CompareView
                    benchmark={benchmark}
                    running={runningBenchmark}
                    onRun={handleRunBenchmark}
                    onDownloadCsv={handleDownloadBenchmarkCsv}
                  />
                )}
              </div>
            )}

            {page === 'forecast' && forecast}
            {page === 'past' && <PastTransfersPage work={work} />}
            {page === 'fees' && <LedgerPanel ledger={ledger} instName={instName} />}
            {page === 'activity' && <ActivityPanel logs={auditLogs} instName={instName} ownOnly={!isAdmin} />}
            {page === 'settings' && <NetworkSettingsView settings={networkSettings} onUpdate={handleUpdateSettings} />}
            {page === 'guide' && <GuidePage role={actor.role} />}
          </>
        )}
      </div>
      {/* Outside the page: in older browsers a size container would catch what is fixed to the window. */}
      <Toasts
        error={errorMsg ?? (ready && loadError ? `This page could not be refreshed: ${loadError}` : null)}
        notice={noticeMsg}
        onDismissError={() => (errorMsg ? setErrorMsg(null) : setLoadError(null))}
        onDismissNotice={() => setNoticeMsg(null)}
      />
    </Layout>
  )
}
