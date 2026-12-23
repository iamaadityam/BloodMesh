import { useState } from 'react'
import { ArrowRight, Download, Info, Play } from 'lucide-react'
import { Bar, BarChart, CartesianGrid, Cell, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { AXIS, CHART_GRID, CHART_INK, STRATEGY_COLOR } from '../lib/chart'
import { inr, minutes, plural } from '../lib/format'
import { COMPAT_LABEL, STRATEGY_LABEL, STRATEGY_SHORT, codeLabel } from '../lib/labels'
import type {
  BenchmarkResponse,
  BenchmarkScenario,
  BenchmarkScenarioResult,
  BenchmarkStrategyResult,
  CompatMode,
  DisruptionResponse,
  InstitutionSummary,
  Role,
  TransferItem,
} from '../types/api'
import { Badge, DemoBadge } from './ui/Badge'
import { BloodUnits } from './ui/BloodGroupTag'
import { Button } from './ui/Button'
import { ChartTip } from './ui/ChartParts'
import { Select } from './ui/Field'
import { EmptyState, Panel } from './ui/Panel'
import { TableWrap } from './ui/TableWrap'

type DisruptionType = 'BANK_DOWN' | 'TRAFFIC' | 'ROUTE_BLOCKED'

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
    type: DisruptionType
    institution_id?: number
    from_id?: number
    to_id?: number
    traffic_multiplier?: number
  }) => Promise<void>
  onDownloadCsv: (benchmarkId: string) => Promise<void>
}

const SCENARIO_LABEL: Record<BenchmarkScenario, string> = {
  NORMAL: 'Typical day',
  MULTI_EMERGENCY: 'Several urgent requests',
  MASS_EXPIRY: 'Many units nearing expiry',
  BANK_SHUTDOWN: 'Facility unavailable',
  TRAFFIC_CONGESTION: 'Heavy traffic',
  ALL: 'All scenarios',
}

const percent = (v: number) => `${v.toFixed(1)}%`

interface Measure {
  key: string
  label: string
  format: (v: number) => string
  higherBetter?: boolean
  /** Undefined, not zero, for a strategy that ships nothing. */
  perShipment?: boolean
  /** Unit named in the chart heading. Measures without one appear only in the table. */
  chartUnit?: string
  chartMax?: number
}

/** Definitions: run_benchmark in backend/app/simulation/benchmark.py. */
const MEASURES: Measure[] = [
  { key: 'fulfilled_pct', label: 'Units matched', format: percent, higherBetter: true, chartUnit: '% of units requested', chartMax: 100 },
  { key: 'critical_fulfilled_pct', label: 'Critical units matched', format: percent, higherBetter: true, chartUnit: '% of critical units requested', chartMax: 100 },
  { key: 'expired_units', label: 'Units expiring unused', format: (v) => v.toFixed(1), chartUnit: 'units per run' },
  // One decimal, because strategies often differ by less than a minute.
  { key: 'avg_delivery_min', label: 'Average travel time', format: (v) => `${v.toFixed(1)} min`, perShipment: true, chartUnit: 'minutes' },
  { key: 'logistics_cost_inr', label: 'Transport cost', format: inr, perShipment: true },
  { key: 'runtime_ms_avg', label: 'Planning time', format: (v) => (v < 1000 ? `${v.toFixed(1)} ms` : `${(v / 1000).toFixed(1)} s`) },
]

/** Every metric the API compares, named for use mid-sentence. */
const METRIC_NAME: Record<string, string> = {
  fulfilled_pct: 'units matched',
  critical_fulfilled_pct: 'critical units matched',
  expired_units: 'units expiring unused',
  shipments: 'number of shipments',
  total_distance_km: 'total distance',
  avg_delivery_min: 'average travel time',
  max_delivery_min: 'longest travel time',
  late_units: 'late units',
  reserve_violations: 'broken safety or reserve rules',
  logistics_cost_inr: 'transport cost',
  runtime_ms_avg: 'planning time',
}

/** API notes this page already covers: the panel note, and the comparison under each table. */
const ALREADY_SHOWN = [
  /^All strategies use the same generated inputs/,
  /^Primary database rows are read only/,
  /did not win on:/,
  /was a tie across strategies/,
]

