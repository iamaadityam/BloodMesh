<<<<<<< Updated upstream
import type { ReactNode } from 'react'
=======
import { useEffect, useState, type ReactNode } from 'react'
>>>>>>> Stashed changes
import {
  Activity,
  BarChart3,
  CheckSquare,
<<<<<<< Updated upstream
  Droplets,
  FileText,
  FlaskConical,
  MapPin,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react'
import type { ActorContext, HealthResponse, InstitutionSummary, Role } from '../types/api'
import { Badge } from './ui/Badge'
=======
  ChevronDown,
  ClipboardList,
  Droplets,
  FlaskConical,
  LayoutDashboard,
  Menu,
  RefreshCw,
  ShieldAlert,
  X,
} from 'lucide-react'
import type { ActorContext, HealthResponse, InstitutionSummary, Role } from '../types/api'
>>>>>>> Stashed changes

export type NavTab =
  | 'overview'
  | 'inventory'
  | 'requests'
  | 'transfers'
  | 'risks'
  | 'benchmark'

<<<<<<< Updated upstream
const NAV_ITEMS: Array<{ id: NavTab; label: string; icon: typeof Activity }> = [
  { id: 'overview', label: 'Network & Optimizer', icon: MapPin },
  { id: 'inventory', label: 'Inventory & Expiry', icon: Droplets },
  { id: 'requests', label: 'Requests & SOS', icon: FileText },
  { id: 'transfers', label: 'Approval Queue', icon: CheckSquare },
  { id: 'risks', label: 'Forecast & Risks', icon: ShieldAlert },
  { id: 'benchmark', label: 'Scenarios & Benchmark', icon: BarChart3 },
]

=======
const NAV_SECTIONS: Array<{
  label: string
  items: Array<{ id: NavTab; label: string; icon: typeof Activity }>
}> = [
  {
    label: 'WORKSPACE',
    items: [
      { id: 'overview', label: 'Overview', icon: LayoutDashboard },
      { id: 'inventory', label: 'Stock & expiry', icon: Droplets },
      { id: 'requests', label: 'Blood requests', icon: ClipboardList },
      { id: 'transfers', label: 'Transfer queue', icon: CheckSquare },
    ],
  },
  {
    label: 'PLANNING',
    items: [
      { id: 'risks', label: 'Forecast & risks', icon: ShieldAlert },
      { id: 'benchmark', label: 'Scenarios', icon: BarChart3 },
    ],
  },
]

const PAGE_LABELS: Record<NavTab, string> = {
  overview: 'Overview',
  inventory: 'Stock & expiry',
  requests: 'Blood requests',
  transfers: 'Transfer queue',
  risks: 'Forecast & risks',
  benchmark: 'Scenarios',
}

const ROLE_LABELS: Record<Role, string> = {
  NETWORK_ADMIN: 'Network admin',
  BLOOD_BANK: 'Blood bank team',
  HOSPITAL: 'Hospital team',
}

>>>>>>> Stashed changes
interface LayoutProps {
  activeTab: NavTab
  onSelectTab: (tab: NavTab) => void
  actor: ActorContext
  onChangeActor: (next: ActorContext) => void
  institutions: InstitutionSummary[]
  health: HealthResponse | null
  onResetDemo: () => void
  resetting: boolean
  children: ReactNode
}

