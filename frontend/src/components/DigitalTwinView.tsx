import { useState } from 'react'
import { Play } from 'lucide-react'
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { AXIS, CHART_GRID, STRATEGY_COLOR } from '../lib/chart'
import { inr, plural } from '../lib/format'
import { STRATEGY_SHORT } from '../lib/labels'
import type { CompatMode, NetworkSettings, Role, Strategy, TwinKpi, TwinResponse, TwinScenario } from '../types/api'
import { Badge, DemoBadge } from './ui/Badge'
import { Button } from './ui/Button'
import { ChartKey, ChartTip } from './ui/ChartParts'
import { Segments, Select } from './ui/Field'
import { EmptyState, Panel } from './ui/Panel'
import { TableWrap } from './ui/TableWrap'

/** What each scenario changes, from SCENARIOS and _Sim in backend/app/simulation/twin.py. */
const SCENARIOS: Array<{ id: TwinScenario; title: string; text: string }> = [
  { id: 'NORMAL', title: 'Normal operations', text: 'Demand follows the forecast, with no disruption.' },
  { id: 'EMERGENCY_SURGE', title: 'Emergency surge', text: 'One hospital’s demand jumps after a major emergency.' },
  { id: 'DEMAND_SPIKE', title: 'Demand spike', text: 'Planned surgery raises red cell demand at three nearby hospitals.' },
  { id: 'TRAFFIC_DISRUPTION', title: 'Traffic disruption', text: 'Journeys slow down everywhere, most of all on the central corridor.' },
  { id: 'MASS_EXPIRY', title: 'Mass expiry event', text: 'About a third of blood bank batches come close to expiry.' },
]

const percent = (v: number) => `${v.toFixed(1)}%`
/** One decimal, because strategies often differ by less than a minute. */
const averageMinutes = (v: number) => `${v.toFixed(1)} min`
/** Counts are whole for one run and can be fractions when averaged over several. */
const count = (v: number) => v.toLocaleString(undefined, { maximumFractionDigits: 1 })
const duration = (ms: number) => (ms < 1000 ? `${ms.toFixed(0)} ms` : `${(ms / 1000).toFixed(1)} s`)

interface Measure {
  key: TwinKpi
  label: string
  definition: string
  format: (v: number) => string
  higherBetter: boolean
  /** Undefined, not zero, for a strategy that ships nothing. */
  perShipment?: boolean
}

const MEASURES: Measure[] = [
  { key: 'wastage_pct', label: 'Blood wastage', definition: 'Share of all stocked units that expired unused', format: percent, higherBetter: false },
  { key: 'urgent_fulfilment_pct', label: 'Demand fulfilment', definition: 'Share of urgent units delivered before their deadline', format: percent, higherBetter: true },
  { key: 'avg_delivery_min', label: 'Average delivery time', definition: 'Travel time per shipment', format: averageMinutes, higherBetter: false, perShipment: true },
  { key: 'transport_cost_inr', label: 'Transport cost', definition: 'Distance charge plus a fixed cost per shipment, for one run', format: inr, higherBetter: false, perShipment: true },
  { key: 'inventory_utilisation_pct', label: 'Inventory utilisation', definition: 'Share of units within 72 hours of expiry that were not wasted', format: percent, higherBetter: true },
]

/** Context for the measures, not scored. */
const SUPPORTING: Array<Pick<Measure, 'key' | 'label' | 'format'>> = [
  { key: 'unmet_units', label: 'Urgent units not met', format: count },
  { key: 'shipments', label: 'Shipments', format: count },
  { key: 'runtime_ms', label: 'Planning time', format: duration },
]

type TimelineSeries = 'wasted_units' | 'unmet_units'
const TIMELINE_LABEL: Record<TimelineSeries, string> = {
  wasted_units: 'Units wasted',
  unmet_units: 'Urgent units not met',
}

const STORAGE_NOTE: Record<string, string> = {
  firestore: 'Saved in Firebase Firestore.',
  memory: 'Kept in memory, so they reset when the server restarts.',
}

