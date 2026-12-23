import { useRef, useState, type ReactNode } from 'react'
import { AlertTriangle, ArrowRight, Check, Play, X } from 'lucide-react'
import {
  COMPAT_LABEL,
  STRATEGY_LABEL,
  STRATEGY_SHORT,
  TRANSFER_LABEL,
  TRANSFER_TONE,
  URGENCIES,
  URGENCY_LABEL,
  checkLabel,
  rejectionLabel,
  unmetReason,
} from '../lib/labels'
import { restoreFocus } from '../lib/dom'
import { dateTime, inr, minutes, plural, remaining } from '../lib/format'
import type {
  CompatMode,
  InstitutionSummary,
  OptimizationHistoryItem,
  OptimizationRunPayload,
  PlanView,
  Role,
  Settlement,
  Strategy,
  TransferItem,
} from '../types/api'
import { Badge, DemoBadge } from './ui/Badge'
import { BloodUnits } from './ui/BloodGroupTag'
import { Button } from './ui/Button'
import { Select } from './ui/Field'
import { Meter } from './ui/Meter'
import { EmptyState, Panel } from './ui/Panel'

interface OptimizationHighlightProps {
  role: Role
  /** The viewer's facility. A blood bank may only approve transfers leaving its own site. */
  actorInstitutionId?: number
  institutions: InstitutionSummary[]
  /** Has totals only for the network admin. A facility sees its own part of the plan. */
  latestRun: PlanView | null
  /** Whether a missing plan means that there is none, or that it is not known yet. */
  planState?: 'ready' | 'loading' | 'failed'
  onRetryPlan?: () => void
  /** Every transfer the viewer can see, to find the others that supply the same request. */
  allTransfers?: TransferItem[]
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
  /** The network map, shown between the transfer list and the selected transfer. */
  map?: ReactNode
  /** Shadow mode: plans are recorded but the API refuses approvals. */
  approvalsPaused?: boolean
}

const hasTotals = (run: PlanView): run is OptimizationRunPayload => run.totals !== undefined

