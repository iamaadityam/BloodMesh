import { ChartSpline, GitCompareArrows, Layers, Route, TrafficCone, type LucideIcon } from 'lucide-react'
import type { PlanningTab } from '../lib/pages'

/** In the order in which the network admin tells the story. */
const TABS: Array<{ id: PlanningTab; label: string; icon: LucideIcon }> = [
  { id: 'plan', label: 'Current plan', icon: Route },
  { id: 'forecast', label: 'Forecast', icon: ChartSpline },
  { id: 'disruption', label: 'Test a disruption', icon: TrafficCone },
  { id: 'twin', label: 'Digital twin', icon: Layers },
  { id: 'compare', label: 'Compare methods', icon: GitCompareArrows },
]

export function PlanningTabs({ tab, onSelect }: { tab: PlanningTab; onSelect: (tab: PlanningTab) => void }) {
  return (
    <nav className="bm-tabs" aria-label="Planning">
      {TABS.map(({ icon: Icon, ...t }) => (
        <button key={t.id} type="button" className="bm-tab" aria-current={t.id === tab ? 'page' : undefined} onClick={() => onSelect(t.id)}>
          <Icon size={17} strokeWidth={1.9} aria-hidden="true" />
          {t.label}
        </button>
      ))}
    </nav>
  )
}
