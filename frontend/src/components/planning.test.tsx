import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import App from '../App'
import type {
  AllocationBreakdownRow,
  BenchmarkResponse,
  InstitutionSummary,
  InventoryBatch,
  MetricStats,
  OptimizationRunPayload,
  TransferItem,
} from '../types/api'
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
  routing_source: 'demo_estimate',
  units_unusable: 0,
  planned_dispatch_at: '2026-12-09T10:00:00',
  expected_arrival_at: '2026-12-09T10:09:00',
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

const SPLIT: AllocationBreakdownRow = {
  request_id: 201,
  institution_id: 2,
  institution_name: 'City Hospital',
  component: 'RBC',
  blood_group: 'A+',
  urgency: 'CRITICAL',
  units_requested: 4,
  units_allocated: 4,
  exact_match: true,
  avg_eta_minutes: 9,
  compatible_pct: 100,
  lines: [
    { source_id: 1, source_name: 'North Blood Bank', blood_group: 'A+', units: 4, eta_minutes: 9, distance_km: 2.1, expires_at: '2026-12-12T12:00:00', batch_ids: [101], reason: 'Fastest route, reserve safe' },
  ],
}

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
  const stat = (mean: number): MetricStats => ({ mean, min: mean, max: mean })
  /** Late units are the same for every strategy only in the first scenario. */
  const benchmark: BenchmarkResponse = {
    id: 'b-1',
    label: 'Simulated',
    seeds: 5,
    scenarios: (['NORMAL', 'BANK_SHUTDOWN'] as const).map((scenario) => ({
      scenario,
      strategies: (['INDEPENDENT', 'NEAREST_FIRST', 'FEFO_ONLY', 'MIN_COST_FLOW', 'BLOODMESH'] as const).map((strategy, i) => ({
        strategy,
        metrics: Object.fromEntries(
          ['fulfilled_pct', 'critical_fulfilled_pct', 'expired_units', 'shipments', 'avg_delivery_min', 'logistics_cost_inr', 'runtime_ms_avg', 'late_units'].map(
            (k) => [k, stat(k === 'late_units' && scenario === 'NORMAL' ? 0 : i + 1)],
          ),
        ),
      })),
      improvement_vs_nearest_first: {},
    })),
    notes: ['late_units was a tie across strategies.'],
  }
  const view = (role: 'NETWORK_ADMIN' | 'HOSPITAL') =>
    render(
      <BenchmarkScenarioView
        role={role}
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

  it('names a tie only for the scenario it happened in', () => {
    view('NETWORK_ADMIN')
    expect(screen.getByText(/All strategies scored the same on/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Facility unavailable' }))
    expect(screen.getByText('Results: facility unavailable')).toBeInTheDocument()
    expect(screen.queryByText(/All strategies scored the same on/)).not.toBeInTheDocument()
  })

  it('shows the results to the network admin only', () => {
    view('HOSPITAL')
    expect(screen.queryByText(/Results:/)).not.toBeInTheDocument()
  })
})

describe('what each viewer sees', () => {
  type Reply = unknown | Promise<unknown>
  /** Answers like the API: `routes` first, then a network with one plan. Return an Error to fail a call. */
  const serve = (routes: (path: string, method: string, viewer: string, body: Record<string, unknown>) => Reply) => {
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

  const sosRequest = {
    id: 77,
    institution_id: 2,
    component: 'RBC',
    blood_group: 'A+',
    required_phenotype_tags: [],
    quantity_requested: 20,
    quantity_fulfilled: 0,
    quantity_outstanding: 20,
    urgency: 'URGENT',
    required_by: '2026-12-09T16:00:00',
    status: 'OPEN',
    is_sos: true,
  }
  /** The API answers a hospital's SOS with its own part of the new plan only. */
  const ownPart = (transfers: TransferItem[], unmet = 0) => ({ id: 'run-sos', transfers, unmet: unmet ? [{ request_id: 77, quantity: unmet }] : [] })
  /** What the API answers when a record changed in the meantime. */
  const refuse = (message: string) => new Response(JSON.stringify({ error: { code: 'conflict', message, details: null } }), { status: 409 })

  afterEach(() => vi.unstubAllGlobals())

  it('shows a hospital its own transfers after an SOS, and no network totals', async () => {
    const old = transfer({ id: 9, run_id: 'run-old', quantity: 1 })
    const mine = transfer({ id: 11, run_id: 'run-sos' })
    const theirs = transfer({ id: 12, run_id: 'run-sos', destination_id: 3, request_ids: [202] })
    let transfers = [old]
    serve((path, method, viewer) => {
      if (path === '/api/requests' && method === 'POST') {
        transfers = [{ ...old, status: 'EXPIRED' }, mine, theirs]
        return { request: sosRequest, run: ownPart([mine], 16) }
      }
      if (path === '/api/transfers') return scoped(transfers, viewer)
      if (path === '/api/optimization/latest') return run('run-old', [old])
    })

    render(<App />)
    expect(await screen.findByText(/of 6 units matched/)).toBeInTheDocument()

    viewAs('HOSPITAL:2')
    await sendSos()

    expect(await screen.findByText(/The new plan matches 4 of its 20 units, once the transfers are approved/)).toBeInTheDocument()
    const plan = await waitFor(() => screen.getByRole('article', { name: 'Transfer 11' }))
    expect(within(plan).getByText('North Blood Bank')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Replaced/ })).not.toBeInTheDocument()
    expect(screen.queryByText(/units matched|of 6 units/)).not.toBeInTheDocument()
  })

  it('shows the new transfers of an SOS even if the page cannot be refreshed after it', async () => {
    const mine = transfer({ id: 11, run_id: 'run-sos' })
    let sent = false
    serve((path, method) => {
      if (path === '/api/transfers' && !sent) return [transfer({ id: 9, run_id: 'run-old' })]
      if (path === '/api/requests' && method === 'POST') {
        sent = true
        return { request: sosRequest, run: ownPart([mine]) }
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
    finish({ request: sosRequest, run: ownPart([transfer({ id: 11, run_id: 'run-sos' })]) })

    expect(await screen.findByText('SOS request #77 created for City Hospital.')).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1, name: 'Blood requests' })).toBeInTheDocument()
    expect(screen.queryByText(/to your facility/)).not.toBeInTheDocument()
  })

  it('keeps the network totals from a facility and takes its plan from its own transfers', async () => {
    const all = [
      transfer({ id: 1, run_id: 'run-old', status: 'EXPIRED' }),
      transfer({ id: 2, run_id: 'run-new', status: 'EXPIRED' }),
      transfer({ id: 3, run_id: 'run-new', destination_id: 3, request_ids: [202] }),
    ]
    serve((path, _method, viewer) => {
      if (path === '/api/transfers') return scoped(all, viewer)
      // The admin's copy is out of date, as it is when another person has replanned since.
      if (path === '/api/optimization/latest') return { ...run('run-old', [all[0]]), allocation_breakdown: [SPLIT] }
    })
    render(<App />)
    await screen.findByText(/of 6 units matched/)
    expect(screen.getByText('Why this split?')).toBeInTheDocument()

    viewAs('BLOOD_BANK:1')
    expect(await screen.findByRole('article', { name: 'Transfer 3' })).toBeInTheDocument()
    expect(screen.getByText('1 transfer to review')).toBeInTheDocument()
    expect(screen.queryByText(/units matched/)).not.toBeInTheDocument()
    expect(screen.queryByText('Why this split?')).not.toBeInTheDocument()
    expect(screen.getByText('Expiring within 72 hours').closest('button')).toHaveTextContent('hours3units')

    viewAs('HOSPITAL:2')
    expect(await screen.findByText('No current transfers for your facility')).toBeInTheDocument()
  })

  it('keeps an approved transfer in view when later plans leave the facility out', async () => {
    const all = [
      transfer({ id: 1, run_id: 'run-1', status: 'APPROVED' }),
      transfer({ id: 2, run_id: 'run-1', status: 'EXPIRED' }),
      transfer({ id: 3, run_id: 'run-2', status: 'EXPIRED' }),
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

  it('describes shortages by the look-ahead time they were loaded for', async () => {
    let release = () => {}
    const held = new Promise<void>((resolve) => (release = resolve))
    let calls = 0
    serve(async (path) => {
      if (path === '/api/risks' && ++calls > 1) await held
      return undefined
    })
    render(<App />)
    await screen.findByText('Stock by blood group')
    fireEvent.click(screen.getByRole('button', { name: 'Forecast & risks' }))
    expect(screen.getByText('No shortages projected in the next 72 hours')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '24 h' }))
    expect(screen.getByText('No shortages projected in the next 72 hours')).toBeInTheDocument()
    release()
    expect(await screen.findByText('No shortages projected in the next 24 hours')).toBeInTheDocument()
  })

  it('leaves expired units out of the stock figures', async () => {
    const batch = (id: number, hours: number, units: number): InventoryBatch => ({
      id,
      institution_id: 1,
      component: 'RBC',
      blood_group: 'O-',
      phenotype_tags: [],
      quantity_total: units,
      quantity_available: units,
      quantity_reserved: 0,
      screening_status: 'CLEARED',
      collected_at: '2026-12-01T10:00:00',
      expires_at: '2026-12-10T10:00:00',
      hours_to_expiry: hours,
      at_risk: true,
    })
    serve((path) => (path === '/api/inventory' ? [batch(1, -5, 30), batch(2, 20, 7)] : undefined))
    render(<App />)
    const label = await screen.findByRole('button', { name: /^O negative/ })
    expect(within(label).getByText('7')).toBeInTheDocument()
    expect(screen.getByText('of 7 units in stock')).toBeInTheDocument()
    expect(screen.getByText('7 units')).toBeInTheDocument()

    fireEvent.click(label)
    fireEvent.click(screen.getByLabelText(/Expiring/i))
    expect(screen.getByText('20.0h (Critical)')).toBeInTheDocument()
    expect(screen.queryByText('Expired')).not.toBeInTheDocument()
  })

  it('says that travel times are simulated only while that plan is on screen', async () => {
    let latest = run('run-1', [])
    let made = 0
    serve((path) => {
      if (path === '/api/optimization/latest') return latest
      if (path === '/api/optimization') return ['run-traffic-2', 'run-traffic-1', 'run-1'].map((id) => ({ ...run(id, []), created_at: '2026-12-09T08:00:00' }))
      if (path.startsWith('/api/optimization/')) return run(path.split('/').at(-1)!, [])
      if (path !== '/api/disruptions') return undefined
      latest = run(`run-traffic-${++made}`, [])
      return { before_run_id: 'run-1', after_run: latest, diff: { added: [], removed: [], changed: [], summary: '' } }
    })
    render(<App />)
    expect(await screen.findByText('Estimated travel times')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Benchmarks' }))
    fireEvent.change(screen.getByLabelText(/disruption/i, { selector: 'select' }), { target: { value: 'TRAFFIC' } })
    fireEvent.click(screen.getByRole('button', { name: /Simulate/ }))
    expect(await screen.findByText('Simulated heavy traffic')).toBeInTheDocument()

    await waitFor(() => expect(screen.getByRole('button', { name: /Simulate/ })).toBeEnabled())
    fireEvent.click(screen.getByRole('button', { name: /Simulate/ }))
    await waitFor(() => expect(made).toBe(2))
    await waitFor(() => expect(screen.getByRole('button', { name: /Simulate/ })).toBeEnabled())
    fireEvent.click(screen.getByRole('button', { name: 'Overview' }))
    const open = (id: string) => fireEvent.change(screen.getByLabelText('Select Optimization Run'), { target: { value: id } })
    open('run-1')
    expect(await screen.findByText('Estimated travel times')).toBeInTheDocument()
    open('run-traffic-1')
    expect(await screen.findByText('Simulated heavy traffic')).toBeInTheDocument()
    viewAs('HOSPITAL:2')
    expect(await screen.findByText('Estimated travel times')).toBeInTheDocument()
  })

  it('tells a facility which travel times its own transfers were planned with', async () => {
    const moves = [transfer({ routing_source: 'estimate_fallback' })]
    serve((path) => {
      if (path === '/api/health') return { status: 'ok', routing_source: 'google_live', demo_mode: true }
      if (path === '/api/transfers') return moves
      if (path === '/api/optimization/latest') return { ...run('run-1', moves), routing_source: 'estimate_fallback' }
    })
    render(<App />)
    expect(await screen.findByText('Estimated travel times')).toBeInTheDocument()
    for (const viewer of ['HOSPITAL:2', 'BLOOD_BANK:1']) {
      viewAs(viewer)
      await screen.findByRole('article', { name: 'Transfer 10' })
      expect(screen.getByText('Estimated travel times')).toBeInTheDocument()
    }
    viewAs('HOSPITAL:3')
    moves.push(transfer({ id: 11, destination_id: 3, routing_source: 'google_live' }))
    viewAs('HOSPITAL:2')
    viewAs('HOSPITAL:3')
    expect(await screen.findByText('Live travel times')).toBeInTheDocument()
  })

  it.each([
    [3, 'The request stays open.'],
    [-1, 'The deadline has passed, so create a new request if you still need blood.'],
  ])('tells the hospital that units it received cannot be used (%i hours before the deadline)', async (hours, advice) => {
    let row = transfer({ status: 'DISPATCHED' })
    const request = { ...sosRequest, id: 201, required_by: new Date(Date.now() + hours * 3_600_000).toISOString().slice(0, 19) }
    serve((path) => {
      if (path === '/api/transfers') return [row]
      if (path === '/api/requests') return [request]
      if (path === '/api/transfers/10/receive') return (row = { ...row, status: 'RECEIVED', units_unusable: 4 })
      if (path === '/api/optimization/latest') return run('run-1', [])
    })
    render(<App />)
    await screen.findByText(/of 6 units matched/)
    viewAs('HOSPITAL:2')
    fireEvent.click(await screen.findByRole('button', { name: 'Transfer queue' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm receipt' }))
    expect(
      await screen.findByText(`Transfer #10 received, but 4 units cannot be used for this request. Check their release status and expiry. ${advice}`),
    ).toBeInTheDocument()
  })

  it('leaves out a simulation that a reset of the demo data has made out of date', async () => {
    const finish: Record<string, (reply: unknown) => void> = {}
    serve((path) => {
      if (path === '/api/benchmark/run' || path === '/api/simulation/twin') return new Promise((resolve) => (finish[path] = resolve))
      if (path === '/api/optimization/latest') return run('run-1', [])
    })
    render(<App />)
    await screen.findByText(/of 6 units matched/)
    fireEvent.click(screen.getByRole('button', { name: 'Benchmarks' }))
    fireEvent.click(screen.getByRole('button', { name: /^Compare/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Digital twin' }))
    fireEvent.click(screen.getByRole('button', { name: 'Run digital twin' }))
    fireEvent.click(screen.getByRole('button', { name: 'Reset demo data' }))
    await screen.findByText(/has been reset/)

    finish['/api/benchmark/run']({ id: 'b-1', label: 'Simulated', seeds: 1, scenarios: [], notes: [] })
    expect(await screen.findByText(/reset during the scenario comparison, so its result is not shown/)).toBeInTheDocument()
    // The API refuses to save a run whose data changed.
    finish['/api/simulation/twin'](new Error('The record changed'))
    expect(await screen.findByText(/reset during the digital twin run, so its result is not shown/)).toBeInTheDocument()
    expect(screen.queryByText('The record changed')).not.toBeInTheDocument()
  })

  it('says that an SOS request got nothing, whatever the plan does for older requests', async () => {
    serve((path, method) => {
      if (path === '/api/requests' && method === 'POST')
        return { request: sosRequest, run: ownPart([transfer({ id: 11, run_id: 'run-sos' })], 20) }
      if (path === '/api/optimization/latest') return run('run-old', [])
    })
    render(<App />)
    await screen.findByText(/of 6 units matched/)
    viewAs('HOSPITAL:2')
    await sendSos()
    expect(await screen.findByText(/#77 created\. The new plan found no stock for it, so 20 units are still needed/)).toBeInTheDocument()
  })

  it.each([
    ['HOSPITAL:2', 'Ask the network admin to find a transfer plan'],
    ['NETWORK_ADMIN:0', 'Choose “Find transfer plan” to plan it'],
  ])('says that an SOS request is saved when the API could not plan it (%s)', async (viewer, advice) => {
    serve((path, method) => {
      if (path === '/api/requests' && method === 'POST') return { request: sosRequest, run: null }
      if (path === '/api/optimization/latest') return run('run-old', [])
    })
    render(<App />)
    await screen.findByText(/of 6 units matched/)
    viewAs(viewer)
    if (viewer === 'NETWORK_ADMIN:0') fireEvent.click(screen.getByRole('button', { name: 'Blood requests' }))
    await sendSos()
    const message = await screen.findByText(/SOS request #77 for City Hospital is saved, but no transfer is planned for it\. Do not send it again/)
    expect(message).toHaveTextContent(advice)
  })

  it('says that an SOS request is planned when another plan already covers it', async () => {
    serve((path, method) => {
      if (path === '/api/requests' && method === 'POST') return { request: sosRequest, run: null }
      if (path === '/api/transfers') return [transfer({ request_ids: [77] })]
      if (path === '/api/optimization/latest') return run('run-old', [])
    })
    render(<App />)
    await screen.findByText(/of 6 units matched/)
    viewAs('HOSPITAL:2')
    await sendSos()
    expect(await screen.findByText(/SOS request #77 for City Hospital is saved, and a transfer plan includes units for it/)).toBeInTheDocument()
    expect(screen.queryByText(/no transfer is planned/)).not.toBeInTheDocument()
  })

  it('shows the admin neither the old plan nor a hospital’s part of the new one', async () => {
    let sent = false
    serve((path, method) => {
      if (path === '/api/requests' && method === 'POST') {
        sent = true
        return { request: sosRequest, run: ownPart([transfer({ id: 11, run_id: 'run-sos' })], 20) }
      }
      if (path === '/api/optimization/latest') return sent ? new Error('offline') : run('run-old', [])
    })
    render(<App />)
    await screen.findByText(/of 6 units matched/)
    viewAs('HOSPITAL:2')
    await sendSos()
    await screen.findByText(/found no stock for it/)
    viewAs('NETWORK_ADMIN:0')
    expect(await screen.findByText('Not available')).toBeInTheDocument()
    expect(screen.queryByText(/units matched/)).not.toBeInTheDocument()
    expect(screen.queryByRole('article', { name: 'Transfer 11' })).not.toBeInTheDocument()
  })

  it('loads the whole plan for the admin after a hospital’s SOS replaced it', async () => {
    let latest = run('run-old', [])
    serve((path, method) => {
      if (path === '/api/requests' && method === 'POST') {
        latest = { ...run('run-sos', []), totals: { ...latest.totals, requested: 26 } }
        return { request: sosRequest, run: ownPart([], 20) }
      }
      if (path === '/api/optimization/latest') return latest
    })
    render(<App />)
    await screen.findByText(/of 6 units matched/)
    viewAs('HOSPITAL:2')
    await sendSos()
    await screen.findByText(/found no stock for it/)
    viewAs('NETWORK_ADMIN:0')
    expect(await screen.findByText(/of 26 units matched/)).toBeInTheDocument()
  })

  describe('an SOS request whose answer is a failure', () => {
    /** The API saves the request first. `after` is what the call then answers, and `moves` the transfers it left. */
    const sosThatFails = async (after: () => unknown, { saves = true, moves = [] as TransferItem[], lists = true } = {}) => {
      const stored: unknown[] = []
      let failed = false
      serve((path, method, _viewer, body) => {
        if (path === '/api/optimization/latest') return run('run-old', [])
        if (path === '/api/transfers') return failed ? moves : []
        if (path !== '/api/requests') return undefined
        if (method !== 'POST') return failed && !lists ? new Error('offline') : stored
        failed = true
        // A colleague's request for the same units, which this page has not loaded.
        stored.push({ ...sosRequest, id: 76, quantity_requested: 4, quantity_outstanding: 4 })
        if (saves) stored.push({ ...sosRequest, quantity_requested: 4, quantity_outstanding: 4, required_by: String(body.required_by).replace('Z', '000') })
        return after()
      })
      render(<App />)
      await screen.findByText(/of 6 units matched/)
      viewAs('HOSPITAL:2')
      await sendSos()
    }

    it('is reported as saved, so that it is not sent twice', async () => {
      await sosThatFails(() => refuse('The record changed; refresh and retry'))
      expect(await screen.findByText(/SOS request #77 for City Hospital is saved, but no transfer is planned for it\. Do not send it again/)).toBeInTheDocument()
      expect(screen.queryByText(/refresh and retry/)).not.toBeInTheDocument()
      expect(screen.getByRole('heading', { level: 1, name: 'Network overview' })).toBeInTheDocument()
    })

    it('is reported as planned when only the answer was lost', async () => {
      await sosThatFails(() => new Error('Failed to fetch'), { moves: [transfer({ request_ids: [77] })] })
      expect(await screen.findByText(/SOS request #77 for City Hospital is saved, and a transfer plan includes units for it/)).toBeInTheDocument()
    })

    it('is not mistaken for a colleague’s request for the same units', async () => {
      await sosThatFails(() => new Error('Bad gateway'), { saves: false })
      expect(await screen.findByText('Bad gateway')).toBeInTheDocument()
      expect(screen.queryByText(/SOS request #/)).not.toBeInTheDocument()
    })

    it('is reported as uncertain when the request list cannot be read either', async () => {
      await sosThatFails(() => new Error('Failed to fetch'), { lists: false })
      expect(await screen.findByText(/may or may not be saved\. Check the request list/)).toBeInTheDocument()
    })

    it('leaves the page alone that the user has gone to meanwhile', async () => {
      let answer: () => void = () => {}
      await sosThatFails(() => new Promise((resolve) => (answer = () => resolve(refuse('changed')))))
      fireEvent.click(screen.getByRole('button', { name: 'Stock & expiry' }))
      answer()
      expect(await screen.findByText(/SOS request #77 for City Hospital is saved/)).toBeInTheDocument()
      expect(screen.getByRole('heading', { level: 1, name: 'Stock & expiry' })).toBeInTheDocument()
    })
  })

  it('keeps a transfer that a blood bank has just rejected in place, and offers the next one', async () => {
    let rows = [transfer(), transfer({ id: 13 })]
    serve((path) => {
      if (path === '/api/transfers') return rows
      if (path === '/api/optimization/latest') return run('run-1', rows)
      if (path === '/api/transfers/10/reject') return (rows = [transfer({ status: 'REJECTED' }), rows[1]])[0]
    })
    render(<App />)
    await screen.findByText(/of 6 units matched/)
    viewAs('BLOOD_BANK:1')
    fireEvent.click(within(await screen.findByRole('article', { name: 'Transfer 10' })).getByRole('button', { name: 'Reject' }))
    await screen.findByText('Transfer #10 rejected.')
    const detail = screen.getByRole('article', { name: 'Transfer 10' })
    expect(within(detail).queryByRole('button', { name: 'Reject' })).not.toBeInTheDocument()
    expect(within(detail).getByRole('button', { name: /Next/ })).toBeInTheDocument()
    expect(screen.getByText('1 transfer from you')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Stock & expiry' }))
    fireEvent.click(screen.getByRole('button', { name: 'Overview' }))
    expect(screen.getByRole('article', { name: 'Transfer 13' })).toBeInTheDocument()
  })

  it('loads the page again when a new plan is refused', async () => {
    let rows = [transfer()]
    serve((path) => {
      if (path === '/api/transfers') return rows
      if (path === '/api/optimization/latest') return run('run-1', [transfer()])
      if (path !== '/api/optimization/run') return undefined
      rows = [transfer({ status: 'APPROVED' })]
      return refuse('The record changed')
    })
    render(<App />)
    await screen.findByText(/of 6 units matched/)
    fireEvent.click(screen.getByRole('button', { name: 'Find transfer plan' }))
    expect(await screen.findByText('The record changed')).toBeInTheDocument()
    expect(screen.getByText('0 awaiting review')).toBeInTheDocument()
  })

  it('still tells a viewer who looked at another view and came back', async () => {
    let finish: (reply: unknown) => void = () => {}
    serve((path, _method, viewer) => {
      if (path === '/api/transfers') return scoped([transfer()], viewer)
      if (path === '/api/optimization/latest') return run('run-1', [transfer()])
      if (path === '/api/transfers/10/reject') return new Promise((resolve) => (finish = resolve))
    })
    render(<App />)
    fireEvent.click(await screen.findByRole('button', { name: 'Reject' }))
    viewAs('HOSPITAL:3')
    await screen.findByText('0 transfers for you')
    viewAs('NETWORK_ADMIN:0')
    await screen.findByText(/of 6 units matched/)
    finish(refuse('The transfer has gone'))
    expect(await screen.findByText('The transfer has gone')).toBeInTheDocument()
  })

  it('keeps a settings change that an older page load knows nothing about', async () => {
    let shadow = false
    let hold: Promise<unknown> | undefined
    let release: (reply: unknown) => void = () => {}
    serve((path, method) => {
      if (path === '/api/network/settings') {
        if (method === 'PUT') shadow = true
        return { shadow_mode: shadow, traffic_multiplier: 1, blocked_routes: [], storage_backend: 'memory' }
      }
      if (path === '/api/optimization/latest') return run('run-1', [transfer()])
      if (path === '/api/transfers') return [transfer()]
      if (path === '/api/transfers/10/reject') {
        hold = new Promise((resolve) => (release = resolve))
        return {}
      }
      if (path === '/api/risks') return hold
    })
    render(<App />)
    fireEvent.click(await screen.findByRole('button', { name: 'Reject' }))
    await waitFor(() => expect(hold).toBeDefined())
    fireEvent.click(screen.getByRole('button', { name: 'Digital twin' }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Use shadow mode' }))
    expect(await screen.findByText(/Shadow mode is on\./)).toBeInTheDocument()
    release({ expiring: [], projected_shortages: [] })
    expect(await screen.findByText('Transfer #10 rejected.')).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: 'Use shadow mode' })).toBeChecked()
  })

  it('counts only transfers that are still to come in a facility’s plan', async () => {
    serve((path) => {
      if (path === '/api/transfers') return [transfer({ status: 'REJECTED', settlement: 'FEE' }), transfer({ id: 8, run_id: 'run-0', status: 'RECEIVED' })]
      if (path === '/api/optimization/latest') return run('run-1', [transfer()])
    })
    render(<App />)
    await screen.findByText(/of 6 units matched/)
    viewAs('HOSPITAL:2')
    expect(await screen.findByText('No current transfers for your facility')).toBeInTheDocument()
    expect(screen.getByText('0 transfers for you')).toBeInTheDocument()

    // Rejecting an approved transfer removed its fee.
    fireEvent.click(screen.getByRole('button', { name: 'Transfer queue' }))
    for (const why of screen.getAllByRole('button', { name: 'Why this transfer' })) fireEvent.click(why)
    expect(screen.queryByText('Fee charged')).not.toBeInTheDocument()
    expect(screen.getByText(/it is not listed here/)).toBeInTheDocument()
  })

  it('does not tell the next viewer about the previous viewer’s action', async () => {
    const finish: Record<string, (reply: unknown) => void> = {}
    const rows = [transfer(), transfer({ id: 13 })]
    serve((path) => {
      if (path === '/api/transfers') return rows
      if (path === '/api/optimization/latest') return run('run-1', rows)
      if (/transfers\/\d+\/reject/.test(path)) return new Promise((resolve) => (finish[path] = resolve))
    })
    render(<App />)
    await screen.findByText(/of 6 units matched/)
    fireEvent.click(screen.getByRole('button', { name: /^Transfer queue/ }))
    for (const reject of screen.getAllByRole('button', { name: 'Reject' })) fireEvent.click(reject)
    viewAs('HOSPITAL:3')
    await screen.findByText(/it is not listed here/)
    finish['/api/transfers/13/reject'](refuse('Transfer #13 has gone'))
    expect(await screen.findByText(/started before the viewer changed did not go through/)).toBeInTheDocument()
    finish['/api/transfers/10/reject']({})
    await waitFor(() => expect(vi.mocked(fetch).mock.calls.filter(([url]) => String(url).endsWith('/api/dashboard')).length).toBeGreaterThan(3))
    expect(screen.queryByText(/#1[03]/, { selector: '.bm-toast span' })).not.toBeInTheDocument()
  })

  it('loads the page again when an action is refused, and keeps the error while other actions finish', async () => {
    let rows = [transfer(), transfer({ id: 13 })]
    let hold: Promise<unknown> | undefined
    let release: (reply: unknown) => void = () => {}
    serve((path) => {
      if (path === '/api/transfers') return rows
      if (path === '/api/optimization/latest') return run('run-1', rows)
      if (path === '/api/transfers/13/reject') return new Promise((resolve) => (release = resolve))
      if (path === '/api/transfers/10/reject') {
        rows = [transfer({ status: 'EXPIRED' }), rows[1]]
        return refuse('Only recommended transfers can be rejected')
      }
      if (path === '/api/risks') return hold
    })
    render(<App />)
    await screen.findByText(/of 6 units matched/)
    fireEvent.click(screen.getByRole('button', { name: /^Transfer queue/ }))
    const [first, second] = screen.getAllByRole('button', { name: 'Reject' })
    fireEvent.click(second)
    fireEvent.click(first)
    expect(await screen.findByText('Only recommended transfers can be rejected')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Replaced/ })).toBeInTheDocument()
    release({})
    expect(await screen.findByText('Transfer #13 rejected.')).toBeInTheDocument()
    expect(screen.getByText('Only recommended transfers can be rejected')).toBeInTheDocument()
  })

  it('does not bring back an earlier plan, or a disruption, that a new plan has closed', async () => {
    let openOld: (reply: unknown) => void = () => {}
    let hold: Promise<unknown> | undefined
    let release: (reply: unknown) => void = () => {}
    let latest = run('run-1', [])
    const disrupted = { ...run('run-2', []), totals: { ...run('', []).totals, requested: 8 } }
    const planned = { ...run('run-3', []), totals: { ...run('', []).totals, requested: 9 } }
    serve((path) => {
      if (path === '/api/optimization') return ['run-1', 'run-0'].map((id) => ({ ...run(id, []), created_at: '2026-12-09T08:00:00' }))
      if (path === '/api/optimization/latest') return latest
      if (path === '/api/optimization/run-0') return new Promise((resolve) => (openOld = resolve))
      if (path === '/api/optimization/run') return (latest = planned)
      if (path === '/api/risks') return hold
      if (path !== '/api/disruptions') return undefined
      hold = new Promise((resolve) => (release = resolve))
      latest = disrupted
      return { before_run_id: 'run-1', after_run: disrupted, diff: { added: [], removed: [], changed: [], summary: '' } }
    })
    render(<App />)
    await screen.findByText(/of 6 units matched/)
    fireEvent.click(screen.getByRole('button', { name: 'Benchmarks' }))
    fireEvent.change(screen.getByLabelText(/disruption/i, { selector: 'select' }), { target: { value: 'TRAFFIC' } })
    fireEvent.click(screen.getByRole('button', { name: /Simulate/ }))
    expect(await screen.findByText(/now the one waiting for approval/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Overview' }))
    fireEvent.change(screen.getByLabelText('Select Optimization Run'), { target: { value: 'run-0' } })
    fireEvent.click(screen.getByRole('button', { name: 'Find transfer plan' }))
    expect(await screen.findByText(/of 9 units matched/)).toBeInTheDocument()
    openOld(run('run-0', []))
    release({ expiring: [], projected_shortages: [] })
    expect(await screen.findByText(/Transfer plan ready/)).toBeInTheDocument()
    expect(screen.getByText(/of 9 units matched/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Benchmarks' }))
    expect(screen.queryByText(/now the one waiting for approval/)).not.toBeInTheDocument()
  })

  it('shows a plan’s transfers even if the transfer list is older than the plan', async () => {
    serve((path) => {
      if (path === '/api/optimization/latest') return run('run-1', [transfer()])
    })
    render(<App />)
    expect(await screen.findByRole('article', { name: 'Transfer 10' })).toBeInTheDocument()
    expect(screen.queryByText('This plan moves nothing')).not.toBeInTheDocument()
  })

  it('gives the transfers of a saved plan their current status', async () => {
    serve((path) => {
      if (path === '/api/optimization/latest') return run('run-1', [transfer(), transfer({ id: 11 })])
      // The last one is from before a reset made elsewhere, after which the ids start again.
      if (path === '/api/transfers') return [transfer({ status: 'DISPATCHED' }), transfer({ id: 11, run_id: 'run-0', status: 'RECEIVED' })]
    })
    render(<App />)
    const detail = await screen.findByRole('article', { name: 'Transfer 10' })
    expect(within(detail).queryByRole('button', { name: /Approve/ })).not.toBeInTheDocument()
    expect(within(detail).queryByText('Needs approval')).not.toBeInTheDocument()
    expect(screen.queryByText('Received')).not.toBeInTheDocument()
  })

  it('drops a disruption result once someone else has made a newer plan', async () => {
    let latest = run('run-1', [])
    serve((path) => {
      if (path === '/api/optimization/latest') return latest
      if (path === '/api/disruptions') {
        latest = run('run-2', [])
        return { before_run_id: 'run-1', after_run: latest, diff: { added: [], removed: [], changed: [], summary: '' } }
      }
    })
    render(<App />)
    await screen.findByText(/of 6 units matched/)
    fireEvent.click(screen.getByRole('button', { name: 'Benchmarks' }))
    fireEvent.click(screen.getByRole('button', { name: /Simulate/ }))
    expect(await screen.findByText(/Disruption simulated/)).toBeInTheDocument()
    expect(screen.getByText(/now the one waiting for approval/)).toBeInTheDocument()

    latest = run('run-3', [])
    viewAs('HOSPITAL:2')
    viewAs('NETWORK_ADMIN:0')
    await waitFor(() => expect(screen.getByRole('button', { name: /Simulate/ })).toBeEnabled())
    await waitFor(() => expect(screen.queryByText(/now the one waiting for approval/)).not.toBeInTheDocument())
  })

  it('says that a new traffic setting needs a new plan, also with live travel times', async () => {
    serve((path, method) => {
      if (path === '/api/health') return { status: 'ok', routing_source: 'google_live', demo_mode: true }
      if (path === '/api/network/settings' && method === 'PUT') return { shadow_mode: false, traffic_multiplier: 2, blocked_routes: [], storage_backend: 'memory' }
    })
    render(<App />)
    fireEvent.click(await screen.findByRole('button', { name: 'Digital twin' }))
    expect(await screen.findByText(/Lengthens the travel times used in new plans/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '2 × normal' }))
    expect(await screen.findByText(/set to ×2\. Re-run the plan to use new travel times/)).toBeInTheDocument()
  })
})
