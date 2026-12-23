import { plural } from '../lib/format'
import type { NavTab } from './Layout'

export interface PipelineStats {
  stockUnits: number
  projectedGaps: number | null
  horizonHours: number
  lastRunFulfilled: number | null
  lastRunRequested: number | null
  solverLabel: string | null
  recommendedTransfers: number
  openDonorAlerts: number
  pendingApproval: number
}

const STAGES: Array<{ key: string; title: string; caption: string; tab: NavTab }> = [
  { key: 'inventory', title: 'Inventory data', caption: 'Live stock, groups, expiry', tab: 'inventory' },
  { key: 'forecast', title: 'Forecasting', caption: 'Weighted moving average', tab: 'risks' },
  { key: 'optimize', title: 'Optimization engine', caption: 'Min-cost max-flow, hard rules', tab: 'overview' },
  { key: 'redistribute', title: 'Redistribution / donations', caption: 'Transfers, or donor alerts for the rest', tab: 'transfers' },
  { key: 'approve', title: 'Staff approval', caption: 'People sign off every dispatch', tab: 'transfers' },
]

export function WorkflowPipeline({
  stats,
  onNavigate,
}: {
  stats: PipelineStats
  onNavigate: (tab: NavTab) => void
}) {
  const value: Record<string, string> = {
    inventory: plural(stats.stockUnits, 'unit'),
    forecast: stats.projectedGaps == null ? '—' : `${plural(stats.projectedGaps, 'projected gap')} / ${stats.horizonHours} h`,
    optimize:
      stats.lastRunRequested == null
        ? 'Not run yet'
        : `${stats.lastRunFulfilled}/${stats.lastRunRequested} units matched`,
    redistribute: `${plural(stats.recommendedTransfers, 'transfer')} · ${plural(stats.openDonorAlerts, 'donor alert')}`,
    approve: `${stats.pendingApproval} awaiting review`,
  }
  return (
    <section aria-label="Coordination workflow">
      <ol className="bm-flow">
        {STAGES.map((stage) => (
          <li key={stage.key}>
            <button type="button" onClick={() => onNavigate(stage.tab)}>
              <span className="bm-flow-title">{stage.title}</span>
              <strong>{value[stage.key]}</strong>
              <span className="bm-flow-caption">
                {stage.key === 'optimize' && stats.solverLabel ? stats.solverLabel : stage.caption}
              </span>
            </button>
          </li>
        ))}
      </ol>
    </section>
  )
}