export function OptimizationHighlight({
  role,
  actorInstitutionId,
  institutions,
  latestRun,
  planState = 'ready',
  onRetryPlan,
  allTransfers = latestRun?.transfers ?? [],
  history,
  running,
  onRunOptimization,
  onSelectRunId,
  onApproveTransfer,
  onRejectTransfer,
  selectedTransferId,
  onSelectTransferId,
  map,
  approvalsPaused = false,
}: OptimizationHighlightProps) {
  const [strategy, setStrategy] = useState<Strategy>('MIN_COST_FLOW')
  const [compatMode, setCompatMode] = useState<CompatMode>('COMPATIBLE')
  const [timeBudget, setTimeBudget] = useState(2)

  const gridRef = useRef<HTMLDivElement>(null)

  const isAdmin = role === 'NETWORK_ADMIN'
  const instName = (id: number) => institutions.find((i) => i.id === id)?.name ?? `Facility #${id}`

  const controls = isAdmin && (
    <>
      <Select
        auto
        aria-label="Optimization Strategy"
        value={strategy}
        onValue={(v) => setStrategy(v as Strategy)}
        options={(Object.keys(STRATEGY_LABEL) as Strategy[]).map((s) => ({ value: s, label: STRATEGY_LABEL[s] }))}
      />
      <Select
        auto
        aria-label="Compatibility Mode"
        value={compatMode}
        onValue={(v) => setCompatMode(v as CompatMode)}
        options={(Object.keys(COMPAT_LABEL) as CompatMode[]).map((c) => ({ value: c, label: COMPAT_LABEL[c] }))}
      />
      <Select
        auto
        aria-label="Time Budget"
        value={timeBudget}
        onValue={(v) => setTimeBudget(Number(v))}
        options={[2, 5, 10].map((s) => ({ value: s, label: `Up to ${s} s` }))}
      />
      <Button
        variant="primary"
        icon={<Play size={14} aria-hidden="true" />}
        disabled={running}
        onClick={() => onRunOptimization({ strategy, compat_mode: compatMode, time_budget_s: timeBudget })}
      >
        {running ? 'Finding a plan…' : 'Find transfer plan'}
      </Button>
    </>
  )

  const transfers = latestRun?.transfers ?? []
  const unmet = latestRun?.unmet ?? []
  const selected = transfers.find((t) => t.id === selectedTransferId) ?? transfers[0] ?? null
  const canReview = (t: TransferItem) =>
    isAdmin || (role === 'BLOOD_BANK' && (actorInstitutionId == null || t.source_id === actorInstitutionId))
  const waiting = transfers.filter((t) => t.status === 'RECOMMENDED')
  const toReview = waiting.filter(canReview)
  const next = selected && toReview.find((t) => t.id !== selected.id)

  const openNext = (id: number) => {
    onSelectTransferId(id)
    // The pressed button goes with the old transfer. Focus the new one, not its approve button.
    restoreFocus(() => gridRef.current?.querySelector('.bm-detail'))
  }

  return (
    <Panel
      title="Recommended transfer plan"
      tags={<DemoBadge />}
      note="Weighs stock, expiry, travel time, blood group compatibility and each facility’s reserve."
      actions={controls}
      ruled
      flush
      className="bm-plan"
    >
      {!latestRun ? (
        <div className="bm-plan-empty">
          {map}
          {planState === 'loading' ? (
            <p role="status" className="flex min-h-[200px] items-center justify-center gap-3 text-ink-2">
              <span className="bm-spinner" aria-hidden="true" />
              Loading the plan…
            </p>
          ) : planState === 'failed' ? (
            <EmptyState title="The plan could not be loaded" action={onRetryPlan && <Button onClick={onRetryPlan}>Try again</Button>}>
              There may be a plan that is not shown here.
            </EmptyState>
          ) : isAdmin ? (
            <EmptyState title="No transfer plan yet">
              Run the planner to match open requests with stock across the network. Nothing moves until staff approve it.
            </EmptyState>
          ) : (
            <EmptyState title="No current transfers for your facility">
              Transfers appear here when a network plan {role === 'HOSPITAL' ? 'brings units to' : 'sends units from'} your
              facility.
            </EmptyState>
          )}
        </div>
      ) : (
        <>
          {hasTotals(latestRun) && <PlanSummary run={latestRun} history={history} onSelectRunId={onSelectRunId} />}

          {transfers.length === 0 ? (
            <div className="bm-plan-empty">
              {map}
              <EmptyState title="This plan moves nothing">
                Demand may already be met locally, or reserves and expiry dates rule out every route.
              </EmptyState>
            </div>
          ) : (
            <div ref={gridRef} className="bm-plan-grid">
              <div className="bm-plan-list">
                <h3>
                  {toReview.length > 0
                    ? `${plural(toReview.length, 'transfer')} to review`
                    : waiting.length > 0
                      ? `${plural(waiting.length, 'transfer')} awaiting approval`
                      : plural(transfers.length, 'transfer')}
                </h3>
                <ul>
                  {transfers.map((t) => (
                    <li key={t.id}>
                      <button type="button" aria-pressed={t.id === selected?.id} onClick={() => onSelectTransferId(t.id)}>
                        <span className="flex items-center justify-between gap-2">
                          <BloodUnits group={t.blood_group} component={t.component} units={t.quantity} />
                          {t.status === 'RECOMMENDED' ? (
                            <span className="bm-num text-ink-3">{minutes(t.eta_minutes)}</span>
                          ) : (
                            <Badge tone={TRANSFER_TONE[t.status]}>{TRANSFER_LABEL[t.status]}</Badge>
                          )}
                        </span>
                        <span className="bm-plan-route">
                          {instName(t.source_id)} <ArrowRight size={13} aria-label="to" /> {instName(t.destination_id)}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>

              {map}

              {selected && (
                <TransferDetail
                  key={selected.id}
                  transfer={selected}
                  instName={instName}
                  coSuppliers={allTransfers
                    .filter(
                      (t) =>
                        t.id !== selected.id &&
                        t.run_id === selected.run_id &&
                        t.request_ids.some((id) => selected.request_ids.includes(id)),
                    )
                    .map((t) => t.source_id)}
                  // A blood bank's own list does not say which other sites supply the same request.
                  showOthers={role !== 'BLOOD_BANK'}
                  canReview={canReview(selected)}
                  approvalsPaused={approvalsPaused}
                  onApprove={onApproveTransfer}
                  onReject={onRejectTransfer}
                  onNext={next ? () => openNext(next.id) : undefined}
                />
              )}
            </div>
          )}

          {unmet.length > 0 && (
            <div className="bm-plan-unmet">
              <h3>
                <AlertTriangle size={16} aria-hidden="true" />
                Still needed: ask donors or an outside supplier
              </h3>
              <ul>
                {unmet.map((u, idx) => (
                  <li key={`${u.request_id}-${idx}`}>
                    {u.blood_group && u.component ? (
                      <BloodUnits group={u.blood_group} component={u.component} units={u.unmet_units ?? u.quantity ?? 0} />
                    ) : (
                      <strong>{plural(u.unmet_units ?? u.quantity ?? 0, 'unit')}</strong>
                    )}
                    <span>
                      Request #{u.request_id}
                      {u.institution_id ? `, ${instName(u.institution_id)}` : ''}
                      {u.reason && <span className="block text-ink-2">{unmetReason(u.reason)}</span>}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </Panel>
  )
}

function PlanSummary({
  run,
  history,
  onSelectRunId,
}: {
  run: OptimizationRunPayload
  history: OptimizationHistoryItem[]
  onSelectRunId: (runId: string) => void
}) {
  const { requested, fulfilled, unmet, by_urgency } = run.totals
  // A run opened from outside the last ten is still the one on screen, so keep it in the list.
  const known = history.some((h) => h.id === run.id)
  const options = [
    ...(known ? [] : [{ value: run.id, label: `${STRATEGY_SHORT[run.strategy]}, ${fulfilled} of ${requested} units` }]),
    ...history.map((h) => ({
      value: h.id,
      label: `${STRATEGY_SHORT[h.strategy]}, ${h.totals.fulfilled} of ${h.totals.requested} units${h.compat_mode === 'STRICT' ? ', exact groups' : ''}, ${dateTime(h.created_at, true)}`,
    })),
  ]
  return (
    <div className="bm-plan-summary">
      <div className="bm-plan-matched">
        <p>
          <strong>{fulfilled}</strong> of {requested} units matched
          {unmet > 0 && <span className="text-critical">, {unmet} still needed</span>}
        </p>
        <Meter value={fulfilled} max={requested} label="Units matched" />
      </div>

      <dl className="bm-plan-urgency">
        {URGENCIES.map((u) => {
          const item = by_urgency?.[u]
          if (!item) return null
          const short = item.fulfilled < item.requested
          return (
            <div key={u}>
              <dt>{URGENCY_LABEL[u]}</dt>
              <dd className={short && u === 'CRITICAL' ? 'text-critical' : ''}>
                {item.fulfilled} of {item.requested}
              </dd>
              <Meter
                value={item.fulfilled}
                max={item.requested}
                label={`${URGENCY_LABEL[u]} units matched`}
                tone={short ? (u === 'CRITICAL' ? 'critical' : 'warn') : undefined}
              />
            </div>
          )
        })}
      </dl>

      <div className="bm-plan-meta">
        <span>
          <Badge tone={run.solver_status === 'OPTIMAL' ? 'ok' : run.solver_status === 'FEASIBLE' ? 'warn' : 'critical'}>
            <span className="bm-constant">{run.solver_status}</span>
          </Badge>{' '}
          <span className="bm-num text-ink-2">in {run.runtime_ms.toFixed(0)} ms</span>
        </span>
        <span className="text-ink-2">
          {STRATEGY_SHORT[run.strategy]}, {COMPAT_LABEL[run.compat_mode].toLowerCase()}
        </span>
      </div>

      <Select auto aria-label="Select Optimization Run" title="Previous plans" value={run.id} onValue={onSelectRunId} options={options} />
    </div>
  )
}

function TransferDetail({
  transfer: t,
  instName,
  coSuppliers,
  showOthers,
  canReview,
  approvalsPaused,
  onApprove,
  onReject,
  onNext,
}: {
  transfer: TransferItem
  instName: (id: number) => string
  /** Facilities that this plan also uses for the same request. */
  coSuppliers: number[]
  /** Whether `coSuppliers` is complete enough to say why other facilities were left out. */
  showOthers: boolean
  canReview: boolean
  approvalsPaused: boolean
  onApprove: (id: number, settlement: Settlement) => Promise<void>
  onReject: (id: number) => Promise<void>
  onNext?: () => void
}) {
  const [busy, setBusy] = useState(false)
  const articleRef = useRef<HTMLElement>(null)
  const nextRef = useRef<HTMLButtonElement>(null)
  const run = async (action: () => Promise<void>) => {
    setBusy(true)
    try {
      await action()
    } finally {
      setBusy(false)
      restoreFocus(() => nextRef.current, () => articleRef.current)
    }
  }

  const failed = t.checks.filter((c) => !c.passed)
  const ruledOut = new Map<string, string[]>()
  // The API also lists the receiving facility, and gives a reason against sites that do supply this request.
  const others = t.alternatives_rejected.filter((a) => a.source_id !== t.destination_id)
  for (const alt of others) {
    const reason = coSuppliers.includes(alt.source_id) ? 'Also chosen by this plan for the same request' : rejectionLabel(alt.reason)
    ruledOut.set(reason, [...(ruledOut.get(reason) ?? []), instName(alt.source_id)])
  }
  const reviewing = t.status === 'RECOMMENDED'

  return (
    <article ref={articleRef} tabIndex={-1} className="bm-detail" aria-label={`Transfer ${t.id}`}>
      <div className="bm-detail-scroll">
        <header className="flex flex-wrap items-center justify-between gap-2">
          <BloodUnits group={t.blood_group} component={t.component} units={t.quantity} />
          <Badge tone={TRANSFER_TONE[t.status]}>{TRANSFER_LABEL[t.status]}</Badge>
        </header>

        <ol className="bm-route">
          <li>{instName(t.source_id)}</li>
          <li>{instName(t.destination_id)}</li>
        </ol>

        <dl className="bm-facts bm-detail-facts">
          <div><dt>Travel time</dt><dd>{minutes(t.eta_minutes)}</dd></div>
          <div><dt>Distance</dt><dd>{t.distance_km.toFixed(1)} km</dd></div>
          <div>
            <dt>Left before expiry</dt>
            <dd className={t.expiry_margin_hours < 24 ? 'text-critical' : ''}>{remaining(t.expiry_margin_hours)}</dd>
          </div>
          <div><dt>Transport</dt><dd>{inr(t.transport_cost_inr)}</dd></div>
        </dl>

        {t.substitution && (
          <p className="bm-callout bm-callout-critical">
            <AlertTriangle size={16} aria-hidden="true" />
            <span>Not an exact blood group match. A clinician must review it before use.</span>
          </p>
        )}

        <p className="text-ink-2">{t.explanation}</p>

        {t.checks.length > 0 && (
          <details className="bm-disclosure" open={failed.length > 0}>
            <summary>
              {failed.length === 0
                ? `${t.checks.length === 1 ? 'The safety check' : `All ${t.checks.length} safety checks`} passed`
                : `${failed.length} of ${plural(t.checks.length, 'safety check')} failed`}
            </summary>
            <ul>
              {[...t.checks].sort((a, b) => Number(a.passed) - Number(b.passed)).map((c) => (
                <li key={c.name} className={c.passed ? '' : 'text-critical'}>
                  {c.passed ? <Check size={15} aria-label="Passed" className="text-ok" /> : <X size={15} aria-label="Failed" />}
                  <span>
                    {checkLabel(c.name, c.passed)}
                    <code className="bm-code block text-ink-3">{c.name}</code>
                  </span>
                </li>
              ))}
            </ul>
          </details>
        )}

        {showOthers && ruledOut.size > 0 && (
          <details className="bm-disclosure">
            <summary>{plural(others.length, 'other facility', 'other facilities')} considered</summary>
            <dl>
              {[...ruledOut].map(([reason, names]) => (
                <div key={reason}>
                  <dt>{reason} ({names.length})</dt>
                  <dd>{names.join(', ')}</dd>
                </div>
              ))}
            </dl>
          </details>
        )}
      </div>

      {reviewing && canReview && (
        <footer className="bm-detail-actions">
          {approvalsPaused && <p className="text-ink-2">Shadow mode is on, so transfers cannot be approved.</p>}
          <Button variant="primary" disabled={busy || approvalsPaused} onClick={() => run(() => onApprove(t.id, 'FEE'))}>
            Approve (Fee)
          </Button>
          <Button disabled={busy || approvalsPaused} onClick={() => run(() => onApprove(t.id, 'CREDIT'))}>
            Approve (Credit)
          </Button>
          <Button variant="danger" disabled={busy} onClick={() => run(() => onReject(t.id))}>
            Reject
          </Button>
          <p className="text-ink-3">
            Fee charges {inr(t.processing_fee_inr)} for handling. Credit records the units as owed back.
          </p>
        </footer>
      )}
      {!reviewing && canReview && onNext && (
        <footer className="bm-detail-actions">
          <Button ref={nextRef} variant="primary" onClick={onNext}>Next to review</Button>
        </footer>
      )}
    </article>
  )
}