/** Metrics on which every strategy scored the same. The API's own notes do not say for which scenario. */
const ties = (strategies: BenchmarkStrategyResult[]) =>
  Object.keys(METRIC_NAME)
    .filter((key) => {
      const means = strategies.map((s) => s.metrics[key]?.mean)
      return means[0] !== undefined && means.every((mean) => mean === means[0])
    })
    .map((key) => METRIC_NAME[key])

const noTransfers = (m: Measure, s: BenchmarkStrategyResult) => Boolean(m.perShipment) && s.metrics.shipments?.mean === 0

const spread = (m: Measure, s: BenchmarkStrategyResult) => {
  const { min, max } = s.metrics[m.key]
  return min === max ? 'same every run' : `${m.format(min)} to ${m.format(max)}`
}

export function BenchmarkScenarioView({
  role,
  institutions,
  benchmark,
  disruption,
  runningBenchmark,
  runningDisruption,
  onRunBenchmark,
  onRunDisruption,
  onDownloadCsv,
}: BenchmarkScenarioViewProps) {
  const [scenario, setScenario] = useState<BenchmarkScenario>('NORMAL')
  const [seeds, setSeeds] = useState<number>(5)
  const [compatMode, setCompatMode] = useState<CompatMode>('STRICT')
  const [horizonHours, setHorizonHours] = useState<number>(72)

  const [disruptionType, setDisruptionType] = useState<DisruptionType>('TRAFFIC')
  const [downBankId, setDownBankId] = useState<number>(institutions[0]?.id ?? 1)
  const [trafficMult, setTrafficMult] = useState<number>(1.8)
  const [fromId, setFromId] = useState<number>(institutions[0]?.id ?? 1)
  const [toId, setToId] = useState<number>(institutions[1]?.id ?? 2)

  const isAdmin = role === 'NETWORK_ADMIN'
  const facilities = (prefix = '') => institutions.map((i) => ({ value: i.id, label: `${prefix}${i.name}` }))

  const disruptionControls = (
    <>
      <Select
        auto
        aria-label="Disruption"
        value={disruptionType}
        onValue={(v) => setDisruptionType(v as DisruptionType)}
        options={[
          { value: 'TRAFFIC', label: 'Heavy traffic' },
          { value: 'BANK_DOWN', label: 'Facility closed' },
          { value: 'ROUTE_BLOCKED', label: 'Route blocked' },
        ]}
      />
      {disruptionType === 'TRAFFIC' && (
        <Select
          auto
          aria-label="Travel time increase"
          value={trafficMult}
          onValue={(v) => setTrafficMult(Number(v))}
          options={[1.5, 1.8, 2.5].map((m) => ({ value: m, label: `${m} × travel time` }))}
        />
      )}
      {disruptionType === 'BANK_DOWN' && (
        <Select auto aria-label="Closed facility" value={downBankId} onValue={(v) => setDownBankId(Number(v))} options={facilities()} />
      )}
      {disruptionType === 'ROUTE_BLOCKED' && (
        <>
          <Select auto aria-label="Route from" value={fromId} onValue={(v) => setFromId(Number(v))} options={facilities('From: ')} />
          <Select auto aria-label="Route to" value={toId} onValue={(v) => setToId(Number(v))} options={facilities('To: ')} />
        </>
      )}
      <Button
        variant="primary"
        icon={<Play size={14} aria-hidden="true" />}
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
      >
        {runningDisruption ? 'Simulating disruption…' : 'Simulate disruption'}
      </Button>
    </>
  )

  const benchmarkControls = (
    <>
      <Select
        auto
        aria-label="Scenario"
        value={scenario}
        onValue={(v) => setScenario(v as BenchmarkScenario)}
        options={(Object.keys(SCENARIO_LABEL) as BenchmarkScenario[]).map((s) => ({ value: s, label: SCENARIO_LABEL[s] }))}
      />
      <Select
        auto
        aria-label="Simulated runs"
        value={seeds}
        onValue={(v) => setSeeds(Number(v))}
        options={[5, 10, 20].map((n) => ({ value: n, label: `${n} runs` }))}
      />
      <Select
        auto
        aria-label="Blood group matching"
        value={compatMode}
        onValue={(v) => setCompatMode(v as CompatMode)}
        options={(['STRICT', 'COMPATIBLE'] as CompatMode[]).map((c) => ({ value: c, label: COMPAT_LABEL[c] }))}
      />
      <Select
        auto
        aria-label="Expiry period"
        value={horizonHours}
        onValue={(v) => setHorizonHours(Number(v))}
        options={[
          { value: 72, label: 'Expiry within 3 days' },
          { value: 168, label: 'Expiry within 7 days' },
        ]}
      />
      <Button
        variant="primary"
        icon={<Play size={14} aria-hidden="true" />}
        disabled={runningBenchmark}
        onClick={() => onRunBenchmark({ scenario, seeds, compat_mode: compatMode, horizon_hours: horizonHours })}
      >
        {runningBenchmark ? 'Comparing strategies…' : 'Compare strategies'}
      </Button>
    </>
  )

  return (
    <div className="bm-stack">
      <Panel
        title="Test a disruption"
        tags={<DemoBadge />}
        note="Makes a new plan as if the disruption had happened. The new plan replaces any transfers still waiting for approval, and it can raise donor alerts."
        actions={isAdmin && disruptionControls}
        ruled
        flush
      >
        {!isAdmin && <NotAllowed>A disruption replans the whole network, so only a network admin can simulate one.</NotAllowed>}
        {isAdmin && runningDisruption && <Working hasResult={disruption != null}>Making a new plan around the disruption.</Working>}
        {isAdmin && disruption ? (
          <DisruptionResult result={disruption} institutions={institutions} />
        ) : (
          isAdmin &&
          !runningDisruption && (
            <EmptyState title="No disruption simulated yet">
              Choose what goes wrong, then simulate it to see which transfers would be added, dropped or changed.
            </EmptyState>
          )
        )}
      </Panel>

      <Panel
        title="Compare planning strategies"
        tags={<DemoBadge />}
        note="Every strategy plans the same simulated requests from the same stock. Live stock, requests and plans do not change."
        actions={isAdmin && benchmarkControls}
        ruled
        flush
      >
        {!isAdmin && <NotAllowed>A comparison plans for the whole network, so only a network admin can run one.</NotAllowed>}
        {isAdmin && runningBenchmark && <Working hasResult={benchmark != null}>Planning the same requests with each strategy.</Working>}
        {isAdmin && benchmark ? (
          <BenchmarkResults benchmark={benchmark} onDownloadCsv={onDownloadCsv} />
        ) : (
          isAdmin &&
          !runningBenchmark && (
            <EmptyState title="No comparison yet">
              Choose a scenario, then compare the strategies on units matched, expiry, travel time and cost.
            </EmptyState>
          )
        )}
      </Panel>
    </div>
  )
}

