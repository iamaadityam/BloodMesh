import type { ReactNode } from 'react'
import type { Tone } from '../../lib/labels'

export function Badge({ children, tone = 'neutral', className = '' }: { children: ReactNode; tone?: Tone; className?: string }) {
  return <span className={`bm-badge bm-badge-${tone} ${className}`}>{children}</span>
}

/** Marks a panel whose figures are synthetic. */
export function DemoBadge() {
  return (
    <Badge>
      <span className="bm-constant">DEMO DATA</span>
    </Badge>
  )
}