export function Layout({
  activeTab,
  onSelectTab,
  actor,
  onChangeActor,
  institutions,
  health,
  onResetDemo,
  resetting,
  children,
}: LayoutProps) {
<<<<<<< Updated upstream
=======
  const [mobileNavOpen, setMobileNavOpen] = useState(false)
  const networkReady = health?.status === 'ok'

  useEffect(() => {
    if (!mobileNavOpen) return
    const previousOverflow = document.body.style.overflow
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMobileNavOpen(false)
    }
    document.body.style.overflow = 'hidden'
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.body.style.overflow = previousOverflow
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [mobileNavOpen])

>>>>>>> Stashed changes
  const handleRoleChange = (role: Role) => {
    if (role === 'NETWORK_ADMIN') {
      onChangeActor({ role, institutionId: 0 })
      return
    }
    const matching = institutions.find((i) =>
      role === 'BLOOD_BANK' ? i.type === 'BLOOD_BANK' : i.type === 'HOSPITAL',
    )
    onChangeActor({
      role,
      institutionId: matching ? matching.id : role === 'BLOOD_BANK' ? 1 : 2,
    })
  }

  const scopedInstitutions = institutions.filter((i) =>
    actor.role === 'BLOOD_BANK'
      ? i.type === 'BLOOD_BANK'
      : actor.role === 'HOSPITAL'
        ? i.type === 'HOSPITAL'
        : true,
  )

<<<<<<< Updated upstream
  return (
    <div className="min-h-screen flex bg-[#F3F5F8] text-[#0B1F3A]">
      {/* Sidebar */}
      <aside className="w-64 shrink-0 bg-[#0B1F3A] text-white flex flex-col border-r border-[#142F54] sticky top-0 h-screen overflow-y-auto">
        <div className="px-5 py-5 border-b border-white/10">
          <div className="flex items-center gap-2.5">
            <div className="h-8 w-8 rounded-md bg-[#D62839] flex items-center justify-center font-bold text-white text-sm shadow-sm">
              BM
            </div>
            <div>
              <h1 className="text-base font-bold tracking-tight leading-none">BloodMesh</h1>
              <p className="text-[11px] text-slate-300 mt-1">Algorithmic Redistribution</p>
            </div>
          </div>
        </div>

        <nav className="flex-1 px-3 py-4 space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon
            const active = activeTab === item.id
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-md text-sm font-medium transition-colors ${
                  active
                    ? 'bg-white/12 text-white border-l-2 border-[#D62839]'
                    : 'text-slate-300 hover:bg-white/6 hover:text-white'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            )
          })}
        </nav>

        <div className="p-4 border-t border-white/10 space-y-3 text-xs">
          <div className="rounded-md bg-white/6 p-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-slate-300 font-medium">Demo Role</span>
              <Badge tone="red">SYNTHETIC</Badge>
            </div>
            <select
              aria-label="Demo Role"
              value={actor.role}
              onChange={(e) => handleRoleChange(e.target.value as Role)}
              className="w-full rounded bg-[#142F54] border border-white/15 px-2.5 py-1.5 text-xs text-white focus:outline-none focus:ring-1 focus:ring-white/40"
            >
              <option value="NETWORK_ADMIN">NETWORK_ADMIN (Full)</option>
              <option value="BLOOD_BANK">BLOOD_BANK (Source)</option>
              <option value="HOSPITAL">HOSPITAL (Receiver)</option>
            </select>

            {actor.role !== 'NETWORK_ADMIN' && (
              <div>
                <label className="block text-[11px] text-slate-300 mb-1">Institution</label>
                <select
                  aria-label="Institution"
                  value={actor.institutionId}
                  onChange={(e) =>
                    onChangeActor({
                      role: actor.role,
                      institutionId: Number(e.target.value),
                    })
                  }
                  className="w-full rounded bg-[#142F54] border border-white/15 px-2.5 py-1.5 text-xs text-white focus:outline-none"
                >
                  {scopedInstitutions.length > 0 ? (
                    scopedInstitutions.map((inst) => (
                      <option key={inst.id} value={inst.id}>
                        #{inst.id} {inst.name}
                      </option>
                    ))
                  ) : (
                    <option value={actor.institutionId}>Institution #{actor.institutionId}</option>
                  )}
                </select>
              </div>
            )}
          </div>

=======
  const selectTab = (tab: NavTab) => {
    onSelectTab(tab)
    setMobileNavOpen(false)
  }

  return (
    <div className="bm-app-shell">
      <button
        type="button"
        className={`bm-nav-scrim ${mobileNavOpen ? 'is-visible' : ''}`}
        aria-label="Close navigation menu"
        onClick={() => setMobileNavOpen(false)}
        tabIndex={mobileNavOpen ? 0 : -1}
      />

      <aside className={`bm-sidebar ${mobileNavOpen ? 'is-open' : ''}`} aria-label="Main navigation">
        <div className="bm-brand-row">
          <div className="bm-brand-mark" aria-hidden="true">
            <Droplets size={22} strokeWidth={2.2} />
          </div>
          <div className="bm-brand-copy">
            <p className="bm-brand-name">BloodMesh</p>
            <p className="bm-brand-caption">Supply network</p>
          </div>
          <button
            type="button"
            className="bm-mobile-close"
            aria-label="Close navigation"
            onClick={() => setMobileNavOpen(false)}
          >
            <X size={19} />
          </button>
        </div>

        <div className="bm-demo-status">
          <span className={`bm-status-dot ${networkReady ? '' : 'is-offline'}`} aria-hidden="true" />
          <span>{networkReady ? 'Demo network connected' : 'Connecting to demo network'}</span>
        </div>

        <nav className="bm-nav" aria-label="Workspace pages">
          {NAV_SECTIONS.map((section) => (
            <div className="bm-nav-section" key={section.label}>
              <p className="bm-nav-section-label">{section.label}</p>
              {section.items.map((item) => {
                const Icon = item.icon
                const active = activeTab === item.id
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => selectTab(item.id)}
                    className={`bm-nav-item ${active ? 'is-active' : ''}`}
                    aria-current={active ? 'page' : undefined}
                  >
                    <Icon className="bm-nav-icon" size={18} strokeWidth={1.9} />
                    <span>{item.label}</span>
                  </button>
                )
              })}
            </div>
          ))}
        </nav>

        <div className="bm-sidebar-footer">
          <div className="bm-role-heading">
            <span className="bm-role-avatar" aria-hidden="true">{ROLE_LABELS[actor.role].slice(0, 1)}</span>
            <div>
              <p className="bm-role-title">Viewing as</p>
              <p className="bm-role-subtitle">Demo access</p>
            </div>
            <ChevronDown size={15} className="bm-role-chevron" aria-hidden="true" />
          </div>

          <label className="bm-field-label" htmlFor="demo-role">Role</label>
          <select
            id="demo-role"
            aria-label="Demo role"
            value={actor.role}
            onChange={(e) => handleRoleChange(e.target.value as Role)}
            className="bm-sidebar-select"
          >
            <option value="NETWORK_ADMIN">Network admin</option>
            <option value="BLOOD_BANK">Blood bank team</option>
            <option value="HOSPITAL">Hospital team</option>
          </select>

          {actor.role !== 'NETWORK_ADMIN' && (
            <>
              <label className="bm-field-label" htmlFor="demo-institution">Facility</label>
              <select
                id="demo-institution"
                aria-label="Demo facility"
                value={actor.institutionId}
                onChange={(e) =>
                  onChangeActor({ role: actor.role, institutionId: Number(e.target.value) })
                }
                className="bm-sidebar-select"
              >
                {scopedInstitutions.length > 0 ? (
                  scopedInstitutions.map((inst) => (
                    <option key={inst.id} value={inst.id}>{inst.name}</option>
                  ))
                ) : (
                  <option value={actor.institutionId}>Facility #{actor.institutionId}</option>
                )}
              </select>
            </>
          )}

