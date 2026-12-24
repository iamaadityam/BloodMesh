import { useState } from 'react'
import { ShieldCheck } from 'lucide-react'
import { COMPONENT_LABEL, URGENCY_LABEL, URGENCY_TONE } from '../lib/labels'
import { minutes, plural, shortDate } from '../lib/format'
import type { AllocationBreakdownRow, Strategy } from '../types/api'
import { Badge } from './ui/Badge'
import { BloodUnits } from './ui/BloodGroupTag'
import { Select } from './ui/Field'
import { Panel } from './ui/Panel'
import { TableWrap } from './ui/TableWrap'

/** Plans that weigh expiry when they choose stock. The others use it only to break ties, if at all. */
const PREFERS_SOONER_EXPIRY = new Set<Strategy>(['MIN_COST_FLOW', 'BLOODMESH', 'FEFO_ONLY'])

/** Per-request split across supplying banks, with how each source compares. */
export function AllocationBreakdown({ rows, strategy }: { rows: AllocationBreakdownRow[]; strategy?: Strategy }) {
  const sorted = [...rows].sort(
    (a, b) => b.units_allocated - a.units_allocated || a.request_id - b.request_id,
  )
  const [selected, setSelected] = useState<number | null>(sorted[0]?.request_id ?? null)
  const row = sorted.find((r) => r.request_id === selected) ?? sorted[0]
  if (!row) return null
  const open = row.units_requested - row.units_allocated

  return (
    <Panel
      title="Split across blood banks"
      label="Split across blood banks"
      note="Which facilities supply each request, and how each source compares."
      flush
      actions={
        <Select
          auto
          aria-label="Select request breakdown"
          value={row.request_id}
          onValue={(v) => setSelected(Number(v))}
          options={sorted.map((r) => ({
            value: r.request_id,
            label: `#${r.request_id} ${r.institution_name}: ${r.units_allocated} of ${r.units_requested} ${r.blood_group} ${COMPONENT_LABEL[r.component].toLowerCase()}`,
          }))}
        />
      }
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-[18px] pb-3 max-sm:px-4">
        <BloodUnits group={row.blood_group} component={row.component} units={row.units_allocated} />
        <span className="text-ink-2">for {row.institution_name}</span>
        <Badge tone={URGENCY_TONE[row.urgency]}>{URGENCY_LABEL[row.urgency]}</Badge>
      </div>
      <TableWrap label="Facilities supplying this request">
        <table className="bm-table bm-table-stack">
          <thead>
            <tr>
              <th>Supplied by</th>
              <th>Units</th>
              <th className="is-num">Travel time</th>
              <th>Expires</th>
              <th>How it compares</th>
            </tr>
          </thead>
          <tbody>
            {row.lines.map((line) => (
              <tr key={`${line.source_id}-${line.blood_group}-${line.expires_at}`}>
                <td data-label="Supplied by" className="font-semibold">{line.source_name}</td>
                <td data-label="Units" className="bm-num whitespace-nowrap">
                  {line.units} {line.units === 1 ? 'unit' : 'units'} ({line.blood_group})
                </td>
                <td data-label="Travel time" className="is-num">{minutes(line.eta_minutes)}</td>
                <td data-label="Expires" className="bm-num whitespace-nowrap">{shortDate(line.expires_at)}</td>
                <td data-label="How it compares" className="text-ink-2">{line.reason}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td data-label="">Total</td>
              <td data-label="Units" className="bm-num whitespace-nowrap">{plural(row.units_allocated, 'unit')}</td>
              <td data-label="Average travel time" className="is-num">{minutes(row.avg_eta_minutes)} avg</td>
              <td data-label="Blood group safety" colSpan={2}>
                <span className="inline-flex flex-wrap items-center gap-x-4 gap-y-1">
                  <span className="inline-flex items-center gap-1.5 text-ok">
                    <ShieldCheck size={15} aria-hidden="true" /> {row.compatible_pct}% ABO/Rh safe
                  </span>
                  <span>{row.exact_match ? `Exact ${row.units_requested}-unit match` : `${plural(open, 'unit')} still open`}</span>
                </span>
              </td>
            </tr>
          </tfoot>
        </table>
      </TableWrap>
      <p className="border-t border-rule px-[18px] py-3 text-[13px] text-ink-2 max-sm:px-4">
        Only compatible groups can be matched.
        {strategy && PREFERS_SOONER_EXPIRY.has(strategy) && ' Stock that expires sooner is preferred.'} No facility drops
        below its reserve, so a large request may draw a few units from several places.
      </p>
    </Panel>
  )
}