export function DigitalTwinView({
  role,
  result,
  running,
  settings,
  liveTravelTimes = false,
  onRun,
  onUpdateSettings,
}: {
  role: Role
  result: TwinResponse | null
  running: boolean
  settings: NetworkSettings | null
  /** The traffic setting only changes estimated travel times. */
  liveTravelTimes?: boolean
  onRun: (p: { scenario: TwinScenario; seeds: number; horizon_hours: number; replan_hours: number; compat_mode: CompatMode }) => void
  onUpdateSettings: (p: Partial<Omit<NetworkSettings, 'storage_backend'>>) => Promise<void>
}) {
  const [scenario, setScenario] = useState<TwinScenario>('EMERGENCY_SURGE')
  const [seeds, setSeeds] = useState(2)
  const [horizon, setHorizon] = useState(72)

  if (role !== 'NETWORK_ADMIN') {
    return (
      <Panel title="Network admin only">
        <p className="text-ink-2">The digital twin simulates every facility at once, so only a network admin can use it.</p>
      </Panel>
    )
  }

  return (
    <div className="bm-stack">
      <Panel
        title="Choose a scenario"
        note="Starts from current stock, then simulates demand, donations, travel and expiry hour by hour. Live stock and plans do not change."
        ruled
        flush
        actions={
          <>
            <Select
              auto
              aria-label="Simulated runs"
              value={seeds}
              onValue={(v) => setSeeds(Number(v))}
              options={[1, 2, 3, 5].map((n) => ({ value: n, label: plural(n, 'run') }))}
            />
            <Select
              auto
              aria-label="Simulated period"
              value={horizon}
              onValue={(v) => setHorizon(Number(v))}
              options={[24, 48, 72].map((h) => ({ value: h, label: `${h} hours` }))}
            />
            <Button
              variant="primary"
              icon={<Play size={14} aria-hidden="true" />}
              disabled={running}
              onClick={() => onRun({ scenario, seeds, horizon_hours: horizon, replan_hours: 6, compat_mode: 'COMPATIBLE' })}
            >
              {running ? 'Running digital twin…' : 'Run digital twin'}
            </Button>
          </>
        }
      >
        <div role="radiogroup" aria-label="Scenario" className="grid divide-y divide-rule lg:grid-cols-5 lg:divide-x lg:divide-y-0">
          {SCENARIOS.map((s) => (
            <label
              key={s.id}
              className={`flex cursor-pointer items-start gap-2.5 px-[18px] py-3 max-sm:px-4 ${
                s.id === scenario ? 'bg-select-tint shadow-[inset_4px_0_0_var(--color-select)]' : 'hover:bg-canvas'
              }`}
            >
              <input
                type="radio"
                name="twin-scenario"
                value={s.id}
                checked={s.id === scenario}
                onChange={() => setScenario(s.id)}
                className="mt-[3px] size-4 flex-none accent-select"
              />
              <span className="min-w-0">
                <span className="block font-semibold">{s.title}</span>
                <span className="block text-[13px] text-ink-2">{s.text}</span>
              </span>
            </label>
          ))}
        </div>
      </Panel>

      <Results result={result} running={running} />
      {result && <Timeline result={result} />}
      <SharedSettings settings={settings} liveTravelTimes={liveTravelTimes} onUpdate={onUpdateSettings} />
    </div>
  )
}

const strategiesOf = (result: TwinResponse) => Object.keys(result.strategies) as Strategy[]

function Results({ result, running }: { result: TwinResponse | null; running: boolean }) {
  const title = result && (SCENARIOS.find((s) => s.id === result.scenario)?.title ?? result.scenario_description)
  return (
    <Panel
      title={title ? `Results: ${title.toLowerCase()}` : 'Results'}
      tags={<DemoBadge />}
      note={
        result &&
        `Simulated, not measured. Each figure ${
          result.seeds === 1 ? 'comes from 1 run' : `is the average of ${result.seeds} runs`
        } over ${result.horizon_hours} hours, with a new plan at least every ${plural(result.replan_hours, 'hour')}.`
      }
      ruled
      flush
    >
      {running && (
        <p role="status" className={`flex items-center gap-3 px-[18px] py-4 max-sm:px-4 ${result ? 'border-b border-rule bg-canvas' : ''}`}>
          <span className="bm-spinner" aria-hidden="true" />
          <span>
            Simulating each strategy in turn. This can take a minute or more.
            {result && ' The figures below are from the previous run.'}
          </span>
        </p>
      )}
      {result ? (
        <KpiTable result={result} />
      ) : (
        !running && (
          <EmptyState title="No results yet">
            Choose a scenario above and run it to compare the strategies on wastage, urgent demand, delivery time, cost
            and use of stock close to expiry.
          </EmptyState>
        )
      )}
    </Panel>
  )
}

