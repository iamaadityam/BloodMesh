import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  ChartSpline,
  ChevronDown,
  CircleHelp,
  ClipboardList,
  Droplets,
  Ellipsis,
  History,
  House,
  ReceiptIndianRupee,
  Route,
  ScrollText,
  SlidersHorizontal,
  type LucideIcon,
} from 'lucide-react'
import { menuEntry, menuFor, type Page, type PageLink } from '../lib/pages'
import type { ActorContext, HealthResponse, InstitutionSummary, Role } from '../types/api'
import { ConfirmButton } from './ui/Confirm'

interface LayoutProps {
  page: Page
  onSelectPage: (page: Page) => void
  /** Work waiting on the home page, shown beside its name. */
  waiting?: number
  hasRequests: boolean
  actor: ActorContext
  onChangeActor: (next: ActorContext) => void
  institutions: InstitutionSummary[]
  /** Undefined until the first answer, null when the API could not be reached. */
  health: HealthResponse | null | undefined
  onResetDemo: () => Promise<void>
  resetting: boolean
  children: ReactNode
}

const PAGE_ICON: Partial<Record<Page, LucideIcon>> = {
  home: House,
  requests: ClipboardList,
  stock: Droplets,
  planning: Route,
  forecast: ChartSpline,
  past: History,
  fees: ReceiptIndianRupee,
  activity: ScrollText,
  settings: SlidersHorizontal,
  guide: CircleHelp,
}

function PageIcon({ page }: { page: Page }) {
  const Icon = PAGE_ICON[page]
  return Icon ? <Icon size={18} strokeWidth={1.9} aria-hidden="true" /> : null
}

function Wordmark() {
  return (
    <span className="bm-wordmark">
      {/* Two facilities joined through a drop: supply moving across the mesh. */}
      <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path d="M12 1.6c4.4 5 7.6 8.8 7.6 12.9a7.6 7.6 0 0 1-15.2 0C4.4 10.4 7.6 6.6 12 1.6Z" fill="#ee4256" />
        <path d="m9.2 17 5.6-4.8" stroke="#fff" strokeWidth="1.7" />
        <circle cx="9.2" cy="17" r="2" fill="#fff" />
        <circle cx="14.8" cy="12.2" r="2" fill="#fff" />
      </svg>
      BloodMesh
    </span>
  )
}

export function Layout({ page, onSelectPage, waiting = 0, hasRequests, actor, onChangeActor, institutions, health, onResetDemo, resetting, children }: LayoutProps) {
  const mainRef = useRef<HTMLElement>(null)
  const { main, more } = menuFor(actor.role, hasRequests)
  const current = menuEntry(actor.role, page)

  const banks = institutions.filter((i) => i.type === 'BLOOD_BANK')
  const hospitals = institutions.filter((i) => i.type === 'HOSPITAL')
  const viewer = `${actor.role}:${actor.institutionId}`
  const listed = actor.role === 'NETWORK_ADMIN' || institutions.some((i) => i.id === actor.institutionId)

  const changeViewer = (value: string) => {
    const [role, id] = value.split(':')
    onChangeActor({ role: role as Role, institutionId: Number(id) })
  }

  return (
    <div className="bm-shell">
      <a className="bm-skip" href="#main" onClick={(e) => { e.preventDefault(); mainRef.current?.focus() }}>
        Skip to content
      </a>

      <header className="bm-masthead">
        <div className="bm-brand">
          <Wordmark />
          {/* Every figure in the app is synthetic, so this stays on screen at every width. */}
          <span className="bm-demo">Demo data</span>
        </div>

        <nav className="bm-nav" aria-label="Pages">
          {main.map((item) => {
            const active = current === item.id
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectPage(item.id)}
                className={`bm-nav-item ${active ? 'is-active' : ''}`}
                aria-current={active ? 'page' : undefined}
              >
                <PageIcon page={item.id} />
                <span>{item.label}</span>
                {item.id === 'home' && waiting > 0 && (
                  <span className="bm-nav-count" title={`${waiting} waiting for you`}>
                    {waiting}
                    <span className="sr-only"> waiting for you</span>
                  </span>
                )}
              </button>
            )
          })}
          <MoreMenu
            key={viewer}
            items={more}
            current={current}
            onSelect={onSelectPage}
            onReset={actor.role === 'NETWORK_ADMIN' ? onResetDemo : undefined}
            resetting={resetting}
          />
        </nav>

        <div className="bm-viewer">
          <label className="bm-viewer-label" htmlFor="demo-viewer">Viewing as</label>
          <select id="demo-viewer" value={viewer} onChange={(e) => changeViewer(e.target.value)} className="bm-select">
            <option value="NETWORK_ADMIN:0">Network admin</option>
            {!listed && <option value={viewer}>Facility #{actor.institutionId}</option>}
            <optgroup label="Blood bank teams">
              {banks.map((i) => <option key={i.id} value={`BLOOD_BANK:${i.id}`}>{i.name}</option>)}
            </optgroup>
            <optgroup label="Hospital teams">
              {hospitals.map((i) => <option key={i.id} value={`HOSPITAL:${i.id}`}>{i.name}</option>)}
            </optgroup>
          </select>
        </div>
      </header>

      <div className="bm-status-strip" role="note">
        {health === null && (
          <span className="bm-connection">
            <span className="bm-dot is-waiting" aria-hidden="true" />
            Not connected. What you see may be out of date.
          </span>
        )}
        <span>
          <strong>Demo with synthetic data.</strong> Staff approve every transfer. Clinical decisions stay with care teams.
        </span>
      </div>

      <main className="bm-main" id="main" ref={mainRef} tabIndex={-1}>
        {children}
      </main>
    </div>
  )
}

