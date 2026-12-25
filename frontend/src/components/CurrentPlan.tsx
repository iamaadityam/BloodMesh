import { Suspense, lazy, useRef, useState, type ReactNode } from 'react'
import { AlertTriangle, ArrowRight, ChartSpline, Droplets, Route, Truck, UserCheck, type LucideIcon } from 'lucide-react'
import { COMPAT_LABEL, STRATEGY_LABEL, STRATEGY_SHORT, TRANSFER_LABEL, TRANSFER_TONE, URGENCIES, URGENCY_LABEL, codeLabel, unmetReason } from '../lib/labels'
import { restoreFocus } from '../lib/dom'
import { dateTime, minutes, parseUtc, plural } from '../lib/format'
import type { PlanOptions } from '../lib/plan'
import type { CompatMode, OptimizationHistoryItem, OptimizationRunPayload, Strategy } from '../types/api'
import { AllocationBreakdown } from './AllocationBreakdown'
import { TransferBody, type TransferContext } from './TransferTasks'
import { AdvancedOptions } from './ui/Advanced'
import { Badge } from './ui/Badge'
import { BloodUnits } from './ui/BloodGroupTag'
import { Button } from './ui/Button'
import { Field, Select } from './ui/Field'
import { Meter } from './ui/Meter'
import { EmptyState, Panel } from './ui/Panel'

// Leaflet is large. Load it with the first map.
const NetworkMap = lazy(() => import('./NetworkMap').then((m) => ({ default: m.NetworkMap })))

const FIRST_TRANSFERS = 8

export interface WorkflowStats {
  stockUnits: number
  /** Null until the shortages have loaded. */
  shortages: number | null
  hours: number
  /** What the plan achieved, or why there is none. */
  plan: string
  donorCalls: number
  toApprove: number
}

/** The five stages from stock to approval, with today's figures. */
export function WorkflowStages({ stats: s }: { stats: WorkflowStats }) {
  const stages: Array<[string, string, LucideIcon]> = [
    ['Stock', plural(s.stockUnits, 'unit'), Droplets],
    ['Forecast', s.shortages == null ? 'Loading…' : `${plural(s.shortages, 'likely shortage')} in ${s.hours} h`, ChartSpline],
    ['Plan', s.plan, Route],
    ['Transfers and donor calls', `${plural(s.toApprove, 'proposed transfer')}, ${plural(s.donorCalls, 'donor call')}`, Truck],
    ['Staff approval', `${s.toApprove} waiting`, UserCheck],
  ]
  return (
    <ol className="bm-flow" aria-label="From stock to approval">
      {stages.map(([title, value, Icon], i) => (
        <li key={title}>
          <Icon size={19} strokeWidth={1.9} aria-hidden="true" />
          <span className="bm-flow-title">{i + 1}. {title}</span>
          <strong>{value}</strong>
        </li>
      ))}
    </ol>
  )
}

