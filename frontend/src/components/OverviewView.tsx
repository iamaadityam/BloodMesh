import { useRef, type ComponentProps } from 'react'
import { reducedMotion } from '../lib/dom'
import type { BloodGroup, DashboardData } from '../types/api'
import type { NavTab } from './Layout'
import { NetworkMap } from './NetworkMap'
import { OptimizationHighlight } from './OptimizationHighlight'
import { StockBoard } from './StockBoard'
import { Panel } from './ui/Panel'
import { WorkflowPipeline, type PipelineStats } from './WorkflowPipeline'

interface OverviewViewProps {
  dashboard: DashboardData | null
  /** Overrides the dashboard's figure for a single facility. */
  freeToShare?: number
  pipeline: PipelineStats
  plan: Omit<ComponentProps<typeof OptimizationHighlight>, 'map'>
  map: ComponentProps<typeof NetworkMap>
  onNavigate: (tab: NavTab) => void
  onOpenGroup: (group: BloodGroup) => void
}

export function OverviewView({ dashboard, freeToShare, pipeline, plan, map, onNavigate, onOpenGroup }: OverviewViewProps) {
  const planRef = useRef<HTMLDivElement>(null)

  const openStage = (tab: NavTab) => {
    if (tab !== 'overview') return onNavigate(tab)
    // The planner is on this page, so its stage scrolls and moves focus to it instead of navigating.
    planRef.current?.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' })
    planRef.current?.focus({ preventScroll: true })
  }

  return (
    <div className="bm-stack">
      <div>
        <Figures dashboard={dashboard} freeToShare={freeToShare} onNavigate={onNavigate} />
        <WorkflowPipeline stats={pipeline} onNavigate={openStage} />
      </div>

      <div ref={planRef} tabIndex={-1} className="scroll-mt-20">
        <OptimizationHighlight {...plan} map={<NetworkMap {...map} />} />
      </div>

      {dashboard && (
        <Panel
          title="Stock by blood group"
          note={`Units ${plan.role === 'NETWORK_ADMIN' ? 'across the network' : 'at your facility'} that are cleared for use and not reserved. Choose a group to see its batches.`}
        >
          <StockBoard data={dashboard.units_by_group} onSelect={onOpenGroup} />
        </Panel>
      )}
    </div>
  )
}

function Figures({ dashboard, freeToShare, onNavigate }: { dashboard: DashboardData | null; freeToShare?: number; onNavigate: (tab: NavTab) => void }) {
  const unmet = dashboard?.unmet_units ?? 0
  const critical = dashboard?.critical_open_requests ?? 0
  const expiring = dashboard?.near_expiry_units ?? 0
  const items: Array<{ label: string; value: number; note: string; tab: NavTab; tone?: string }> = [
    { label: 'Still needed', value: unmet, note: 'units on open requests', tab: 'requests', tone: unmet > 0 ? 'text-critical' : '' },
    { label: 'Critical requests', value: critical, note: 'open now', tab: 'requests', tone: critical > 0 ? 'text-critical' : '' },
    { label: 'Expiring within 72 hours', value: expiring, note: 'units to use or move', tab: 'inventory', tone: expiring > 0 ? 'text-warn' : '' },
    { label: 'Free to share', value: freeToShare ?? dashboard?.transferable_units ?? 0, note: `of ${dashboard?.total_units ?? 0} units in stock`, tab: 'inventory' },
  ]
  return (
    <div className="bm-figures">
      {items.map((i) => (
        <button key={i.label} type="button" onClick={() => onNavigate(i.tab)}>
          <span>{i.label}</span>
          <strong className={i.tone}>{i.value.toLocaleString()}</strong>
          <span className="text-ink-2">{i.note}</span>
        </button>
      ))}
    </div>
  )
}
