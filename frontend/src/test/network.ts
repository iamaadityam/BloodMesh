import { vi } from 'vitest'
import { fireEvent, screen, within } from '@testing-library/react'
import type { BloodRequest, DonorAlert, InstitutionSummary, OptimizationRunPayload, TransferItem } from '../types/api'

/* A small network behind a fake API, and the steps that a user takes in it. */

/** An API timestamp, which is UTC without an offset. */
export const inHours = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString().slice(0, 19)

export const facility = (id: number, name: string, type: InstitutionSummary['type']): InstitutionSummary => ({
  id,
  name,
  type,
  lat: 28.5,
  lng: 77.2,
  operating_status: 'OPERATIONAL',
  licence_valid: true,
  status_summary: 'BALANCED',
  total_units: 40,
  transferable_units: 20,
  open_demand_units: 0,
})

export const FACILITIES = [
  facility(1, 'North Blood Bank', 'BLOOD_BANK'),
  facility(2, 'City Hospital', 'HOSPITAL'),
  facility(3, 'Lake Hospital', 'HOSPITAL'),
]

export const transfer = (over: Partial<TransferItem> = {}): TransferItem => ({
  id: 10,
  run_id: 'run-1',
  status: 'RECOMMENDED',
  source_id: 1,
  destination_id: 2,
  component: 'RBC',
  blood_group: 'A+',
  quantity: 4,
  batch_ids: [101],
  request_ids: [201],
  distance_km: 2.1,
  eta_minutes: 9,
  routing_source: 'demo_estimate',
  units_unusable: 0,
  planned_dispatch_at: inHours(0),
  expected_arrival_at: inHours(0.15),
  expiry_margin_hours: 48.5,
  transport_cost_inr: 42,
  processing_fee_inr: 480,
  settlement: null,
  substitution: false,
  requires_clinical_approval: false,
  explanation: 'Exact match.',
  checks: [],
  alternatives_rejected: [],
  ...over,
})

export const request = (over: Partial<BloodRequest> = {}): BloodRequest => ({
  id: 201,
  institution_id: 2,
  component: 'RBC',
  blood_group: 'A+',
  required_phenotype_tags: [],
  quantity_requested: 6,
  quantity_fulfilled: 0,
  quantity_outstanding: 6,
  urgency: 'URGENT',
  required_by: inHours(20),
  status: 'OPEN',
  is_sos: false,
  ...over,
})

export const alert = (over: Partial<DonorAlert> = {}): DonorAlert => ({
  id: 3,
  request_id: 201,
  institution_id: 2,
  component: 'RBC',
  blood_group: 'A+',
  eligible_donor_groups: ['A+', 'A-', 'O+', 'O-'],
  required_phenotype_tags: [],
  units_needed: 2,
  units_awaiting_approval: 4,
  urgency: 'URGENT',
  reason: 'network stock exhausted',
  status: 'OPEN',
  run_id: 'run-1',
  created_at: inHours(-1),
  collection_sites: [{ institution_id: 1, name: 'North Blood Bank', eta_minutes: 9 }],
  ...over,
})

export const run = (id: string, transfers: TransferItem[]): OptimizationRunPayload => ({
  id,
  strategy: 'BLOODMESH',
  compat_mode: 'STRICT',
  solver_status: 'OPTIMAL',
  runtime_ms: 14,
  input_snapshot_version: '1',
  routing_source: 'demo_estimate',
  totals: {
    requested: 6,
    fulfilled: 4,
    unmet: 2,
    by_urgency: {
      CRITICAL: { requested: 6, fulfilled: 4 },
      URGENT: { requested: 0, fulfilled: 0 },
      ROUTINE: { requested: 0, fulfilled: 0 },
    },
  },
  transfers,
  unmet: [],
})

/** Transfers as the API scopes them: outgoing for a blood bank, incoming for a hospital. */
export const scoped = (all: TransferItem[], viewer: string) => {
  const [role, id] = viewer.split(':')
  return role === 'NETWORK_ADMIN' ? all : all.filter((t) => (role === 'HOSPITAL' ? t.destination_id : t.source_id) === Number(id))
}

