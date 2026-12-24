import { useState } from 'react'
import { minutes, plural } from '../lib/format'
import { phenotypes } from '../lib/labels'
import type { DonorAlert, InstitutionSummary } from '../types/api'
import { Badge } from './ui/Badge'
import { BloodUnits } from './ui/BloodGroupTag'
import { Button } from './ui/Button'

export type UpdateAlert = (id: number, status: 'RESOLVED' | 'CANCELLED') => Promise<void>

/** Who could give the units that no stock covers, and where. */
export function DonorCall({ alert: a, onUpdate }: { alert: DonorAlert; onUpdate?: UpdateAlert }) {
  const [busy, setBusy] = useState(false)
  const close = async (status: 'RESOLVED' | 'CANCELLED') => {
    if (!onUpdate) return
    setBusy(true)
    try {
      await onUpdate(a.id, status)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="grid gap-2">
      <p>
        Donors who can give: <strong>{a.eligible_donor_groups.map((g) => g.replace('-', '−')).join(', ')}</strong>
      </p>
      {/* The donor groups come from the blood group alone. */}
      {a.required_phenotype_tags.length > 0 && (
        <p className="font-semibold text-critical">Donors must also match: {phenotypes(a.required_phenotype_tags)}</p>
      )}
      {a.collection_sites.length > 0 && (
        <p>
          Where they can give:{' '}
          {a.collection_sites.map((s) => `${s.name}${s.eta_minutes != null ? ` (${minutes(s.eta_minutes)} away)` : ''}`).join(', ')}
        </p>
      )}
      {a.units_awaiting_approval > 0 && (
        <p>
          {a.units_needed > 0
            ? `Proposed transfers cover ${plural(a.units_awaiting_approval, 'more unit')}, if they are approved.`
            : 'Proposed transfers cover these units, if they are approved.'}
        </p>
      )}
      {onUpdate && (
        <>
          <div className="bm-actions">
            <Button disabled={busy} onClick={() => void close('RESOLVED')}>Donors found</Button>
            <Button variant="quiet" disabled={busy} onClick={() => void close('CANCELLED')}>Cancel donor call</Button>
          </div>
          <p className="text-[13px] text-ink-2">Both close this call for donors. The request stays open until units arrive.</p>
        </>
      )}
    </div>
  )
}

/** For blood banks: calls for donors who can give at their site. Only the hospital or the admin can close one. */
export function DonorsNearby({ alerts, institutions }: { alerts: DonorAlert[]; institutions: InstitutionSummary[] }) {
  if (alerts.length === 0) return null
  return (
    <details className="bm-disclosure bm-section">
      <summary>Donors needed near you ({alerts.length})</summary>
      <ul>
        {alerts.map((a) => (
          <li key={a.id} className="bm-task bm-task-body">
            <div className="bm-task-title">
              <BloodUnits group={a.blood_group} component={a.component} units={a.units_needed || a.units_awaiting_approval} />
              <span>for {institutions.find((i) => i.id === a.institution_id)?.name ?? `Facility #${a.institution_id}`}</span>
              {a.urgency === 'CRITICAL' && <Badge tone="critical">Critical</Badge>}
            </div>
            <DonorCall alert={a} />
          </li>
        ))}
      </ul>
    </details>
  )
}
