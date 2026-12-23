import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Menu, RefreshCw, X } from 'lucide-react'
import { useHeldFocus } from '../lib/useHeldFocus'
import type { ActorContext, HealthResponse, InstitutionSummary, Role } from '../types/api'

export type NavTab =
  | 'overview'
  | 'inventory'
  | 'requests'
  | 'transfers'
  | 'risks'
  | 'benchmark'
  | 'twin'

const NAV_GROUPS: Array<{ label: string; items: Array<{ id: NavTab; label: string }> }> = [
  {
    label: 'Workspace',
    items: [
      { id: 'overview', label: 'Overview' },
      { id: 'inventory', label: 'Stock & expiry' },
      { id: 'requests', label: 'Blood requests' },
      { id: 'transfers', label: 'Transfer queue' },
    ],
  },
  {
    label: 'Planning',
    items: [
      { id: 'risks', label: 'Forecast & risks' },
      { id: 'twin', label: 'Digital twin' },
      { id: 'benchmark', label: 'Benchmarks' },
    ],
  },
]

interface LayoutProps {
  activeTab: NavTab
  onSelectTab: (tab: NavTab) => void
  /** Work waiting on a page, shown beside its name. */
  counts?: Partial<Record<NavTab, { value: number; label: string }>>
  actor: ActorContext
  onChangeActor: (next: ActorContext) => void
  institutions: InstitutionSummary[]
  /** Undefined until the first answer, null when the API could not be reached. */
  health: HealthResponse | null | undefined
  /** Where the travel times on screen come from. */
  travelTimes: string
  onResetDemo: () => void
  resetting: boolean
  children: ReactNode
}

function Wordmark() {
  return (
    <span className="bm-wordmark">
      {/* Two facilities joined through a drop: supply moving across the mesh. */}
      <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path d="M12 2.2c3.7 4.3 6.4 7.7 6.4 11.4a6.4 6.4 0 0 1-12.8 0C5.6 9.9 8.3 6.5 12 2.2Z" fill="#fff" />
        <path d="M2 20.5 9.2 14m5.6 0L22 20.5M9.2 14h5.6" stroke="#fff" strokeWidth="1.6" />
        <path d="M9.2 14h5.6" stroke="#0b1f3a" strokeWidth="1.6" />
        <circle cx="9.2" cy="14" r="1.7" fill="#0b1f3a" />
        <circle cx="14.8" cy="14" r="1.7" fill="#0b1f3a" />
      </svg>
      BloodMesh
    </span>
  )
}

export function Layout({
  activeTab,
  onSelectTab,
  counts = {},
  actor,
  onChangeActor,
  institutions,
  health,
  travelTimes,
  onResetDemo,
  resetting,
  children,
}: LayoutProps) {
  const [menuOpen, setMenuOpen] = useState(false)
  const menuButtonRef = useRef<HTMLButtonElement>(null)
  const closeButtonRef = useRef<HTMLButtonElement>(null)
  const mainRef = useRef<HTMLElement>(null)
  const resetButtonRef = useHeldFocus(resetting)
  const connected = health?.status === 'ok'

  useEffect(() => {
    if (!menuOpen) return
    const menuButton = menuButtonRef.current
    const previousOverflow = document.body.style.overflow
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false)
    }
    // The drawer only exists on narrow screens; widening the window must release the page.
    const wide = window.matchMedia('(min-width: 1280px)')
    const closeWhenWide = () => wide.matches && setMenuOpen(false)
    document.body.style.overflow = 'hidden'
    document.addEventListener('keydown', closeOnEscape)
    wide.addEventListener('change', closeWhenWide)
    closeButtonRef.current?.focus()
    return () => {
      document.body.style.overflow = previousOverflow
      document.removeEventListener('keydown', closeOnEscape)
      wide.removeEventListener('change', closeWhenWide)
      menuButton?.focus()
    }
  }, [menuOpen])

  const banks = institutions.filter((i) => i.type === 'BLOOD_BANK')
  const hospitals = institutions.filter((i) => i.type === 'HOSPITAL')
  const isAdmin = actor.role === 'NETWORK_ADMIN'
  const viewer = `${actor.role}:${actor.institutionId}`
  const listed = isAdmin || institutions.some((i) => i.id === actor.institutionId)

  const changeViewer = (value: string) => {
    const [role, id] = value.split(':')
    onChangeActor({ role: role as Role, institutionId: Number(id) })
  }

  const selectTab = (tab: NavTab) => {
    onSelectTab(tab)
    setMenuOpen(false)
    window.scrollTo({ top: 0 })
  }

  return (
    <div className="bm-shell">
      <a className="bm-skip" href="#main" inert={menuOpen} onClick={(e) => { e.preventDefault(); mainRef.current?.focus() }}>
        Skip to content
      </a>

      <header className="bm-masthead">
        <Wordmark />

        {menuOpen && (
          <button type="button" className="bm-scrim" aria-label="Close menu" tabIndex={-1} onClick={() => setMenuOpen(false)} />
        )}

        <div className={`bm-drawer ${menuOpen ? 'is-open' : ''}`} id="site-menu">
          <div className="bm-drawer-head">
            <strong>Menu</strong>
            <button ref={closeButtonRef} type="button" className="bm-btn bm-btn-quiet !text-white hover:!bg-white/10" aria-label="Close menu" onClick={() => setMenuOpen(false)}>
              <X size={20} aria-hidden="true" />
            </button>
          </div>

          <nav className="bm-nav" aria-label="Pages">
            {NAV_GROUPS.map((group, idx) => (
              <div className="bm-nav-group" key={group.label}>
                {idx > 0 && <span className="bm-nav-gap" aria-hidden="true" />}
                <span className="bm-nav-group-label">{group.label}</span>
                {group.items.map((item) => {
                  const active = activeTab === item.id
                  const count = counts[item.id]
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => selectTab(item.id)}
                      className={`bm-nav-item ${active ? 'is-active' : ''}`}
                      aria-current={active ? 'page' : undefined}
                    >
                      <span>{item.label}</span>
                      {count != null && count.value > 0 && (
                        <span className="bm-nav-count" title={`${count.value} ${count.label}`}>
                          {count.value}
                          <span className="sr-only"> {count.label}</span>
                        </span>
                      )}
                    </button>
                  )
                })}
              </div>
            ))}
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
        </div>

        <button
          ref={menuButtonRef}
          type="button"
          className="bm-menu-button"
          inert={menuOpen}
          aria-label="Open menu"
          aria-expanded={menuOpen}
          aria-controls="site-menu"
          onClick={() => setMenuOpen(true)}
        >
          <Menu size={22} aria-hidden="true" />
        </button>
      </header>

      <div className="bm-status-strip" role="note" inert={menuOpen}>
        <span className="bm-connection">
          <span className={`bm-dot ${connected ? '' : 'is-waiting'}`} aria-hidden="true" />
          {connected ? 'Connected' : health === undefined ? 'Connecting…' : 'Not connected'}
        </span>
        <span>{travelTimes}</span>
        <span>
          <strong>Synthetic demo data.</strong> Staff approve every transfer. Clinical decisions stay with care teams.
        </span>
        {isAdmin && (
          <button ref={resetButtonRef} type="button" onClick={onResetDemo} disabled={resetting} className="bm-link bm-reset">
            <RefreshCw size={13} aria-hidden="true" className={resetting ? 'bm-spin' : ''} />
            {resetting ? 'Resetting demo…' : 'Reset demo data'}
          </button>
        )}
      </div>

      <main className="bm-main" id="main" ref={mainRef} tabIndex={-1} inert={menuOpen}>
        {children}
      </main>
    </div>
  )
}