function KpiTable({ result }: { result: TwinResponse }) {
  const strategies = strategiesOf(result)
  const baseline = STRATEGY_SHORT[result.baseline]
  return (
    <>
      <TableWrap label="Results for each strategy">
        <table className="bm-table bm-table-stack">
          <thead>
            <tr>
              <th>Measure</th>
              {strategies.map((s) => (
                <th key={s} className="is-num">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="bm-swatch" style={{ background: STRATEGY_COLOR[s] }} />
                    {STRATEGY_SHORT[s]}
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {MEASURES.map((m) => (
              <MeasureRow key={m.key} measure={m} result={result} strategies={strategies} />
            ))}
          </tbody>
          <tbody className="border-t border-rule-2 text-ink-2">
            {SUPPORTING.map((m) => (
              <tr key={m.key}>
                <th scope="row" data-label="">{m.label}</th>
                {strategies.map((s) => (
                  <td key={s} data-label={STRATEGY_SHORT[s]} className="is-num">
                    {m.format(result.strategies[s][m.key].mean)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </TableWrap>
      <div className="bm-table-foot">
        <p className="max-w-[90ch]">
          Percentages in brackets show the change from {baseline.toLowerCase()}, the baseline. No targets have been set
          for these measures. {result.notes.join(' ')}
        </p>
        <span className="bm-num">Calculated in {duration(result.wall_time_ms)}</span>
      </div>
    </>
  )
}

function MeasureRow({ measure: m, result, strategies }: { measure: Measure; result: TwinResponse; strategies: Strategy[] }) {
  // Same rule as the API: with no shipments, delivery time and transport cost are undefined, not zero.
  const applies = (s: Strategy) => !(m.perShipment && result.strategies[s].shipments.mean === 0)
  const values = strategies.filter(applies).map((s) => result.strategies[s][m.key].mean)
  const best = m.higherBetter ? Math.max(...values) : Math.min(...values)
  const winners = values.filter((v) => v === best).length

  return (
    <tr>
      <th scope="row" data-label="">
        <div className="max-w-[44ch] text-left">
          <div className="font-semibold">{m.label}</div>
          <div className="text-[13px] text-ink-2">{m.definition}</div>
        </div>
      </th>
      {strategies.map((s) => {
        if (!applies(s)) {
          return (
            <td key={s} data-label={STRATEGY_SHORT[s]} className="is-num">
              <span className="text-[13px] text-ink-3">n/a: no transfers</span>
            </td>
          )
        }
        const value = result.strategies[s][m.key].mean
        const change = result.vs_baseline[s]?.[m.key]
        // When every strategy ties there is no best to point out.
        const isBest = value === best && winners < values.length
        return (
          <td key={s} data-label={STRATEGY_SHORT[s]} className="is-num">
            <div>
              <span className="inline-flex items-center gap-2">
                {isBest && <Badge tone="ok">{winners > 1 ? 'Joint best' : 'Best'}</Badge>}
                <span className={isBest ? 'font-bold' : ''}>{m.format(value)}</span>
              </span>
              {s === result.baseline && <span className="block text-[13px] text-ink-3">baseline</span>}
              {change?.verdict === 'equal' && <span className="block text-[13px] text-ink-2">same</span>}
              {(change?.verdict === 'better' || change?.verdict === 'worse') && (
                <span className={`block text-[13px] ${change.verdict === 'better' ? 'text-ok' : 'text-critical'}`}>
                  {change.verdict}
                  {change.pct != null && ` (${change.pct > 0 ? '+' : ''}${change.pct.toFixed(1)}%)`}
                </span>
              )}
            </div>
          </td>
        )
      })}
    </tr>
  )
}

function Timeline({ result }: { result: TwinResponse }) {
  const [series, setSeries] = useState<TimelineSeries>('wasted_units')
  const strategies = strategiesOf(result)
  const rows = result.timeline[strategies[0]].map((p, idx) => {
    const row: Record<string, number> = { hour: p.hour }
    for (const s of strategies) row[s] = result.timeline[s][idx]?.[series] ?? 0
    return row
  })
  const quarter = result.horizon_hours / 4
  const checkpoints = rows.filter((r) => r.hour > 0 && r.hour % quarter === 0)
  const heading = `${TIMELINE_LABEL[series]}, running total by hour`

  return (
    <Panel
      title="How it unfolds"
      tags={<DemoBadge />}
      note={
        <>
          {result.seeds === 1
            ? 'Counts from the same run as the table above.'
            : `Counts from the first of the ${result.seeds} runs, so totals can differ from the averages above.`}
          {series === 'unmet_units' && ' Demand still open when the run ends is added only in the table above.'}
        </>
      }
      flush
      actions={
        <Segments
          label="Timeline measure"
          value={series}
          onValue={setSeries}
          options={(Object.keys(TIMELINE_LABEL) as TimelineSeries[]).map((t) => ({ value: t, label: TIMELINE_LABEL[t] }))}
        />
      }
    >
      <div className="px-[18px] pb-4 max-sm:px-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-x-6 gap-y-1.5">
          <h3>{heading}</h3>
          <ChartKey items={strategies.map((s) => ({ label: STRATEGY_SHORT[s], color: STRATEGY_COLOR[s], line: true }))} />
        </div>
        <div className="bm-chart" role="img" aria-label={`Line chart: ${heading}, one line per strategy. The table below lists the values.`}>
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={rows} margin={{ top: 8, right: 16, bottom: 0, left: 0 }}>
              <CartesianGrid stroke={CHART_GRID} vertical={false} />
              <XAxis
                {...AXIS}
                dataKey="hour"
                type="number"
                domain={[0, result.horizon_hours]}
                ticks={[0, 1, 2, 3, 4].map((n) => n * quarter)}
                interval={0}
                tickFormatter={(h: number) => `${h} h`}
              />
              <YAxis {...AXIS} allowDecimals={false} width={44} />
              <Tooltip content={<ChartTip title={(h) => `Hour ${h}`} />} />
              {strategies.map((s) => (
                <Line
                  key={s}
                  dataKey={s}
                  name={STRATEGY_SHORT[s]}
                  stroke={STRATEGY_COLOR[s]}
                  strokeWidth={2}
                  dot={false}
                  type="stepAfter"
                  isAnimationActive={false}
                />
              ))}
            </LineChart>
          </ResponsiveContainer>
        </div>
      </div>
      {checkpoints.length > 0 && (
        <TableWrap label="Running totals for each strategy" className="border-t border-rule">
          <table className="bm-table bm-table-stack">
            <thead>
              <tr>
                <th>Strategy</th>
                {checkpoints.map((c) => <th key={c.hour} className="is-num">After {c.hour} h</th>)}
              </tr>
            </thead>
            <tbody>
              {strategies.map((s) => (
                <tr key={s}>
                  <th scope="row" data-label=""><span className="font-semibold">{STRATEGY_SHORT[s]}</span></th>
                  {checkpoints.map((c) => (
                    <td key={c.hour} data-label={`After ${c.hour} h`} className="is-num">{c[s].toLocaleString()}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}
    </Panel>
  )
}

function SharedSettings({
  settings,
  liveTravelTimes,
  onUpdate,
}: {
  settings: NetworkSettings | null
  liveTravelTimes: boolean
  onUpdate: (p: Partial<Omit<NetworkSettings, 'storage_backend'>>) => Promise<void>
}) {
  return (
    <Panel
      title="Network settings"
      note={
        settings
          ? `Shared by everyone who uses the network. ${STORAGE_NOTE[settings.storage_backend] ?? `Saved in ${settings.storage_backend}.`}`
          : 'The current settings have not loaded yet.'
      }
      ruled
    >
      <div className="grid divide-y divide-rule [&>*:first-child]:pt-0 [&>*:last-child]:pb-0">
        <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-2 py-4">
          <div className="min-w-0">
            <h3 className="flex items-center gap-2">
              Shadow mode {settings?.shadow_mode && <Badge tone="info">On</Badge>}
            </h3>
            <p className="max-w-[68ch] text-ink-2">When it is on, plans are recorded for comparison but no transfer can be approved.</p>
          </div>
          <label className="bm-check">
            <input
              type="checkbox"
              checked={settings?.shadow_mode ?? false}
              disabled={!settings}
              onChange={(e) => void onUpdate({ shadow_mode: e.target.checked })}
            />
            Use shadow mode
          </label>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-2 py-4">
          <div className="min-w-0">
            <h3>Traffic</h3>
            <p className="max-w-[68ch] text-ink-2">
              {liveTravelTimes
                ? 'Has no effect now, because live travel times are in use. It only lengthens estimated ones.'
                : 'Lengthens the travel times used in new plans, benchmarks and digital twin runs.'}
            </p>
          </div>
          <Segments
            label="Traffic"
            value={settings?.traffic_multiplier ?? null}
            onValue={(m) => void onUpdate({ traffic_multiplier: m })}
            options={[
              { value: 1, label: 'Normal' },
              { value: 1.5, label: '1.5 × normal' },
              { value: 2, label: '2 × normal' },
            ]}
          />
        </div>
      </div>
    </Panel>
  )
}
