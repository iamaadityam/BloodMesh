import type { PlanningTab } from '../lib/pages'

/** In the order in which the network admin tells the story. */
const TABS: Array<{ id: PlanningTab; label: string }> = [
  { id: 'plan', label: 'Current plan' },
  { id: 'forecast', label: 'Forecast' },
  { id: 'disruption', label: 'Test a disruption' },
  { id: 'twin', label: 'Digital twin' },
  { id: 'compare', label: 'Compare methods' },
]

export function PlanningTabs({ tab, onSelect }: { tab: PlanningTab; onSelect: (tab: PlanningTab) => void }) {
  return (
    <nav className="bm-tabs" aria-label="Planning">
      {TABS.map((t) => (
        <button key={t.id} type="button" className="bm-tab" aria-current={t.id === tab ? 'page' : undefined} onClick={() => onSelect(t.id)}>
          {t.label}
        </button>
      ))}
    </nav>
  )
}
