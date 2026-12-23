import { useState } from 'react'
import { plural, remaining } from '../lib/format'
import type { ExpiringRiskItem, InstitutionSummary, ProjectedShortageItem, RisksResponse } from '../types/api'
import { Badge, DemoBadge } from './ui/Badge'
import { BloodUnits } from './ui/BloodGroupTag'
import { Button } from './ui/Button'
import { Segments } from './ui/Field'
import { EmptyState, Panel } from './ui/Panel'
import { TableWrap } from './ui/TableWrap'

const HORIZONS = [24, 48, 72, 120]
const FIRST_ROWS = 15
const MORE_ROWS = 50

interface RisksForecastViewProps {
  risks: RisksResponse | null
  institutions: InstitutionSummary[]
  /** The look-ahead time that `risks` was loaded for. */
  loadedHours: number
  /** The look-ahead time chosen now. */
  horizonHours: number
  onChangeHorizon: (hours: number) => void
}

export function RisksForecastView({ risks, institutions, loadedHours, horizonHours, onChangeHorizon }: RisksForecastViewProps) {
  const facility = (id: number) => institutions.find((i) => i.id === id)?.name ?? `Facility #${id}`

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-5 sm:gap-7 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <Shortages
        rows={risks?.projected_shortages ?? null}
        facility={facility}
        hours={loadedHours}
        horizonHours={horizonHours}
        onChangeHorizon={onChangeHorizon}
      />
      <Expiring rows={risks?.expiring ?? null} facility={facility} hours={loadedHours} />
    </div>
  )
}