/** The network admin's plan: what it covers, each transfer on the map, and what is still missing. */
export function CurrentPlan({
  run,
  planState,
  onRetryPlan,
  isEarlier,
  onBackToNewest,
  history,
  onSelectRunId,
  options,
  onChangeOptions,
  planButton,
  selectedTransferId,
  onSelectTransferId,
  ...context
}: TransferContext & {
  run: OptimizationRunPayload | null
  /** Whether a missing plan means that there is none, or that it is not known yet. */
  planState: 'ready' | 'loading' | 'failed'
  onRetryPlan: () => void
  /** The plan on screen is not the newest one. */
  isEarlier: boolean
  onBackToNewest: () => void
  history: OptimizationHistoryItem[]
  onSelectRunId: (runId: string) => void
  options: PlanOptions
  onChangeOptions: (options: PlanOptions) => void
  planButton: ReactNode
  selectedTransferId: number | null
  onSelectTransferId: (id: number) => void
}) {
  const detailRef = useRef<HTMLElement>(null)
  const listRef = useRef<HTMLUListElement>(null)
  const nextRef = useRef<HTMLButtonElement>(null)
  const { institutions } = context
  const instName = (id: number) => institutions.find((i) => i.id === id)?.name ?? `Facility #${id}`

  const madeAt = history.find((h) => h.id === run?.id)?.created_at
  const transfers = run?.transfers ?? []
  const selected = transfers.find((t) => t.id === selectedTransferId) ?? transfers[0] ?? null
  // One that was picked on the map, or comes next, may be further down.
  const [showAll, setShowAll] = useState(false)
  const listed = showAll || (selected && transfers.indexOf(selected) >= FIRST_TRANSFERS) ? transfers : transfers.slice(0, FIRST_TRANSFERS)
  const waiting = transfers.filter((t) => t.status === 'RECOMMENDED')
  const next = selected && selected.status !== 'RECOMMENDED' && waiting[0]

  const map = (
    <Suspense fallback={<p role="status" className="p-5 text-ink-2">Loading the map…</p>}>
      <NetworkMap institutions={institutions} transfers={transfers} selectedTransferId={selected?.id ?? null} onSelectTransfer={(id) => id != null && onSelectTransferId(id)} />
    </Suspense>
  )

  const openNext = (id: number) => {
    onSelectTransferId(id)
    // The pressed button goes with the old transfer. Focus the new one, not its approve button.
    restoreFocus(() => detailRef.current)
  }
  const listAll = () => {
    setShowAll(true)
    // The pressed button goes. Focus the first transfer that it added.
    restoreFocus(() => listRef.current?.children[FIRST_TRANSFERS]?.querySelector('button') ?? null)
  }
  const act = async (action: () => Promise<void>) => {
    try {
      await action()
    } finally {
      restoreFocus(() => nextRef.current, () => detailRef.current)
    }
  }

  return (
    <>
      <Panel title="Current plan" actions={planButton} ruled flush className="bm-plan">
        {isEarlier && run && (
          <div className="bm-callout bm-callout-warn bm-callout-action">
            <span>You are looking at an earlier plan{madeAt && `, from ${dateTime(madeAt, true)}`}.</span>
            <Button onClick={onBackToNewest}>Back to the newest plan</Button>
          </div>
        )}
        {run && <PlanSummary run={run} />}

        <div className="bm-pad">
          <AdvancedOptions>
            <Field label="Planning method" htmlFor="plan-method">
              <Select
                id="plan-method"
                value={options.strategy}
                onValue={(v) => onChangeOptions({ ...options, strategy: v as Strategy })}
                options={(Object.keys(STRATEGY_LABEL) as Strategy[]).map((s) => ({ value: s, label: STRATEGY_LABEL[s] }))}
              />
            </Field>
            <Field label="Blood group matching" htmlFor="plan-matching">
              <Select
                id="plan-matching"
                value={options.compat_mode}
                onValue={(v) => onChangeOptions({ ...options, compat_mode: v as CompatMode })}
                options={(Object.keys(COMPAT_LABEL) as CompatMode[]).map((c) => ({ value: c, label: COMPAT_LABEL[c] }))}
              />
            </Field>
            <Field label="Time limit" htmlFor="plan-time">
              <Select
                id="plan-time"
                value={options.time_budget_s}
                onValue={(v) => onChangeOptions({ ...options, time_budget_s: Number(v) })}
                options={[2, 5, 10].map((s) => ({ value: s, label: `Up to ${s} seconds` }))}
              />
            </Field>
            {run && <EarlierPlans run={run} history={history} onSelectRunId={onSelectRunId} />}
            {run && (
              <p className="bm-num text-[13px] text-ink-2">
                This plan: {STRATEGY_SHORT[run.strategy]}, {COMPAT_LABEL[run.compat_mode].toLowerCase()},{' '}
                {codeLabel(run.solver_status).toLowerCase()} result in {run.runtime_ms.toFixed(0)} ms. Changed options apply to the next plan.
              </p>
            )}
          </AdvancedOptions>
        </div>

        {transfers.length === 0 ? (
          <div className="bm-plan-empty">
            {map}
            {run ? (
              <EmptyState title="This plan moves nothing" icon={Route}>
                Demand may already be met locally, or reserves and expiry dates rule out every route.
              </EmptyState>
            ) : planState === 'loading' ? (
              <p role="status" className="flex min-h-[200px] items-center justify-center gap-3 text-ink-2">
                <span className="bm-spinner" aria-hidden="true" />
                Loading the plan…
              </p>
            ) : planState === 'failed' ? (
              <EmptyState title="The plan could not be loaded" action={<Button onClick={onRetryPlan}>Try again</Button>}>
                There may be a plan that is not shown here.
              </EmptyState>
            ) : (
              <EmptyState title="No plan yet" icon={Route}>
                Choose Find transfers to match the open requests with stock across the network. Nothing moves until staff
                approve it.
              </EmptyState>
            )}
          </div>
        ) : (
          <div className="bm-plan-grid">
            <div className="bm-plan-list">
              <h3>{plural(transfers.length, 'transfer')}{waiting.length > 0 && (waiting.length < transfers.length ? `, ${waiting.length} to approve` : ' to approve')}</h3>
              <ul ref={listRef} aria-label="Transfers in this plan">
                {listed.map((t) => (
                  <li key={t.id}>
                    <button type="button" aria-pressed={t.id === selected?.id} onClick={() => onSelectTransferId(t.id)}>
                      <span className="flex flex-wrap items-center justify-between gap-2">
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
              {listed.length < transfers.length && (
                <Button className="m-3" onClick={listAll}>Show all {transfers.length}</Button>
              )}
            </div>

            {map}

            {selected && (
              <article ref={detailRef} tabIndex={-1} className="bm-detail" aria-label={`Transfer ${selected.id}`}>
                <header className="flex flex-wrap items-center justify-between gap-2">
                  <BloodUnits group={selected.blood_group} component={selected.component} units={selected.quantity} />
                  <Badge tone={TRANSFER_TONE[selected.status]}>{TRANSFER_LABEL[selected.status]}</Badge>
                </header>
                <ol className="bm-route">
                  <li>{instName(selected.source_id)}</li>
                  <li>{instName(selected.destination_id)}</li>
                </ol>
                <TransferBody key={selected.id} transfer={selected} withMap={false} onAct={act} {...context} />
                {next && <Button ref={nextRef} variant="primary" onClick={() => openNext(next.id)}>Next to approve</Button>}
              </article>
            )}
          </div>
        )}

        {run && run.unmet.length > 0 && (
          <div className="bm-plan-unmet">
            <h3>
              <AlertTriangle size={16} aria-hidden="true" />
              No source yet: ask donors or an outside supplier
            </h3>
            <ul>
              {run.unmet.map((u, idx) => (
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
      </Panel>
      {run && run.allocation_breakdown && run.allocation_breakdown.length > 0 && (
        <AllocationBreakdown key={run.id} rows={run.allocation_breakdown} strategy={run.strategy} />
      )}
    </>
  )
}

function EarlierPlans({ run, history, onSelectRunId }: { run: OptimizationRunPayload; history: OptimizationHistoryItem[]; onSelectRunId: (runId: string) => void }) {
  const { requested, fulfilled } = run.totals
  // A run opened from outside the last ten is still the one on screen, so keep it in the list.
  const known = history.some((h) => h.id === run.id)
  const options = [
    ...(known ? [] : [{ value: run.id, label: `${STRATEGY_SHORT[run.strategy]}, ${fulfilled} of ${requested} units` }]),
    ...[...history]
      .sort((a, b) => parseUtc(b.created_at).getTime() - parseUtc(a.created_at).getTime())
      .map((h) => ({
        value: h.id,
        label: `${dateTime(h.created_at, true)}: ${h.totals.fulfilled} of ${h.totals.requested} units, ${STRATEGY_SHORT[h.strategy]}${h.compat_mode === 'STRICT' ? ', exact groups' : ''}`,
      })),
  ]
  return (
    <Field label="Earlier plans" htmlFor="plan-earlier">
      <Select id="plan-earlier" value={run.id} onValue={onSelectRunId} options={options} />
    </Field>
  )
}

function PlanSummary({ run }: { run: OptimizationRunPayload }) {
  const { requested, fulfilled, unmet, by_urgency } = run.totals
  return (
    <div className="bm-plan-summary">
      <div className="bm-plan-matched">
        <p>
          <strong>{fulfilled}</strong> of {requested} units matched
          {unmet > 0 && <span className="text-critical">, {unmet} {unmet === 1 ? 'has' : 'have'} no source</span>}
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
              <dd className={short && u === 'CRITICAL' ? 'text-critical' : ''}>{item.fulfilled} of {item.requested}</dd>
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
    </div>
  )
}