/** What the API answers when a record changed in the meantime. */
export const refuse = (message: string) =>
  new Response(JSON.stringify({ error: { code: 'conflict', message, details: null } }), { status: 409 })

type Reply = unknown | Promise<unknown>

/** Answers like the API: `routes` first, then a network with one plan. Return an Error to fail a call. */
export const serve = (routes: (path: string, method: string, viewer: string, body: Record<string, unknown>) => Reply) => {
  window.scrollTo = vi.fn()
  const byDefault = (path: string, viewer: string): unknown => {
    switch (path) {
      case '/api/health':
        return { status: 'ok', routing_source: 'demo_estimate', demo_mode: true }
      case '/api/dashboard':
        return { total_units: 40, transferable_units: 20, near_expiry_units: 3, unmet_units: 6, critical_open_requests: 1, pending_transfers: 1, units_by_group: [], alerts: [] }
      case '/api/institutions':
        return viewer === 'NETWORK_ADMIN:0' ? FACILITIES : FACILITIES.filter((f) => viewer.endsWith(`:${f.id}`))
      case '/api/ledger':
        return { pairs: [], total_fees_inr: 0 }
      case '/api/risks':
        return { expiring: [], projected_shortages: [] }
      case '/api/network/settings':
        return { shadow_mode: false, traffic_multiplier: 1, blocked_routes: [], storage_backend: 'memory' }
      case '/api/forecast':
        return new Error('no history')
      default:
        return []
    }
  }
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const headers = new Headers(init.headers)
      const viewer = `${headers.get('X-Role')}:${headers.get('X-Institution-Id')}`
      const path = new URL(url, 'http://localhost').pathname
      if (path.startsWith('/api/optimization') && viewer !== 'NETWORK_ADMIN:0') throw new Error(`${path} is for the admin only`)
      const reply = (await routes(path, init.method ?? 'GET', viewer, JSON.parse(String(init.body ?? '{}')))) ?? byDefault(path, viewer)
      if (reply instanceof Error) throw reply
      if (reply instanceof Response) return reply
      // The API answers 404 until there is a plan.
      if (path === '/api/optimization/latest' && Array.isArray(reply)) return new Response('{}', { status: 404 })
      return new Response(JSON.stringify(reply))
    }),
  )
}

export const CHECKS = ['screening_cleared', 'group_compatible', 'deadline'].map((name) => ({ name, passed: true }))

export interface Day {
  requests?: BloodRequest[]
  transfers?: TransferItem[]
  alerts?: DonorAlert[]
  latest?: OptimizationRunPayload | null
  shadow?: boolean
  facilities?: InstitutionSummary[]
  /** What the next plan proposes. */
  planned?: TransferItem[]
}