/** The pages that a role needs less often. */
function MoreMenu({
  items,
  current,
  onSelect,
  onReset,
  resetting,
}: {
  items: PageLink[]
  current: Page
  onSelect: (page: Page) => void
  /** Only the network admin can reset the demo. */
  onReset?: () => Promise<void>
  resetting: boolean
}) {
  const [open, setOpen] = useState(false)
  const boxRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const active = items.some((i) => i.id === current)

  useEffect(() => {
    if (!open) return
    const closeOutside = (event: Event) => {
      if (!boxRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setOpen(false)
      buttonRef.current?.focus()
    }
    document.addEventListener('pointerdown', closeOutside)
    document.addEventListener('focusin', closeOutside)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('pointerdown', closeOutside)
      document.removeEventListener('focusin', closeOutside)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [open])

  return (
    <div className="bm-more" ref={boxRef}>
      <button
        ref={buttonRef}
        type="button"
        className={`bm-nav-item ${active ? 'is-active' : ''}`}
        aria-expanded={open}
        aria-controls="more-pages"
        onClick={() => setOpen(!open)}
      >
        <Ellipsis size={18} strokeWidth={1.9} aria-hidden="true" className="bm-more-icon" />
        More
        <ChevronDown size={15} aria-hidden="true" className="bm-more-chevron" />
      </button>
      <div id="more-pages" className="bm-more-menu" hidden={!open}>
      <ul>
        {items.map((item) => (
          <li key={item.id}>
            <button
              type="button"
              aria-current={item.id === current ? 'page' : undefined}
              onClick={() => {
                setOpen(false)
                // The entry disappears with the menu. The new page then takes the focus.
                buttonRef.current?.focus()
                onSelect(item.id)
              }}
            >
              <PageIcon page={item.id} />
              {item.label}
            </button>
          </li>
        ))}
      </ul>
      {onReset && open && (
        <div className="bm-more-reset">
          <ConfirmButton
            variant="quiet"
            disabled={resetting}
            question="Reset all demo data? Requests, plans, approvals and stock changes made since the start are removed."
            confirm={resetting ? 'Resetting…' : 'Yes, reset it'}
            keep="Keep it"
            onConfirm={async () => {
              await onReset()
              setOpen(false)
              buttonRef.current?.focus()
            }}
          >
            Reset demo data
          </ConfirmButton>
        </div>
      )}
      </div>
    </div>
  )
}
