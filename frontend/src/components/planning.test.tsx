import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import App from '../App'
import type { BenchmarkResponse, InstitutionSummary, OptimizationRunPayload, TransferItem } from '../types/api'
import { BenchmarkScenarioView } from './BenchmarkScenarioView'
import { OptimizationHighlight } from './OptimizationHighlight'

// Leaflet cannot draw routes in jsdom.
vi.mock('./NetworkMap', () => ({ NetworkMap: () => null }))

const facility = (id: number, name: string, type: InstitutionSummary['type']): InstitutionSummary => ({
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

const FACILITIES = [
  facility(1, 'North Blood Bank', 'BLOOD_BANK'),
  facility(2, 'City Hospital', 'HOSPITAL'),
  facility(3, 'Lake Hospital', 'HOSPITAL'),
]

/** The API asks for clinical approval on every transfer, exact match or not. */
const transfer = (over: Partial<TransferItem> = {}): TransferItem => ({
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
  planned_dispatch_at: '2026-12-09T10:00:00',
  expected_arrival_at: '2026-12-09T10:09:00',
  expiry_margin_hours: 48.5,
  transport_cost_inr: 42,
  processing_fee_inr: 480,
  settlement: null,
  substitution: false,
  requires_clinical_approval: true,
  explanation: 'Exact match.',
  checks: [],
  alternatives_rejected: [],
  ...over,
})

const run = (id: string, transfers: TransferItem[]): OptimizationRunPayload => ({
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

const planProps = {
  institutions: FACILITIES,
  history: [],
  running: false,
  onRunOptimization: vi.fn(),
  onSelectRunId: vi.fn(),
  onApproveTransfer: vi.fn(),
  onRejectTransfer: vi.fn(),
  selectedTransferId: null,
  onSelectTransferId: vi.fn(),
}

describe('transfer plan', () => {
  it('warns about an inexact match only when the plan substitutes a group', () => {
    const { rerender } = render(<OptimizationHighlight {...planProps} role="NETWORK_ADMIN" latestRun={run('run-1', [transfer()])} />)
    expect(screen.queryByText(/Not an exact blood group match/)).not.toBeInTheDocument()

    rerender(<OptimizationHighlight {...planProps} role="NETWORK_ADMIN" latestRun={run('run-1', [transfer({ substitution: true })])} />)
    expect(screen.getByText(/Not an exact blood group match/)).toBeInTheDocument()
  })
})

describe('scenario comparison', () => {
  it('shows every scenario the API returns for “All scenarios”', () => {
    const stat = { mean: 5, min: 4, max: 6 }
    const metrics = Object.fromEntries(
      ['fulfilled_pct', 'critical_fulfilled_pct', 'expired_units', 'shipments', 'avg_delivery_min', 'logistics_cost_inr', 'runtime_ms_avg'].map((k) => [k, stat]),
    )
    const scenarios = (['NORMAL', 'MULTI_EMERGENCY', 'DEMAND_SPIKE', 'MASS_EXPIRY', 'BANK_SHUTDOWN', 'TRAFFIC_CONGESTION'] as const).map((scenario) => ({
      scenario,
      strategies: (['INDEPENDENT', 'NEAREST_FIRST', 'FEFO_ONLY', 'BLOODMESH'] as const).map((strategy) => ({ strategy, metrics })),
      improvement_vs_nearest_first: { utilization_pct: { pct: 12, direction: 'better' as const } },
    }))
    const benchmark: BenchmarkResponse = { id: 'b-1', label: 'Simulated', seeds: 5, scenarios, notes: [] }
    render(
      <BenchmarkScenarioView
        role="NETWORK_ADMIN"
        institutions={FACILITIES}
        benchmark={benchmark}
        disruption={null}
        runningBenchmark={false}
        runningDisruption={false}
        onRunBenchmark={vi.fn()}
        onRunDisruption={vi.fn()}
        onDownloadCsv={vi.fn()}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Demand spike' }))
    expect(screen.getByText('Results: demand spike')).toBeInTheDocument()
    expect(screen.getByText('use of stock close to expiry (+12.0%)')).toBeInTheDocument()
  })
})

describe('what each viewer sees', () => {
  type Reply = unknown | Promise<unknown>
  /** Answers like the API: `routes` first, then a network with one plan. Return an Error to fail a call. */
  const serve = (routes: (path: string, method: string, viewer: string) => Reply) => {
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
        const reply = (await routes(path, init.method ?? 'GET', viewer)) ?? byDefault(path, viewer)
        if (reply instanceof Error) throw reply
        // The API answers 404 until there is a plan.
        if (path === '/api/optimization/latest' && Array.isArray(reply)) return new Response('{}', { status: 404 })
        return new Response(JSON.stringify(reply))
      }),
    )
  }
  const viewAs = (value: string) => fireEvent.change(screen.getByLabelText('Viewing as'), { target: { value } })
  const sendSos = async () => {
    fireEvent.click(await screen.findByRole('button', { name: 'New request' }))
    fireEvent.click(screen.getByRole('checkbox', { name: /SOS/ }))
    fireEvent.submit(screen.getByLabelText('Units needed').closest('form')!)
  }
  /** Transfers as the API scopes them: outgoing for a blood bank, incoming for a hospital. */
  const scoped = (all: TransferItem[], viewer: string) => {
    const [role, id] = viewer.split(':')
    return role === 'NETWORK_ADMIN' ? all : all.filter((t) => (role === 'HOSPITAL' ? t.destination_id : t.source_id) === Number(id))
  }

  afterEach(() => vi.unstubAllGlobals())

  it('shows a hospital its own transfers after an SOS, and no network totals', async () => {
    const old = transfer({ id: 9, run_id: 'run-old', status: 'CANCELLED', quantity: 1 })
    const mine = transfer({ id: 11, run_id: 'run-sos' })
    let transfers = [old]
    serve((path, method, viewer) => {
      if (path === '/api/requests' && method === 'POST') {
        transfers = [old, mine]
        // The API leaves the totals out for a hospital.
        return { request: { id: 77 }, run: { id: 'run-sos', transfers: [mine] } }
      }
      if (path === '/api/transfers') return scoped(transfers, viewer)
      if (path === '/api/optimization/latest') return run('run-old', [old])
    })

    render(<App />)
    expect(await screen.findByText(/of 6 units matched/)).toBeInTheDocument()

    viewAs('HOSPITAL:2')
    await sendSos()

    expect(await screen.findByText(/The new plan proposes 1 transfer to your facility, 4 units in all/)).toBeInTheDocument()
    const plan = await waitFor(() => screen.getByRole('article', { name: 'Transfer 11' }))
    expect(within(plan).getByText('North Blood Bank')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Cancelled/ })).not.toBeInTheDocument()
    expect(screen.queryByText(/units matched/)).not.toBeInTheDocument()
  })

  it('shows the new transfers of an SOS even if the page cannot be refreshed after it', async () => {
    const mine = transfer({ id: 11, run_id: 'run-sos' })
    let sent = false
    serve((path, method) => {
      if (path === '/api/transfers' && !sent) return [transfer({ id: 9, run_id: 'run-old' })]
      if (path === '/api/requests' && method === 'POST') {
        sent = true
        return { request: { id: 77 }, run: { id: 'run-sos', transfers: [mine] } }
      }
      if (path === '/api/optimization/latest') return run('run-old', [])
      return sent ? new Error('offline') : undefined
    })
    render(<App />)
    await screen.findByText(/of 6 units matched/)
    viewAs('HOSPITAL:2')
    await sendSos()
    expect(await screen.findByText(/could not be refreshed: offline/)).toBeInTheDocument()
    expect(screen.getByRole('article', { name: 'Transfer 11' })).toBeInTheDocument()
    // The new plan replaced the earlier proposal.
    expect(screen.getByText('1 awaiting review')).toBeInTheDocument()
    expect(screen.getByText('Not connected')).toBeInTheDocument()
  })

  it('names the facility when an SOS finishes after the viewer has changed', async () => {
    let finish: (reply: unknown) => void = () => {}
    serve((path, method) => {
      if (path === '/api/requests' && method === 'POST') return new Promise((resolve) => (finish = resolve))
      if (path === '/api/optimization/latest') return run('run-old', [])
    })
    render(<App />)
    await screen.findByText(/of 6 units matched/)
    viewAs('HOSPITAL:2')
    await sendSos()
    viewAs('HOSPITAL:3')
    await screen.findByText('Requests by deadline')
    finish({ request: { id: 77 }, run: { id: 'run-sos', transfers: [transfer({ id: 11, run_id: 'run-sos' })] } })

    expect(await screen.findByText('SOS request #77 created for City Hospital.')).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1, name: 'Blood requests' })).toBeInTheDocument()
    expect(screen.queryByText(/to your facility/)).not.toBeInTheDocument()
  })

  it('keeps the network totals from a facility and takes its plan from its own transfers', async () => {
    const all = [
      transfer({ id: 1, run_id: 'run-old', status: 'CANCELLED' }),
      transfer({ id: 2, run_id: 'run-new', status: 'CANCELLED' }),
      transfer({ id: 3, run_id: 'run-new', destination_id: 3, request_ids: [202] }),
    ]
    serve((path, _method, viewer) => {
      if (path === '/api/transfers') return scoped(all, viewer)
      // The admin's copy is out of date, as it is when another person has replanned since.
      if (path === '/api/optimization/latest') return run('run-old', [all[0]])
    })
    render(<App />)
    await screen.findByText(/of 6 units matched/)

    viewAs('BLOOD_BANK:1')
    expect(await screen.findByRole('article', { name: 'Transfer 3' })).toBeInTheDocument()
    expect(screen.getByText('1 transfer to review')).toBeInTheDocument()
    expect(screen.queryByText(/units matched/)).not.toBeInTheDocument()

    viewAs('HOSPITAL:2')
    expect(await screen.findByText('No current transfers for your facility')).toBeInTheDocument()
  })

  it('keeps an approved transfer in view when later plans leave the facility out', async () => {
    const all = [
      transfer({ id: 1, run_id: 'run-1', status: 'APPROVED' }),
      transfer({ id: 2, run_id: 'run-1', status: 'CANCELLED' }),
      transfer({ id: 3, run_id: 'run-2', status: 'CANCELLED' }),
    ]
    serve((path, _method, viewer) => (path === '/api/transfers' ? scoped(all, viewer) : undefined))
    render(<App />)
    await screen.findByText('No transfer plan yet')
    viewAs('BLOOD_BANK:1')
    expect(await screen.findByRole('article', { name: 'Transfer 1' })).toBeInTheDocument()
    expect(screen.getByText('1 transfer from you')).toBeInTheDocument()
  })

  it('opens the page afresh for a new viewer, but stays on the activity log', async () => {
    serve(() => undefined)
    render(<App />)
    fireEvent.click(await screen.findByRole('button', { name: 'New request' }))
    expect(screen.getByLabelText('Units needed')).toBeInTheDocument()
    viewAs('HOSPITAL:2')
    await screen.findByText('Requests by deadline')
    expect(screen.queryByLabelText('Units needed')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Transfer queue' }))
    fireEvent.click(screen.getByRole('button', { name: 'Activity log' }))
    viewAs('BLOOD_BANK:1')
    expect(await screen.findByText('No actions by your team yet')).toBeInTheDocument()
  })

  it('lists the other suppliers of a request as chosen, not as ruled out', async () => {
    const banks = [transfer({ id: 5, alternatives_rejected: [{ source_id: 3, reason: 'group_compatible' }] }), transfer({ id: 6, source_id: 3 })]
    serve((path) => (path === '/api/transfers' ? banks : path === '/api/optimization/latest' ? run('run-1', banks) : undefined))
    render(<App />)
    await screen.findByText(/of 6 units matched/)
    viewAs('HOSPITAL:2')
    await screen.findByText('2 transfers awaiting approval')
    expect(screen.getByText('Also chosen by this plan for the same request (1)')).toBeInTheDocument()
    expect(screen.queryByText(/ruled out/)).not.toBeInTheDocument()
  })

  it('hides the previous viewer’s data until the new viewer’s has loaded', async () => {
    let release = () => {}
    const held = new Promise<void>((resolve) => (release = resolve))
    serve(async (path, _method, viewer) => {
      if (viewer === 'HOSPITAL:3') await held
      if (path === '/api/transfers') return scoped([transfer()], viewer)
      if (path === '/api/optimization/latest') return run('run-1', [transfer()])
    })
    render(<App />)
    await screen.findByRole('article', { name: 'Transfer 10' })

    viewAs('HOSPITAL:3')
    expect(screen.queryByRole('article', { name: 'Transfer 10' })).not.toBeInTheDocument()
    expect(screen.getByText('Changing the view')).toBeInTheDocument()
    release()
    expect(await screen.findByText('No current transfers for your facility')).toBeInTheDocument()
  })

  it('does not tell the admin that there is no plan when the plan failed to load', async () => {
    let broken = true
    serve((path) => {
      if (path === '/api/optimization/latest') return broken ? new Error('offline') : run('run-1', [])
    })
    render(<App />)
    expect(await screen.findByText('The plan could not be loaded')).toBeInTheDocument()
    expect(screen.queryByText('No transfer plan yet')).not.toBeInTheDocument()
    expect(screen.queryByText('Not run yet')).not.toBeInTheDocument()

    broken = false
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText(/of 6 units matched/)).toBeInTheDocument()
  })

  it('describes expiring stock by the look-ahead time it was loaded for', async () => {
    serve(() => undefined)
    render(<App />)
    await screen.findByText('Stock by blood group')
    fireEvent.click(screen.getByRole('button', { name: 'Forecast & risks' }))
    expect(screen.getByText('No units to use or move in the next 72 hours')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '24 h' }))
    expect(await screen.findByText('No units to use or move in the next 24 hours')).toBeInTheDocument()
  })
})
