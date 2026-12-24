import { COMPONENT_LABEL, aboClass } from '../../lib/labels'
import type { BloodGroup, ComponentType } from '../../types/api'

/**
 * A blood group set like a bag label: the letter on its label colour, then the Rh sign. A negative sign
 * is white on ink, so O− and O+ cannot be confused at a glance or without colour.
 */
export function BloodGroupTag({ group }: { group: BloodGroup }) {
  const negative = group.endsWith('-')
  return (
    <span
      role="img"
      aria-label={`${group.slice(0, -1)} ${negative ? 'negative' : 'positive'}`}
      className={`bm-group ${aboClass(group)} ${negative ? 'is-negative' : ''}`}
    >
      <span aria-hidden="true">{group.slice(0, -1)}</span>
      <span aria-hidden="true">{negative ? '−' : '+'}</span>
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
