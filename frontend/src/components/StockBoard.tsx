import { BLOOD_GROUPS, COMPONENTS, COMPONENT_LABEL, aboClass } from '../lib/labels'
import type { BloodGroup, UnitsByGroup } from '../types/api'

/** Stock for each blood group, drawn as eight bag labels in their label colours. Rh negative has a reversed strip. */
export function StockBoard({ data }: { data: UnitsByGroup[] }) {
  // Leave out components that nobody in the network holds.
  const components = COMPONENTS.filter((c) => data.some((d) => d.component === c && d.units > 0))
  const units = (group: BloodGroup, component?: string) =>
    data
      .filter((d) => d.blood_group === group && (!component || d.component === component))
      .reduce((sum, d) => sum + d.units, 0)

  return (
    <ul className="bm-board">
      {BLOOD_GROUPS.map((group) => {
        const negative = group.endsWith('-')
        const rh = negative ? 'negative' : 'positive'
        return (
          <li key={group} className={`bm-board-label ${aboClass(group)} ${negative ? 'is-negative' : ''}`}>
            <span className="bm-board-abo" aria-hidden="true">{group.slice(0, -1)}</span>
            <span className="bm-board-rh" aria-hidden="true"><span>Rh </span>{rh}</span>
            <span className="sr-only">{group.slice(0, -1)} {rh}, </span>
            <span className="bm-board-units">
              {components.map((c) => (
                <span key={c}>
                  {COMPONENT_LABEL[c]} <b>{units(group, c)}</b>
                </span>
              ))}
              {components.length === 0 && <span>In stock <b>{units(group)}</b></span>}
            </span>
          </li>
        )
      })}
    </ul>
  )
}
