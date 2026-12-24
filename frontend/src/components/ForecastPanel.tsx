import { useEffect, useId, useState, type ReactNode } from 'react'
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { api } from '../api/client'
import { AXIS, CHART_GRID, CHART_INK, CHART_MUTED, COMPONENT_COLOR } from '../lib/chart'
import { plural, shortDate } from '../lib/format'
import { BLOOD_GROUPS, COMPONENT_LABEL, FORECAST_COMPONENTS, type Tone } from '../lib/labels'
import type { ActorContext, BloodGroup, ComponentType, ForecastResponse, InstitutionSummary } from '../types/api'
import { Badge, DemoBadge } from './ui/Badge'
import { BloodGroupTag } from './ui/BloodGroupTag'
import { ChartKey, ChartTip } from './ui/ChartParts'
import { Field, Select } from './ui/Field'
import { EmptyState, Panel } from './ui/Panel'
import { TableWrap } from './ui/TableWrap'

const HORIZON_DAYS = 7

const RISK: Record<ForecastResponse['shortage_risk'], { label: string; tone: Tone }> = {
  HIGH: { label: 'High shortage risk', tone: 'critical' },
  MEDIUM: { label: 'Medium shortage risk', tone: 'warn' },
  LOW: { label: 'Low shortage risk', tone: 'ok' },
}

const num = (n: number) => n.toLocaleString(undefined, { maximumFractionDigits: 1 })
/** Two decimals always, so columns line up. */
const exact = (n: number) => n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const percent = (share: number) => `${Math.round(share * 100)}%`

/** The API sends plain calendar days. Read them at midday so no time zone shifts the date. */
const dayLabel = (day: string) => shortDate(`${day}T12:00:00`)

const asSentence = (message: string) => `${message.charAt(0).toUpperCase()}${message.slice(1).replace(/\.$/, '')}.`

export function ForecastPanel({
  actor,
  institutions,
  start,
  refreshKey = 0,
}: {
  actor: ActorContext
  institutions: InstitutionSummary[]
  /** The largest likely shortage, which is what most people want to look at first. */
  start?: { institution_id: number; component: ComponentType; blood_group: BloodGroup }
  /** Change this to load the forecast again, for example after a demo reset. */
  refreshKey?: number
}) {
  const isAdmin = actor.role === 'NETWORK_ADMIN'
  const id = useId()
  const [component, setComponent] = useState<ComponentType>(start?.component ?? 'RBC')
  const [group, setGroup] = useState<BloodGroup>(start?.blood_group ?? 'A+')
  const [institutionId, setInstitutionId] = useState<number | null>(start?.institution_id ?? null)
  const [data, setData] = useState<ForecastResponse | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    api
      .forecast(actor, {
        component,
        blood_group: group,
        institution_id: isAdmin ? institutionId : actor.institutionId,
        horizon_days: HORIZON_DAYS,
      })
      .then((res) => {
        if (!cancelled) {
          setData(res)
          setError(null)
        }
      })
      .catch((e: unknown) => !cancelled && setError(e instanceof Error ? e.message : 'Forecast failed'))
      .finally(() => !cancelled && setLoading(false))
    return () => {
      cancelled = true
    }
  }, [actor, component, group, institutionId, isAdmin, refreshKey])

  return (
    <Panel
      title="Demand forecast"
      tags={<DemoBadge />}
      note={`Units issued each day, and the forecast for the next ${HORIZON_DAYS} days.`}
      ruled
      actions={
        <div className="grid w-full grid-cols-2 gap-3 sm:flex sm:w-auto">
          {isAdmin && (
            <Field label="Facility" htmlFor={`${id}-facility`} className="max-sm:col-span-2">
              <Select
                id={`${id}-facility`}
                value={institutionId ?? ''}
                onValue={(v) => setInstitutionId(v ? Number(v) : null)}
                options={[{ value: '', label: 'Whole network' }, ...institutions.map((i) => ({ value: i.id, label: i.name }))]}
              />
            </Field>
          )}
          <Field label="Component" htmlFor={`${id}-component`}>
            <Select
              id={`${id}-component`}
              value={component}
              onValue={(v) => setComponent(v as ComponentType)}
              options={FORECAST_COMPONENTS.map((c) => ({ value: c, label: COMPONENT_LABEL[c] }))}
            />
          </Field>
          <Field label="Blood group" htmlFor={`${id}-group`}>
            <Select
              id={`${id}-group`}
              value={group}
              onValue={(v) => setGroup(v as BloodGroup)}
              options={BLOOD_GROUPS.map((g) => ({ value: g, label: g }))}
            />
          </Field>
        </div>
      }
    >
      {error ? (
        <div role="alert">
          <EmptyState title="This forecast could not be loaded">
            {asSentence(error)} Choose another component or blood group, or reload the page to try again.
          </EmptyState>
        </div>
      ) : !data ? (
        <div role="status" className="flex min-h-[280px] items-center justify-center gap-3 text-ink-2">
          <span className="bm-spinner" aria-hidden="true" />
          Loading forecast…
        </div>
      ) : (
        <Forecast
          data={data}
          loading={loading}
          place={
            data.institution_id == null
              ? 'whole network'
              : (institutions.find((i) => i.id === data.institution_id)?.name ?? `facility #${data.institution_id}`)
          }
        />
      )}
    </Panel>
  )
}

