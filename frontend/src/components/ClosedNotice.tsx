import { AlertTriangle } from 'lucide-react'
import { closedReason } from '../lib/tasks'
import type { InstitutionSummary } from '../types/api'

/** No plan sends blood to a facility that is closed or unlicensed, however much stock there is. */
export function ClosedNotice({ facility }: { facility?: InstitutionSummary }) {
  const reason = closedReason(facility)
  if (!facility || !reason) return null
  return (
    <p className="bm-callout bm-callout-critical">
      <AlertTriangle size={16} aria-hidden="true" />
      <span>
        {facility.name} {reason}, so BloodMesh cannot send blood there. For blood, contact a supplier directly.
      </span>
    </p>
  )
}
