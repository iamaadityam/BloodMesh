import { BLOOD_GROUPS, COMPONENTS, COMPONENT_LABEL } from '../lib/labels'
import type { BloodGroup, UnitsByGroup } from '../types/api'

/**
 * Stock for each blood group, drawn as eight bag labels: Rh-positive letters are solid, Rh-negative
 * letters are outlined over a reversed strip. With `onSelect` the labels act as a filter.
 */
export function StockBoard({
  data,
  selected,
  onSelect,
}: {
  data: UnitsByGroup[]
  selected?: BloodGroup | ''
  onSelect?: (group: BloodGroup) => void
}) {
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
        const total = units(group)
        const content = (
          <>
            <span className="bm-board-abo" aria-hidden="true">{group.slice(0, -1)}</span>
            <span className="bm-board-rh" aria-hidden="true">Rh {rh}</span>
            <span className="sr-only">{group.slice(0, -1)} {rh}, </span>
            <span className="bm-board-units">
              {components.map((c) => (
                <span key={c}>
                  {COMPONENT_LABEL[c]} <b>{units(group, c)}</b>
                </span>
              ))}
              {components.length === 0 && <span>In stock <b>{total}</b></span>}
            </span>
          </>
        )
        const className = `bm-board-label ${negative ? 'is-negative' : ''}`
        return (
          <li key={group}>
            {onSelect ? (
              <button type="button" className={className} aria-pressed={selected === undefined ? undefined : selected === group} onClick={() => onSelect(group)}>
                {content}
              </button>
            ) : (
              <div className={className}>{content}</div>
            )}
          </li>
        )
      })}
    </ul>
  )
}
