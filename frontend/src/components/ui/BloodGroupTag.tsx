import { COMPONENT_LABEL } from '../../lib/labels'
import type { BloodGroup, ComponentType } from '../../types/api'

/**
 * A blood group set like a printed bag label: Rh positive is solid ink on white, Rh negative is
 * reversed, so the two cannot be confused at a glance.
 */
export function BloodGroupTag({ group }: { group: BloodGroup }) {
  const negative = group.endsWith('-')
  return (
    <span
      role="img"
      aria-label={`${group.slice(0, -1)} ${negative ? 'negative' : 'positive'}`}
      className={`bm-group ${negative ? 'is-negative' : ''}`}
    >
      <span aria-hidden="true">{group.replace('-', '−')}</span>
    </span>
  )
}

/** "[O−] 4 × Platelets": the group, how many units, and which component. */
export function BloodUnits({ group, component, units }: { group: BloodGroup; component: ComponentType; units?: number }) {
  return (
    <span className="bm-unit">
      <BloodGroupTag group={group} />
      <span>
        {units != null && <strong>{units} × </strong>}
        {COMPONENT_LABEL[component] ?? component}
      </span>
    </span>
  )
}
