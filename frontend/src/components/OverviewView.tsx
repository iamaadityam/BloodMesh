import { useRef, type ComponentProps } from 'react'
import { AlertTriangle, Info } from 'lucide-react'
import { reducedMotion } from '../lib/dom'
import type { BloodGroup, DashboardAlert, DashboardData, UnitsByGroup } from '../types/api'
import { AllocationBreakdown } from './AllocationBreakdown'
import { DonorAlertsPanel } from './DonorAlertsPanel'
import type { NavTab } from './Layout'
import { NetworkMap } from './NetworkMap'
import { OptimizationHighlight } from './OptimizationHighlight'
import { StockBoard } from './StockBoard'
import { Panel } from './ui/Panel'
import { WorkflowPipeline, type PipelineStats } from './WorkflowPipeline'

/** Alerts whose content already stands on this page as a figure or in the demo notice. */
const ALREADY_SHOWN = [/critical synthetic request/i, /expire within 72 hours/i, /inventory is synthetic demo data/i]

interface OverviewViewProps {
  dashboard: DashboardData | null
  /** Units that have not expired, reserved ones included. */
  inStock: number
  /** Overrides the dashboard's figure for a single facility. */
  freeToShare?: number
  /** Cleared units that are still in date and expire within 72 hours. */
  expiringSoon: number
  /** Counted from the batches, like the board on the stock page. */
  stock: UnitsByGroup[]
  pipeline: PipelineStats
  plan: Omit<ComponentProps<typeof OptimizationHighlight>, 'map'>
  map: ComponentProps<typeof NetworkMap>
  donors: ComponentProps<typeof DonorAlertsPanel>
  onNavigate: (tab: NavTab) => void
  onOpenGroup: (group: BloodGroup) => void
}

export function OverviewView({ dashboard, freeToShare, inStock, expiringSoon, stock, pipeline, plan, map, donors, onNavigate, onOpenGroup }: OverviewViewProps) {
  const planRef = useRef<HTMLDivElement>(null)
  const alerts = (dashboard?.alerts ?? []).filter((a) => !ALREADY_SHOWN.some((p) => p.test(a.text)))
  const breakdown = plan.latestRun?.allocation_breakdown ?? []

  const openStage = (tab: NavTab) => {
    if (tab !== 'overview') return onNavigate(tab)
    // The planner is on this page, so its stage scrolls and moves focus to it instead of navigating.
    planRef.current?.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' })
    planRef.current?.focus({ preventScroll: true })
  }

  return (
    <div className="bm-stack">
      <div>
        <Figures dashboard={dashboard} freeToShare={freeToShare} inStock={inStock} expiring={expiringSoon} onNavigate={onNavigate} />
        <WorkflowPipeline stats={pipeline} onNavigate={openStage} />
      </div>

      {alerts.length > 0 && <Alerts alerts={alerts} />}

      <div ref={planRef} tabIndex={-1} className="scroll-mt-20">
        <OptimizationHighlight {...plan} map={<NetworkMap {...map} />} />
      </div>

      <div className={breakdown.length > 0 ? 'bm-split' : ''}>
        {breakdown.length > 0 && <AllocationBreakdown key={plan.latestRun?.id} rows={breakdown} strategy={plan.latestRun?.strategy} />}
        <DonorAlertsPanel {...donors} />
      </div>

      {dashboard && (
        <Panel
          title="Stock by blood group"
          note={`Units ${plan.role === 'NETWORK_ADMIN' ? 'across the network' : 'at your facility'} that are not expired or reserved, cleared for use or not. Choose a group to see its batches.`}
        >
          <StockBoard data={stock} onSelect={onOpenGroup} />
        </Panel>
      )}
    </div>
  )
}

function Figures({ dashboard, freeToShare, inStock, expiring, onNavigate }: { dashboard: DashboardData | null; freeToShare?: number; inStock: number; expiring: number; onNavigate: (tab: NavTab) => void }) {
  const unmet = dashboard?.unmet_units ?? 0
  const critical = dashboard?.critical_open_requests ?? 0
  const items: Array<{ label: string; value: number; note: string; tab: NavTab; tone?: string }> = [
    { label: 'Still needed', value: unmet, note: 'units on open requests', tab: 'requests', tone: unmet > 0 ? 'text-critical' : '' },
    { label: 'Critical requests', value: critical, note: 'open now', tab: 'requests', tone: critical > 0 ? 'text-critical' : '' },
    { label: 'Expiring within 72 hours', value: expiring, note: 'units to use or move', tab: 'inventory', tone: expiring > 0 ? 'text-warn' : '' },
    { label: 'Free to share', value: freeToShare ?? dashboard?.transferable_units ?? 0, note: `of ${inStock.toLocaleString()} units in stock`, tab: 'inventory' },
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

function Alerts({ alerts }: { alerts: DashboardAlert[] }) {
  return (
    <section aria-label="Network alerts" className="grid gap-2">
      {alerts.map((a) => (
        <p key={a.text} className={`bm-callout ${a.severity === 'CRITICAL' ? 'bm-callout-critical' : a.severity === 'WARNING' ? 'bm-callout-warn' : ''}`}>
          {a.severity === 'INFO' ? <Info size={16} aria-label="Note" /> : <AlertTriangle size={16} aria-label={a.severity === 'CRITICAL' ? 'Critical' : 'Warning'} />}
          <span>{a.text}</span>
        </p>
      ))}
    </section>
  )
}
