import { plural } from '../lib/format'
import { BLOOD_GROUPS, COMPONENTS, COMPONENT_LABEL } from '../lib/labels'
import { readyByGroup } from '../lib/stock'
import type { Coverage, UnitPart } from '../lib/tasks'
import type { InventoryBatch } from '../types/api'
import { BloodGroupTag } from './ui/BloodGroupTag'
import { Panel } from './ui/Panel'

/** One bar for a number of units, split by where they stand. The colours are those of the transfer badges. */
export function CoverBar({ parts, label }: { parts: UnitPart[]; label: string }) {
  return (
    <span className="bm-cover" role="img" aria-label={label}>
      {parts.filter((p) => p.units > 0).map((p) => <span key={p.kind} className={`is-${p.kind}`} style={{ flexGrow: p.units }} />)}
    </span>
  )
}

/** Beside the home page: how far the open requests are. */
export function CoverCard({
  cover: c,
  unplannedLabel,
}: {
  cover: Coverage
  /** What units are called that nobody has looked for yet. */
  unplannedLabel: string
}) {
  if (c.asked === 0) return null
  const missing = c.late + c.open
  const rows: Array<{ kind: UnitPart['kind']; label: string; units: number }> = [
    { kind: 'received', label: 'Received', units: c.received },
    { kind: 'confirmed', label: 'Approved or on the way', units: c.confirmed },
    { kind: 'proposed', label: 'Waiting for approval', units: c.proposed },
  ]
  if (c.unplanned > 0) rows.push({ kind: 'rest', label: unplannedLabel, units: c.unplanned })
  // Before anyone has looked, a zero here would promise too much.
  if (missing > 0 || c.unplanned === 0) rows.push({ kind: 'open', label: c.late > 0 ? 'Missing or too late' : 'No source yet', units: missing })
  return (
    <Panel title="Units asked for">
      <p className="bm-figure">
        <strong>{c.asked.toLocaleString()}</strong> in {plural(c.requests, 'open request')}
      </p>
      <CoverBar parts={rows} label={`${c.asked} units: ${rows.map((r) => `${r.units} ${r.label.toLowerCase()}`).join(', ')}`} />
      <dl className="bm-cover-key">
        {rows.map((r) => (
          <div key={r.kind}>
            <dt><span className={`bm-cover-dot is-${r.kind}`} aria-hidden="true" />{r.label}</dt>
            <dd className={r.kind === 'open' && r.units > 0 ? 'text-critical' : ''}>{r.units.toLocaleString()}</dd>
          </div>
        ))}
      </dl>
    </Panel>
  )
}

/** Beside the home page: what is on the shelf and can be used now. */
export function ReadyStock({ batches, title, note, expiring, onOpenExpiring }: { batches: InventoryBatch[]; title: string; note: string; expiring: number; onOpenExpiring?: () => void }) {
  const data = readyByGroup(batches)
  const components = COMPONENTS.filter((c) => data.some((d) => d.component === c && d.units > 0))
  const link = onOpenExpiring && expiring > 0 && (
    <button type="button" className="bm-link min-h-6 pointer-coarse:min-h-11" onClick={onOpenExpiring}>
      {expiring.toLocaleString()} cleared {expiring === 1 ? 'unit' : 'units'} in your stock {expiring === 1 ? 'expires' : 'expire'} within 72 hours
    </button>
  )
  if (components.length === 0) {
    return (
      <Panel title={title}>
        <p className="text-ink-2">No unit is ready to use now.</p>
        {link && <p className="mt-3">{link}</p>}
      </Panel>
    )
  }
  return (
    <Panel title={title} note={note}>
      <table className="bm-ready">
        <thead>
          <tr>
            <th scope="col">Group</th>
            {components.map((c) => <th key={c} scope="col">{COMPONENT_LABEL[c]}</th>)}
          </tr>
        </thead>
        <tbody>
          {BLOOD_GROUPS.map((group) => (
            <tr key={group}>
              <th scope="row"><BloodGroupTag group={group} /></th>
              {components.map((component) => {
                const units = data.find((d) => d.blood_group === group && d.component === component)?.units ?? 0
                return <td key={component} className={units === 0 ? 'is-none' : ''}>{units.toLocaleString()}</td>
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {link && <p className="mt-3">{link}</p>}
    </Panel>
  )
}