function Shortages({
  rows,
  facility,
  hours,
  horizonHours,
  onChangeHorizon,
}: {
  rows: ProjectedShortageItem[] | null
  facility: (id: number) => string
  hours: number
  horizonHours: number
  onChangeHorizon: (hours: number) => void
}) {
  const [limit, setLimit] = useState(FIRST_ROWS)
  const units = (rows ?? []).reduce((sum, s) => sum + s.projected_gap_units, 0)

  return (
    <Panel
      title="Projected shortages"
      tags={<DemoBadge />}
      note="Forecast demand plus each facility’s reserve, less its cleared units that are not reserved for a transfer. Largest first."
      flush
      actions={
        <>
          <span className="text-[13px] font-semibold text-ink-2" aria-hidden="true">Look ahead</span>
          <Segments
            label="Look ahead"
            options={HORIZONS.map((h) => ({ value: h, label: `${h} h` }))}
            value={horizonHours}
            onValue={onChangeHorizon}
          />
        </>
      }
    >
      {!rows ? (
        <Loading>Loading shortages…</Loading>
      ) : rows.length === 0 ? (
        <EmptyState title={`No shortages projected in the next ${hours} hours`}>
          Current stock covers the forecast demand and each facility’s reserve.
          {hours < HORIZONS[HORIZONS.length - 1] && ' Choose a longer time to look further ahead.'}
        </EmptyState>
      ) : (
        <>
          <p className="px-[18px] pb-3 max-sm:px-4" aria-live="polite">
            <strong>{plural(rows.length, 'projected shortage')}</strong> in the next {hours} hours,{' '}
            {plural(units, 'unit')} in total.
          </p>
          <TableWrap label="Projected shortages">
            <table className="bm-table bm-table-stack">
              <thead>
                <tr>
                  <th>Facility</th>
                  <th>Blood</th>
                  <th className="is-num">Units short</th>
                </tr>
              </thead>
              <tbody>
                {rows.slice(0, limit).map((s) => (
                  <tr key={`${s.institution_id}-${s.component}-${s.blood_group}`}>
                    <td data-label="Facility" className="font-semibold">{facility(s.institution_id)}</td>
                    <td data-label="Blood">
                      <BloodUnits group={s.blood_group} component={s.component} />
                    </td>
                    <td data-label="Units short" className="is-num font-bold">{s.projected_gap_units.toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
          <MoreRows shown={limit} total={rows.length} onMore={() => setLimit(limit + MORE_ROWS)} />
        </>
      )}
    </Panel>
  )
}

function Expiring({ rows, facility, hours }: { rows: ExpiringRiskItem[] | null; facility: (id: number) => string; hours: number }) {
  const [limit, setLimit] = useState(FIRST_ROWS)
  const soonest = [...(rows ?? [])].sort((a, b) => a.hours_to_expiry - b.hours_to_expiry)
  const units = soonest.reduce((sum, e) => sum + e.units, 0)

  return (
    <Panel
      title="Expiring stock"
      tags={<DemoBadge />}
      note="Use or move the soonest first. Lists units that are cleared for use and not reserved for a transfer."
      flush
    >
      {!rows ? (
        <Loading>Loading expiring stock…</Loading>
      ) : rows.length === 0 ? (
        <EmptyState title={`No units to use or move in the next ${hours} hours`}>
          {hours < HORIZONS[HORIZONS.length - 1]
            ? 'Choose a longer time under Projected shortages to look further ahead.'
            : 'Batches appear here as their expiry date gets closer.'}
        </EmptyState>
      ) : (
        <>
          <p className="px-[18px] pb-3 max-sm:px-4">
            <strong>{plural(rows.length, 'batch', 'batches')}</strong> {rows.length === 1 ? 'expires' : 'expire'} in the next{' '}
            {hours} hours, {plural(units, 'unit')} in total. {urgentSummary(soonest, hours)}
          </p>
          <TableWrap label="Expiring stock">
            <table className="bm-table bm-table-stack">
              <thead>
                <tr>
                  <th>Facility</th>
                  <th>Blood</th>
                  <th className="is-num">Units</th>
                  <th className="is-num">Expires in</th>
                  <th className="is-num">Batch</th>
                </tr>
              </thead>
              <tbody>
                {soonest.slice(0, limit).map((e) => (
                  <tr key={e.batch_id}>
                    <td data-label="Facility" className="font-semibold">{facility(e.institution_id)}</td>
                    <td data-label="Blood">
                      <BloodUnits group={e.blood_group} component={e.component} />
                    </td>
                    <td data-label="Units" className="is-num font-bold">{e.units.toLocaleString()}</td>
                    <td data-label="Expires in" className="is-num">
                      <Badge tone={e.hours_to_expiry < 24 ? 'critical' : e.hours_to_expiry < 72 ? 'warn' : 'neutral'}>
                        {remaining(e.hours_to_expiry)}
                      </Badge>
                    </td>
                    <td data-label="Batch" className="is-num text-ink-2">#{e.batch_id}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
          <MoreRows shown={limit} total={rows.length} onMore={() => setLimit(limit + MORE_ROWS)} />
        </>
      )}
    </Panel>
  )
}

/** How many batches fall under the 24 and 72 hour marks that colour the table, if the list goes beyond them. */
function urgentSummary(rows: ExpiringRiskItem[], hours: number) {
  const day = hours > 24 ? rows.filter((e) => e.hours_to_expiry < 24).length : 0
  const threeDays = hours > 72 ? rows.filter((e) => e.hours_to_expiry >= 24 && e.hours_to_expiry < 72).length : 0
  const have = (n: number) => (n === 1 ? 'has' : 'have')
  if (day && threeDays) return `${day} ${have(day)} under 24 hours left, and ${threeDays} more ${have(threeDays)} under 72 hours.`
  if (day) return `${day} ${have(day)} under 24 hours left.`
  if (threeDays) return `${threeDays} ${have(threeDays)} under 72 hours left.`
  return ''
}

function MoreRows({ shown, total, onMore }: { shown: number; total: number; onMore: () => void }) {
  if (total <= FIRST_ROWS) return null
  const left = total - shown
  return (
    <div className="bm-table-foot">
      <span role="status">
        Showing {Math.min(shown, total)} of {total}
      </span>
      {left > 0 && <Button onClick={onMore}>Show {Math.min(MORE_ROWS, left)} more</Button>}
    </div>
  )
}

function Loading({ children }: { children: string }) {
  return (
    <div role="status" className="flex min-h-[200px] items-center justify-center gap-3 text-ink-2">
      <span className="bm-spinner" aria-hidden="true" />
      {children}
    </div>
  )
}
