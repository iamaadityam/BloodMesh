import type { ReactNode } from 'react'
import { Inbox, type LucideIcon } from 'lucide-react'

interface PanelProps {
  title: ReactNode
  /** Badges shown beside the title. */
  tags?: ReactNode
  note?: ReactNode
  actions?: ReactNode
  /** Accessible name; defaults to the title when that is plain text. */
  label?: string
  /** Rule between the header and the body. */
  ruled?: boolean
  /** Skip body padding, for tables and maps that run edge to edge. */
  flush?: boolean
  className?: string
  children?: ReactNode
}

export function Panel({ title, tags, note, actions, label, ruled, flush, className = '', children }: PanelProps) {
  return (
    <section
      aria-label={label ?? (typeof title === 'string' ? title : undefined)}
      className={`bm-panel ${ruled ? 'bm-panel-ruled' : ''} ${className}`}
    >
      <header className="bm-panel-head">
        <div>
          <div className="bm-panel-title">
            <h2>{title}</h2>
            {tags}
          </div>
          {note && <p className="bm-panel-note">{note}</p>}
        </div>
        {actions && <div className="bm-panel-actions">{actions}</div>}
      </header>
      {children != null && children !== false && (flush ? children : <div className="bm-panel-body">{children}</div>)}
    </section>
  )
}

export function EmptyState({ title, children, action, icon: Icon = Inbox }: { title: string; children?: ReactNode; action?: ReactNode; icon?: LucideIcon }) {
  return (
    <div className="bm-empty">
      <Icon size={30} strokeWidth={1.5} aria-hidden="true" />
      <strong>{title}</strong>
      {children && <p>{children}</p>}
      {action}
    </div>
  )
}