/** A day in the network. `sent` collects what the page asks the API to do. */
export const day = ({ requests = [request()], transfers = [transfer({ checks: CHECKS })], alerts = [], latest = run('run-1', transfers), shadow = false, facilities = FACILITIES, planned = [] }: Day = {}) => {
  const sent: Array<{ path: string; body: Record<string, unknown> }> = []
  let rows = transfers
  let asked = requests
  let calls = alerts
  let newest = latest
  serve((path, method, viewer, body) => {
    const [role, id] = viewer.split(':')
    const own = <T extends { institution_id: number }>(all: T[]) => (role === 'NETWORK_ADMIN' ? all : all.filter((x) => x.institution_id === Number(id)))
    if (method !== 'GET') {
      sent.push({ path, body })
      const step = /^\/api\/transfers\/(\d+)\/(approve|dispatch|receive|cancel|reject)$/.exec(path)
      if (step) {
        const status = ({ approve: 'APPROVED', dispatch: 'DISPATCHED', receive: 'RECEIVED', cancel: 'CANCELLED', reject: 'REJECTED' } as const)[step[2] as 'approve']
        rows = rows.map((t) => (t.id === Number(step[1]) ? { ...t, status } : t))
        return rows.find((t) => t.id === Number(step[1]))
      }
      if (path === '/api/requests') {
        const units = Number(body.quantity)
        const saved = request({ id: 300, ...(body as object), quantity_requested: units, quantity_outstanding: units })
        asked = [...asked, saved]
        return saved
      }
      if (path.startsWith('/api/optimization')) {
        rows = [...rows.map((t) => (t.status === 'RECOMMENDED' ? { ...t, status: 'EXPIRED' as const } : t)), ...planned]
        newest = run('run-2', planned)
        return newest
      }
      const call = /^\/api\/donor-alerts\/(\d+)/.exec(path)
      if (call) {
        calls = calls.filter((a) => a.id !== Number(call[1]))
        return {}
      }
      return undefined
    }
    if (path === '/api/institutions') return role === 'NETWORK_ADMIN' ? facilities : facilities.filter((f) => f.id === Number(id))
    if (path === '/api/requests') return own(asked)
    if (path === '/api/transfers') return scoped(rows, viewer)
    if (path === '/api/donor-alerts') return role === 'BLOOD_BANK' ? calls : own(calls)
    if (path === '/api/network/settings') return { shadow_mode: shadow, traffic_multiplier: 1, blocked_routes: [], storage_backend: 'memory' }
    if (path === '/api/optimization/latest') return newest ?? undefined
    return undefined
  })
  return sent
}

/* ---------- What a user does ---------- */

export const viewAs = (value: string) => fireEvent.change(screen.getByLabelText('Viewing as'), { target: { value } })

/** The page is ready once the loading note is gone. */
export const loaded = async (heading: string) => {
  await screen.findByRole('heading', { level: 1, name: heading })
  await vi.waitFor(() => {
    if (screen.queryByText(/^Loading facilities, stock and requests/)) throw new Error('The page is still loading')
  }, 8000)
}

export const nav = () => within(screen.getByRole('navigation', { name: 'Pages' }))
export const openPage = (name: string) => fireEvent.click(nav().getByRole('button', { name: new RegExp(`^${name}`) }))
export const openMore = (name: string) => {
  fireEvent.click(nav().getByRole('button', { name: 'More' }))
  fireEvent.click(nav().getByRole('button', { name }))
}
/** Opens a tab of the planning page. */
export const openPlanning = (tab = 'Current plan') => {
  openPage('Planning')
  fireEvent.click(within(screen.getByRole('navigation', { name: 'Planning' })).getByRole('button', { name: tab }))
}

/** What the plan achieved, as the stages on the planning page show it. */
export const planResult = (requested = 6) => screen.findByText(new RegExp(`^\\d+ of ${requested} units matched$`))

export const card = (id: number) => screen.getByRole('article', { name: `Transfer ${id}` })
/** Opens the card of a transfer, unless it is open already. */
export const openCard = (id: number) => {
  const head = within(card(id)).getAllByRole('button')[0]
  if (head.getAttribute('aria-expanded') === 'false') fireEvent.click(head)
  return within(card(id))
}
/** Rejecting asks once before it acts. */
export const reject = (id: number) => {
  fireEvent.click(openCard(id).getByRole('button', { name: 'Reject' }))
  fireEvent.click(within(card(id)).getByRole('button', { name: 'Reject transfer' }))
}

export const choose = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })

export const fillRequest = (soon = /^Emergency/) => {
  choose('What do you need?', 'RBC')
  choose('Blood group', 'A+')
  choose('Units', '4')
  fireEvent.click(screen.getByRole('radio', { name: soon }))
}

/** Sends an emergency request, from the home page of a hospital or for City Hospital by the admin. */
export const sendSos = async () => {
  const ask = await screen.findByRole('button', { name: /^(Request blood|New request)$/ })
  fireEvent.click(ask)
  if (screen.queryByLabelText('Facility')) choose('Facility', '2')
  fillRequest()
  fireEvent.click(screen.getByRole('button', { name: 'Send emergency request' }))
}
