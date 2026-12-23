import { useRef, useState } from 'react'
import { MapPin } from 'lucide-react'
import { restoreFocus } from '../lib/dom'
import { minutes } from '../lib/format'
import { URGENCY_LABEL, URGENCY_TONE, phenotypes } from '../lib/labels'
import type { BloodRequest, DonorAlert, InstitutionSummary, Role } from '../types/api'
import { Badge } from './ui/Badge'
import { BloodUnits } from './ui/BloodGroupTag'
import { Button } from './ui/Button'
import { EmptyState, Panel } from './ui/Panel'

export function DonorAlertsPanel({
  alerts,
  requests = [],
  institutions,
  role,
  actorInstitutionId,
  onUpdate,
}: {
  alerts: DonorAlert[]
  /** Used for the phenotype a patient needs, which the alert itself does not carry. */
  requests?: BloodRequest[]
  institutions: InstitutionSummary[]
  role: Role
  actorInstitutionId: number
  onUpdate: (id: number, status: 'RESOLVED' | 'CANCELLED') => Promise<void>
}) {
  const [busyId, setBusyId] = useState<number | null>(null)
  const listRef = useRef<HTMLUListElement>(null)
  const name = (id: number) => institutions.find((i) => i.id === id)?.name ?? `Facility #${id}`
  const canAct = (a: DonorAlert) =>
    role === 'NETWORK_ADMIN' || (role === 'HOSPITAL' && a.institution_id === actorInstitutionId)

  const update = async (id: number, status: 'RESOLVED' | 'CANCELLED') => {
    const place = alerts.findIndex((a) => a.id === id)
    setBusyId(id)
    try {
      await onUpdate(id, status)
    } finally {
      setBusyId(null)
      // The alert usually leaves the list. Go to the one now in its place.
      restoreFocus(() => listRef.current?.children[place] ?? listRef.current?.lastElementChild)
    }
  }

  return (
    <Panel
      title="Targeted donor alerts"
      tags={<Badge tone={alerts.length ? 'critical' : 'ok'}>{alerts.length} open</Badge>}
      note="Raised when network stock cannot cover a request."
      ruled
      flush
    >
      {alerts.length === 0 ? (
        <EmptyState title="No open donor alerts">
          They appear after a min-cost flow or CP-SAT plan leaves a request short.
        </EmptyState>
      ) : (
        <ul ref={listRef} className="divide-y divide-rule">
          {alerts.map((a) => (
            <li key={a.id} tabIndex={-1} className="grid gap-2 px-[18px] py-4 max-sm:px-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <BloodUnits group={a.blood_group} component={a.component} units={a.units_needed} />
                <Badge tone={URGENCY_TONE[a.urgency]}>{URGENCY_LABEL[a.urgency]}</Badge>
              </div>
              <p>For {name(a.institution_id)}</p>
              <p className="text-ink-2">
                Donors who can give: <strong className="text-ink">{a.eligible_donor_groups.join(', ')}</strong>
              </p>
              <PhenotypeNeed request={requests.find((r) => r.id === a.request_id)} />
              {a.collection_sites.length > 0 && (
                <ul className="grid gap-1 text-ink-2">
                  {a.collection_sites.map((s) => (
                    <li key={s.institution_id} className="flex items-start gap-1.5">
                      <MapPin size={14} aria-hidden="true" className="mt-[3px] flex-none" />
                      <span>
                        {s.name}
                        {s.eta_minutes != null ? `, ${minutes(s.eta_minutes)} away` : ''}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              {canAct(a) && (
                <div className="mt-1 flex flex-wrap gap-2">
                  <Button disabled={busyId === a.id} onClick={() => void update(a.id, 'RESOLVED')}>Mark donors found</Button>
                  <Button variant="quiet" disabled={busyId === a.id} onClick={() => void update(a.id, 'CANCELLED')}>Cancel alert</Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  )
}

/** The donor groups above come from the blood group alone, so any extra typing the patient needs is said here. */
function PhenotypeNeed({ request }: { request?: BloodRequest }) {
  // A blood bank cannot see other sites' requests, so it is told to ask.
  if (!request) return <p className="text-ink-2">Ask the hospital if the patient needs a specific phenotype.</p>
  if (request.required_phenotype_tags.length === 0) return null
  return (
    <p className="font-semibold text-critical">
      Donors must also match: {phenotypes(request.required_phenotype_tags)}
    </p>
  )
}