function NotAllowed({ children }: { children: string }) {
  return <p className="px-[18px] py-5 text-ink-2 max-sm:px-4">{children}</p>
}

function Working({ hasResult, children }: { hasResult: boolean; children: string }) {
  return (
    <p role="status" className={`flex items-center gap-3 px-[18px] py-4 max-sm:px-4 ${hasResult ? 'border-b border-rule bg-canvas' : ''}`}>
      <span className="bm-spinner" aria-hidden="true" />
      <span>
        {children}
        {hasResult && ' The figures below are from the previous run.'}
      </span>
    </p>
  )
}

const unitsIn = (transfers: TransferItem[]) => transfers.reduce((sum, t) => sum + t.quantity, 0)

function DisruptionResult({ result, institutions }: { result: DisruptionResponse; institutions: InstitutionSummary[] }) {
  const { after_run: run, diff } = result
  const instName = (id: number) => institutions.find((i) => i.id === id)?.name ?? `Facility #${id}`

  // The API sends the new plan and the differences, so the earlier plan's units follow from them.
  const after = unitsIn(run.transfers)
  const before =
    after - unitsIn(diff.added) + unitsIn(diff.removed) - unitsIn(diff.changed.map((c) => c.after)) + unitsIn(diff.changed.map((c) => c.before))
  const compared = result.before_run_id != null
  const affected = diff.added.length + diff.removed.length + diff.changed.length
  const { requested, fulfilled, unmet, by_urgency } = run.totals

  const rows = [
    ...diff.removed.map((t) => ({ change: 'Dropped', transfer: t, before: t.quantity, after: 0 })),
    ...diff.changed.map((c) => ({ change: 'Changed', transfer: c.after, before: c.before.quantity, after: c.after.quantity })),
    ...diff.added.map((t) => ({ change: 'New', transfer: t, before: 0, after: t.quantity })),
  ]

  let headline = `The new plan moves ${plural(after, 'unit')}. There was no earlier plan to compare it with.`
  if (compared) {
    const units =
      after === before
        ? `The new plan still moves ${plural(after, 'unit')}`
        : `The new plan moves ${plural(after, 'unit')}, ${Math.abs(after - before)} ${after < before ? 'fewer' : 'more'} than before`
    headline = affected === 0 ? `${units}, on the same transfers.` : `${units}. ${plural(affected, 'transfer')} affected.`
  }

  return (
    <>
      <div className="grid gap-4 px-[18px] py-4 max-sm:px-4">
        <p className="text-[17px] font-semibold">{headline}</p>
        <dl className="bm-facts">
          {compared && (
            <>
              <div>
                <dt>Units on proposed transfers</dt>
                <dd>{before} before, {after} after</dd>
              </div>
              <div>
                <dt>Transfers affected</dt>
                <dd>{diff.removed.length} dropped, {diff.added.length} new, {diff.changed.length} changed</dd>
              </div>
            </>
          )}
          <div>
            <dt>Units matched in the new plan</dt>
            <dd>
              {fulfilled} of {requested}
              {unmet > 0 && <span className="text-critical">, {unmet} still needed</span>}
            </dd>
          </div>
          <div>
            <dt>Critical units matched</dt>
            <dd>{by_urgency.CRITICAL.fulfilled} of {by_urgency.CRITICAL.requested}</dd>
          </div>
        </dl>
        <p className="bm-callout">
          <Info size={16} aria-hidden="true" />
          <span>
            This plan is now the one waiting for approval. To plan for normal conditions again, use Find transfer plan on
            the overview.
          </span>
        </p>
      </div>

      {rows.length > 0 && (
        <TableWrap label="Transfers affected by the disruption" className="border-t border-rule">
          <table className="bm-table bm-table-stack">
            <thead>
              <tr>
                <th>Change</th>
                <th>Blood</th>
                <th>Route</th>
                <th className="is-num">Units before</th>
                <th className="is-num">Units after</th>
                <th className="is-num">Travel time</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={`${r.change}-${r.transfer.id}`}>
                  <td data-label="Change" className="font-semibold">{r.change}</td>
                  <td data-label="Blood"><BloodUnits group={r.transfer.blood_group} component={r.transfer.component} /></td>
                  <td data-label="Route">
                    <span className="min-w-0">
                      {instName(r.transfer.source_id)}{' '}
                      <ArrowRight size={13} aria-label="to" className="inline align-[-2px] text-ink-3" />{' '}
                      {instName(r.transfer.destination_id)}
                    </span>
                  </td>
                  <td data-label="Units before" className="is-num">{r.before}</td>
                  <td data-label="Units after" className="is-num">{r.after}</td>
                  <td data-label="Travel time" className="is-num">{minutes(r.transfer.eta_minutes)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}
      <div className="bm-table-foot">
        <p className="max-w-[90ch]">
          Planned with {STRATEGY_SHORT[run.strategy]}, {COMPAT_LABEL[run.compat_mode].toLowerCase()}, in{' '}
          {run.runtime_ms.toFixed(0)} ms.
          {compared && ' If the earlier plan used other settings, part of the difference comes from that. A transfer counts as changed when its units change, not its travel time.'}
        </p>
      </div>
    </>
  )
}

function BenchmarkResults({ benchmark, onDownloadCsv }: { benchmark: BenchmarkResponse; onDownloadCsv: (benchmarkId: string) => Promise<void> }) {
  const [shown, setShown] = useState<BenchmarkScenario | null>(null)
  const result = benchmark.scenarios.find((s) => s.scenario === shown) ?? benchmark.scenarios[0]
  const notes = benchmark.notes.filter((n) => !ALREADY_SHOWN.some((p) => p.test(n)))
  if (!result) return null
  const tied = ties(result.strategies)

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 px-[18px] py-4 max-sm:px-4">
        <div className="min-w-0">
          <h3>Results: {SCENARIO_LABEL[result.scenario].toLowerCase()}</h3>
          <p className="text-[13px] text-ink-2">Simulated, not measured. Averages across {plural(benchmark.seeds, 'run')}.</p>
        </div>
        <Button icon={<Download size={15} aria-hidden="true" />} onClick={() => void onDownloadCsv(benchmark.id)}>
          Download CSV
        </Button>
      </div>

      {benchmark.scenarios.length > 1 && (
        <div className="bm-tabs px-[18px] max-sm:px-4" role="group" aria-label="Scenario shown">
          {benchmark.scenarios.map((s) => (
            <button key={s.scenario} type="button" className="bm-tab" aria-pressed={s === result} onClick={() => setShown(s.scenario)}>
              {SCENARIO_LABEL[s.scenario]}
            </button>
          ))}
        </div>
      )}

      <div className="grid grid-cols-[minmax(0,1fr)] gap-x-8 gap-y-6 px-[18px] pt-4 pb-6 max-sm:px-4 md:grid-cols-2 2xl:grid-cols-4">
        {MEASURES.filter((m) => m.chartUnit).map((m) => (
          <MeasureChart key={m.key} measure={m} strategies={result.strategies} />
        ))}
      </div>

      <BenchmarkTable strategies={result.strategies} />
      <div className="bm-table-foot">
        <p className="max-w-[90ch]">
          The smaller figures are the lowest and highest result across the runs. Units expiring unused reach their expiry
          date within the chosen period without being matched.
          {tied.length > 0 && ` All strategies scored the same on ${tied.join(', ')}.`}
          {notes.length > 0 && ` ${notes.join(' ')}`}
        </p>
      </div>
      <Comparison improvement={result.improvement_vs_nearest_first} />
    </>
  )
}

function MeasureChart({ measure: m, strategies }: { measure: Measure; strategies: BenchmarkStrategyResult[] }) {
  const rows = strategies.map((s) => {
    const none = noTransfers(m, s)
    const mean = m.format(s.metrics[m.key].mean)
    return {
      name: STRATEGY_SHORT[s.strategy],
      mean: s.metrics[m.key].mean,
      color: STRATEGY_COLOR[s.strategy],
      // Recharts breaks labels at ordinary spaces when a bar ends near the edge.
      label: (none ? 'No transfers' : mean).replace(/ /g, '\u00a0'),
      tip: none ? 'No transfers' : `${mean} (${spread(m, s)})`,
    }
  })
  return (
    <div className="min-w-0">
      <h3>
        {m.label} <span className="font-normal text-ink-2">({m.chartUnit})</span>
      </h3>
      <div className="mt-2 h-[210px]" role="img" aria-label={`Bar chart: ${m.label.toLowerCase()} for each strategy. The table below lists the values.`}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={rows} layout="vertical" margin={{ top: 0, right: 62, bottom: 0, left: 0 }}>
            <CartesianGrid stroke={CHART_GRID} horizontal={false} />
            <XAxis {...AXIS} type="number" domain={[0, m.chartMax ?? 'auto']} tickCount={3} />
            <YAxis {...AXIS} type="category" dataKey="name" interval={0} width={104} tick={{ fontSize: 13, fill: CHART_INK }} />
            <Tooltip<number, string>
              cursor={{ fill: CHART_GRID, fillOpacity: 0.5 }}
              content={(tip) => (
                <ChartTip
                  {...tip}
                  // Recharts reports the series colour; each bar here has its own.
                  payload={tip.payload?.map((p) => ({ ...p, color: p.payload.color }))}
                  format={() => tip.payload?.[0]?.payload.tip}
                />
              )}
            />
            <Bar dataKey="mean" name={m.label} maxBarSize={20} radius={[0, 4, 4, 0]} isAnimationActive={false}>
              {rows.map((r) => <Cell key={r.name} fill={r.color} />)}
              <LabelList dataKey="label" position="right" fill={CHART_INK} fontSize={13} />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  )
}

function BenchmarkTable({ strategies }: { strategies: BenchmarkStrategyResult[] }) {
  const best = new Map(
    MEASURES.map((m) => {
      const values = strategies.filter((s) => !noTransfers(m, s)).map((s) => s.metrics[m.key].mean)
      const value = m.higherBetter ? Math.max(...values) : Math.min(...values)
      const winners = values.filter((v) => v === value).length
      // When every strategy ties there is no best to point out.
      return [m.key, { value, label: winners === values.length ? null : winners > 1 ? 'Joint best' : 'Best' }]
    }),
  )
  return (
    <TableWrap label="Results for each strategy" className="border-t border-rule">
      <table className="bm-table bm-table-stack">
        <thead>
          <tr>
            <th>Strategy</th>
            {MEASURES.map((m) => <th key={m.key} className="is-num">{m.label}</th>)}
          </tr>
        </thead>
        <tbody>
          {strategies.map((s) => (
            <tr key={s.strategy}>
              <th scope="row" data-label="">
                <div className="text-left">
                  <span className="flex items-center gap-1.5 font-semibold">
                    <span className="bm-swatch" style={{ background: STRATEGY_COLOR[s.strategy] }} />
                    {STRATEGY_SHORT[s.strategy]}
                  </span>
                  <span className="block text-[13px] text-ink-2">{STRATEGY_LABEL[s.strategy]}</span>
                </div>
              </th>
              {MEASURES.map((m) => {
                if (noTransfers(m, s)) {
                  return (
                    <td key={m.key} data-label={m.label} className="is-num">
                      <span className="text-[13px] text-ink-3">n/a: no transfers</span>
                    </td>
                  )
                }
                const { mean } = s.metrics[m.key]
                const top = best.get(m.key)
                const mark = top && mean === top.value ? top.label : null
                return (
                  <td key={m.key} data-label={m.label} className="is-num">
                    <div>
                      <span className="inline-flex items-center gap-2">
                        {mark && <Badge tone="ok">{mark}</Badge>}
                        <span className={mark ? 'font-bold' : ''}>{m.format(mean)}</span>
                      </span>
                      <span className="block text-[13px] text-ink-3">{spread(m, s)}</span>
                    </div>
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </TableWrap>
  )
}

function Comparison({ improvement }: { improvement: BenchmarkScenarioResult['improvement_vs_nearest_first'] }) {
  const groups = [
    { direction: 'better', label: 'Better on', tone: 'text-ok' },
    { direction: 'worse', label: 'Worse on', tone: 'text-critical' },
    { direction: 'equal', label: 'Same on', tone: 'text-ink-2' },
  ].map((g) => ({
    ...g,
    metrics: Object.entries(improvement)
      .filter(([, v]) => v.direction === g.direction)
      .map(([key, v]) => {
        const name = METRIC_NAME[key] ?? codeLabel(key).toLowerCase()
        return v.pct ? `${name} (${v.pct > 0 ? '+' : ''}${v.pct.toFixed(1)}%)` : name
      }),
  }))
  return (
    <div className="border-t border-rule px-[18px] py-4 max-sm:px-4">
      <h3>{STRATEGY_SHORT.BLOODMESH} compared with {STRATEGY_SHORT.NEAREST_FIRST.toLowerCase()}</h3>
      <dl className="mt-2 grid gap-x-8 gap-y-3 md:grid-cols-3">
        {groups.map((g) => (
          <div key={g.direction}>
            <dt className={`font-semibold ${g.tone}`}>{g.label}</dt>
            <dd className="text-ink-2">{g.metrics.join(', ') || 'nothing'}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}