>>>>>>> Stashed changes
          {actor.role === 'NETWORK_ADMIN' && (
            <button
              type="button"
              onClick={onResetDemo}
              disabled={resetting}
<<<<<<< Updated upstream
              className="w-full flex items-center justify-center gap-2 rounded-md border border-white/20 bg-white/5 px-3 py-2 text-xs font-medium text-white hover:bg-white/10 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${resetting ? 'animate-spin' : ''}`} />
              <span>{resetting ? 'Resetting Seed 42...' : 'Reset Synthetic Demo'}</span>
            </button>
          )}
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Synthetic Banner & Status Bar */}
        <header className="bg-white border-b border-slate-200 px-6 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <FlaskConical className="h-4 w-4 text-[#D62839] shrink-0" />
            <p className="text-xs font-medium text-slate-700">
              <span className="font-bold text-[#D62839]">SYNTHETIC DEMO DATA</span> — Deterministic
              algorithmic decision support (not generative AI). Human approval required before any
              transfer executes.
            </p>
          </div>
          <div className="flex items-center gap-2 text-xs">
            <Badge tone="outline">
              Routing:{' '}
              {health?.routing_source === 'google_routes'
                ? 'Google Routes (Live)'
                : 'Demo Estimate (Offline)'}
            </Badge>
            <Badge tone="navy">
              {actor.role}
              {actor.role !== 'NETWORK_ADMIN' ? ` #${actor.institutionId}` : ''}
            </Badge>
          </div>
        </header>

        <main className="flex-1 p-6 overflow-y-auto">{children}</main>
=======
              className="bm-reset-button"
            >
              <RefreshCw size={15} className={resetting ? 'bm-spin' : ''} />
              <span>{resetting ? 'Resetting demo…' : 'Reset demo data'}</span>
            </button>
          )}

          <div className="bm-demo-caption">
            <FlaskConical size={14} />
            <span>Sample data for demonstration</span>
          </div>
        </div>
      </aside>

      <div className="bm-main-column">
        <header className="bm-topbar">
          <button
            type="button"
            className="bm-mobile-menu"
            aria-label={mobileNavOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={mobileNavOpen}
            onClick={() => setMobileNavOpen((open) => !open)}
          >
            {mobileNavOpen ? <X size={21} /> : <Menu size={21} />}
          </button>
          <div className="bm-breadcrumb">
            <span>Workspace</span>
            <span className="bm-breadcrumb-divider" aria-hidden="true">/</span>
            <strong>{PAGE_LABELS[activeTab]}</strong>
          </div>
          <div className="bm-topbar-meta">
            <div className="bm-live-status">
              <span className={`bm-status-dot ${networkReady ? '' : 'is-offline'}`} aria-hidden="true" />
              <span>{networkReady ? 'Network ready' : 'Connecting'}</span>
            </div>
            <span className="bm-routing-status">
              {health?.routing_source === 'google_live' ? 'Live routes' : 'Demo routing'}
            </span>
          </div>
        </header>

        <div className="bm-safety-banner" role="note">
          <span className="bm-safety-icon"><FlaskConical size={16} /></span>
          <p><strong>Demo workspace.</strong> Suggestions use synthetic data and fixed planning rules. A staff member approves each proposed transfer before it moves.</p>
        </div>

        <main className="bm-main-content">{children}</main>
        <footer className="bm-footer">
          <Activity size={14} />
          <span>BloodMesh supports supply planning. Clinical decisions stay with care teams.</span>
        </footer>
>>>>>>> Stashed changes
      </div>
    </div>
  )
}