/** Everything here is labelled from `data`, so it stays true while the next selection loads. */
function Forecast({ data, loading, place }: { data: ForecastResponse; loading: boolean; place: string }) {
  const color = COMPONENT_COLOR[data.component]
  const component = COMPONENT_LABEL[data.component]
  const start = data.forecast[0]?.day
  const points = [
    ...data.history.map((p) => ({ day: p.day, actual: p.actual })),
    ...data.forecast.map((p) => ({ day: p.day, forecast: p.wma })),
  ]

  return (
    <div aria-busy={loading}>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-x-8 gap-y-6 pb-5 lg:grid-cols-[minmax(0,1fr)_270px]">
        <div className="grid min-w-0 content-start gap-3">
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
            <h3 className="flex flex-wrap items-center gap-2">
              <BloodGroupTag group={data.blood_group} />
              <span>
                {component} issued per day, in units, {place}
              </span>
            </h3>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <span role="status" className="text-[13px] text-ink-2">
                {loading ? 'Updating…' : ''}
              </span>
              <ChartKey
                items={[
                  { label: 'Issued', color: CHART_INK, line: true },
                  { label: 'Forecast', color, line: true, dashed: true },
                ]}
              />
            </div>
          </div>

          <div
            className="bm-chart"
            role="img"
            aria-label={`Line chart of ${data.blood_group} ${component.toLowerCase()} issued per day, followed by the forecast. The values are listed under How good is this forecast.`}
          >
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={points} margin={{ top: 24, right: 12, bottom: 0, left: 0 }}>
                <CartesianGrid stroke={CHART_GRID} vertical={false} />
                <XAxis {...AXIS} dataKey="day" tickFormatter={dayLabel} interval="preserveStartEnd" minTickGap={28} />
                <YAxis {...AXIS} width={34} allowDecimals={false} />
                <Tooltip content={<ChartTip title={dayLabel} format={(v) => plural(v, 'unit')} />} />
                {start && (
                  <ReferenceLine
                    x={start}
                    stroke={CHART_MUTED}
                    label={{ value: 'Forecast starts', position: 'top', fill: CHART_INK, fontSize: 13 }}
                  />
                )}
                <Line dataKey="actual" name="Issued" stroke={CHART_INK} strokeWidth={2} dot={false} isAnimationActive={false} />
                <Line
                  dataKey="forecast"
                  name="Forecast"
                  stroke={color}
                  strokeWidth={2}
                  strokeDasharray="6 4"
                  dot={false}
                  isAnimationActive={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>

          <p className="max-w-[78ch] text-[13px] text-ink-2">
            The history is synthetic, so this says nothing about real-world accuracy.
          </p>
        </div>

        <Supply data={data} />
      </div>

      <DailyFigures data={data} />
    </div>
  )
}

function Accuracy({ evaluation }: { evaluation: ForecastResponse['evaluation'] }) {
  const { held_out_days: days, wma_mae, wma_wape, naive_mae, naive_wape } = evaluation
  return (
    <>
      The forecast is a weighted moving average, so recent days count more.{' '}
      {days > 0 ? (
        <>
          Tested on {plural(days, 'past day')}, it missed the next day by {exact(wma_mae)} units on average (
          {percent(wma_wape)} of units issued). Repeating the previous day’s figure would have missed by {exact(naive_mae)}{' '}
          units ({percent(naive_wape)}), so the forecast is {wma_mae < naive_mae ? 'the better guide' : 'no better'} here.{' '}
        </>
      ) : (
        'There is not enough history yet to measure its error. '
      )}
    </>
  )
}

/** Demand against stock for the chosen selection. */
function Supply({ data }: { data: ForecastResponse }) {
  const risk = RISK[data.shortage_risk]
  const days = data.forecast.length
  return (
    <dl className="grid content-start gap-x-6 gap-y-5 sm:grid-cols-3 lg:grid-cols-1 lg:border-l lg:border-rule lg:pl-6">
      <Fact label="Forecast demand" value={`${num(data.daily_forecast_units)} units a day`}>
        {num(data.horizon_demand_units)} units over the next {days} days
      </Fact>
      <Fact label="Cleared stock" value={plural(data.stock_units, 'unit')}>
        <span className="grid justify-items-start gap-1.5">
          <span>{data.days_of_cover == null ? 'No demand is forecast' : `${plural(data.days_of_cover, 'day')} of cover`}</span>
          <Badge tone={risk.tone}>{risk.label}</Badge>
          <span>High is under 1 day of cover, medium is under 3.</span>
        </span>
      </Fact>
      <Fact
        label={`Next ${days} days without restocking`}
        value={data.projected_shortfall_units > 0 ? `${plural(data.projected_shortfall_units, 'unit')} short` : 'No shortfall'}
      >
        {plural(data.potential_wastage_units, 'unit')} may expire unused
      </Fact>
    </dl>
  )
}

function Fact({ label, value, children }: { label: string; value: string; children: ReactNode }) {
  return (
    <div className="grid content-start gap-0.5">
      <dt className="text-[13px] text-ink-2">{label}</dt>
      <dd className="bm-num text-xl leading-tight font-bold">{value}</dd>
      <dd className="bm-num text-[13px] text-ink-2">{children}</dd>
    </div>
  )
}

function DailyFigures({ data }: { data: ForecastResponse }) {
  return (
    <details className="bm-disclosure">
      <summary>How good is this forecast?</summary>
      <p className="max-w-[78ch] text-ink-2">
        <Accuracy evaluation={data.evaluation} />
      </p>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-x-8 gap-y-5 pt-2 pb-3 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <div>
          <h3>Next {data.forecast.length} days</h3>
          <TableWrap label="Forecast units for each day">
            <table className="bm-table">
              <thead>
                <tr>
                  <th>Day</th>
                  <th className="is-num">Forecast units</th>
                </tr>
              </thead>
              <tbody>
                {data.forecast.map((p) => (
                  <tr key={p.day}>
                    <td>{dayLabel(p.day)}</td>
                    <td className="is-num">{p.wma == null ? 'None' : exact(p.wma)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        </div>
        <div>
          <h3>Last {data.history.length} days</h3>
          <div className="bm-table-wrap max-h-[320px]" role="region" aria-label={`Units issued in the last ${data.history.length} days`} tabIndex={0}>
            <table className="bm-table [&_th]:sticky [&_th]:top-0">
              <thead>
                <tr>
                  <th>Day</th>
                  <th className="is-num">Units issued</th>
                  <th className="is-num">Forecast the day before</th>
                </tr>
              </thead>
              <tbody>
                {[...data.history].reverse().map((p) => (
                  <tr key={p.day}>
                    <td>{dayLabel(p.day)}</td>
                    <td className="is-num">{p.actual}</td>
                    <td className="is-num">{p.wma == null ? 'None' : exact(p.wma)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
      <p className="pb-1 text-[13px] text-ink-2">Method: {data.method}.</p>
    </details>
  )
}
