import type { ReactNode } from 'react'
import type { Tone } from '../../lib/labels'

export function Badge({ children, tone = 'neutral', className = '' }: { children: ReactNode; tone?: Tone; className?: string }) {
  return <span className={`bm-badge bm-badge-${tone} ${className}`}>{children}</span>
}

/** How many entries a list holds, beside its title. */
export function Count({ children }: { children: number }) {
  return <span className="bm-count">{children.toLocaleString()}</span>
}
