import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import App from '../App'
import {
  card,
  choose,
  inHours,
  loaded,
  openCard,
  openMore,
  openPage,
  openPlanning,
  planResult,
  refuse,
  reject,
  request,
  run,
  scoped,
  serve,
  transfer,
  viewAs,
} from '../test/network'
import type { AllocationBreakdownRow, BenchmarkResponse, InventoryBatch, MetricStats } from '../types/api'
import { CompareView } from './TestViews'
import { TransferFacts } from './TransferCheck'

// Leaflet cannot draw routes in jsdom.
vi.mock('./NetworkMap', () => ({ NetworkMap: () => null }))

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

describe('safety facts of a transfer', () => {
  it('warns about an inexact match only when the plan substitutes a group', () => {
    const { rerender } = render(<TransferFacts transfer={transfer()} role="NETWORK_ADMIN" deadline={null} tooLate={false} />)
    expect(screen.getByText('Exact blood group match')).toBeInTheDocument()
    expect(screen.queryByText(/Not an exact blood group match/)).not.toBeInTheDocument()

    rerender(<TransferFacts transfer={transfer({ substitution: true })} role="NETWORK_ADMIN" deadline={null} tooLate={false} />)
    expect(screen.getByText('Not an exact blood group match. A clinician must review it before use.')).toBeInTheDocument()
    expect(screen.queryByText('Exact blood group match')).not.toBeInTheDocument()
  })
})

describe('method comparison', () => {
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

  it('names a tie only for the scenario it happened in', () => {
    render(<CompareView benchmark={benchmark} running={false} onRun={vi.fn()} onDownloadCsv={vi.fn()} />)
    expect(screen.getByText(/All methods scored the same on/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Facility unavailable' }))
    expect(screen.getByText('Results: facility unavailable')).toBeInTheDocument()
    expect(screen.queryByText(/All methods scored the same on/)).not.toBeInTheDocument()
  })
})

describe('what each viewer sees', () => {
  beforeEach(() => window.localStorage.clear())
  afterEach(() => vi.unstubAllGlobals())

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
    await loaded('Network today')
    openPlanning()
    expect(await planResult()).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Split across blood banks' })).toBeInTheDocument()

    viewAs('BLOOD_BANK:1')
    expect(await screen.findByRole('article', { name: 'Transfer 3' })).toBeInTheDocument()
    expect(screen.getByText('1 transfer needs your approval.')).toBeInTheDocument()
    expect(screen.queryByText(/units matched/)).not.toBeInTheDocument()
    expect(screen.queryByText('Split across blood banks')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '3 cleared units in your stock expire within 72 hours' })).toBeInTheDocument()

    viewAs('HOSPITAL:2')
    expect(await screen.findByText('No open requests')).toBeInTheDocument()
    expect(screen.queryByRole('article')).not.toBeInTheDocument()
  })

  it('keeps an approved transfer in view when later plans leave the facility out', async () => {
    const all = [
      transfer({ id: 1, run_id: 'run-1', status: 'APPROVED' }),
      transfer({ id: 2, run_id: 'run-1', status: 'EXPIRED' }),
      transfer({ id: 3, run_id: 'run-2', status: 'EXPIRED' }),
    ]
    serve((path, _method, viewer) => (path === '/api/transfers' ? scoped(all, viewer) : undefined))
    render(<App />)
    expect(await screen.findByText('No transfers yet')).toBeInTheDocument()
    viewAs('BLOOD_BANK:1')
    expect(await screen.findByRole('article', { name: 'Transfer 1' })).toBeInTheDocument()
    expect(within(screen.getByRole('region', { name: 'To send' })).getAllByRole('article')).toHaveLength(1)
    expect(screen.getByText('1 transfer is ready to send.')).toBeInTheDocument()
  })

  it('opens the page afresh for a new viewer, but stays on the activity log', async () => {
    serve(() => undefined)
    render(<App />)
    await loaded('Network today')
    openPage('Requests')
    fireEvent.click(screen.getByRole('button', { name: 'New request' }))
    choose('Units', '9')
    viewAs('HOSPITAL:2')
    await loaded('Request blood')
    expect(screen.getByLabelText('Units')).toHaveValue(null)

    openMore('Activity log')
    viewAs('BLOOD_BANK:1')
    expect(await screen.findByText('No actions by your team yet')).toBeInTheDocument()
  })

  it('lists the other suppliers of a request as chosen, not as ruled out', async () => {
    const banks = [transfer({ id: 5, alternatives_rejected: [{ source_id: 3, reason: 'group_compatible' }] }), transfer({ id: 6, source_id: 3 })]
    serve((path) => (path === '/api/transfers' ? banks : path === '/api/requests' ? [request()] : path === '/api/optimization/latest' ? run('run-1', banks) : undefined))
    render(<App />)
    await loaded('Network today')
    expect(openCard(5).getByText('Also chosen by this plan for the same request (1)')).toBeInTheDocument()
    expect(screen.queryByText(/ruled out/)).not.toBeInTheDocument()
    // A hospital sees who supplies it, not how the planner chose.
    viewAs('HOSPITAL:2')
    expect(await screen.findByRole('article', { name: 'Request 201' })).toBeInTheDocument()
    expect(screen.queryByText(/considered|Also chosen|ruled out/)).not.toBeInTheDocument()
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
    expect(await screen.findByText('No open requests')).toBeInTheDocument()
  })

  it('does not tell the admin that there is no plan when the plan failed to load', async () => {
    let broken = true
    serve((path) => {
      if (path === '/api/optimization/latest') return broken ? new Error('offline') : run('run-1', [])
    })
    render(<App />)
    expect(await screen.findByText(/^The newest plan could not be loaded/)).toBeInTheDocument()
    expect(screen.queryByText('No transfers yet')).not.toBeInTheDocument()
    openPlanning()
    expect(screen.getByText('The plan could not be loaded')).toBeInTheDocument()
    expect(screen.queryByText('No plan yet')).not.toBeInTheDocument()
    expect(screen.queryByText('Not made yet')).not.toBeInTheDocument()

    broken = false
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await planResult()).toBeInTheDocument()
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
    await loaded('Network today')
    openPlanning('Forecast')
    expect(screen.getByText('No shortages are likely in the next 72 hours')).toBeInTheDocument()
    choose('Look ahead', '24')
    expect(screen.getByText('No shortages are likely in the next 72 hours')).toBeInTheDocument()
    release()
    expect(await screen.findByText('No shortages are likely in the next 24 hours')).toBeInTheDocument()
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
    await loaded('Network today')
    openPlanning()
    expect(screen.getByText('7 units')).toBeInTheDocument()

    openPage('Stock')
    expect(screen.getByText(/^7 units in stock\./)).toBeInTheDocument()
    const label = within(screen.getByRole('region', { name: 'Units by blood group' })).getByText('O negative,', { exact: false }).closest('li')!
    expect(within(label).getByText('7')).toBeInTheDocument()
    expect(screen.getByText('Expired')).toBeInTheDocument()

    fireEvent.click(screen.getByLabelText('Expiring within 72 hours'))
    expect(screen.getByText('20 h left')).toBeInTheDocument()
    expect(screen.queryByText('Expired')).not.toBeInTheDocument()
  })

  it('says that travel times are simulated only for transfers of that plan', async () => {
    const plan = (id: string) => run(id, [transfer({ run_id: id })])
    let latest = plan('run-1')
    let made = 0
    serve((path) => {
      if (path === '/api/transfers') return latest.transfers
      if (path === '/api/requests') return [request()]
      if (path === '/api/optimization/latest') return latest
      if (path === '/api/optimization') return ['run-traffic-2', 'run-traffic-1', 'run-1'].map((id) => ({ ...run(id, []), created_at: '2026-12-09T08:00:00' }))
      if (path.startsWith('/api/optimization/')) return plan(path.split('/').at(-1)!)
      if (path !== '/api/disruptions') return undefined
      latest = plan(`run-traffic-${++made}`)
      return { before_run_id: 'run-1', after_run: latest, diff: { added: [], removed: [], changed: [], summary: '' } }
    })
    render(<App />)
    expect(await screen.findByText('9 min by road (estimated)')).toBeInTheDocument()
    openPlanning('Test a disruption')
    choose('What goes wrong?', 'TRAFFIC')
    fireEvent.click(screen.getByRole('button', { name: 'Make a new plan' }))
    await screen.findByText(/^Disruption tested/)
    openPlanning()
    expect(await screen.findByText('9 min by road (simulated heavy traffic)')).toBeInTheDocument()

    openPlanning('Test a disruption')
    fireEvent.click(screen.getByRole('button', { name: 'Make a new plan' }))
    await waitFor(() => expect(made).toBe(2))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Make a new plan' })).toBeEnabled())
    openPlanning()
    choose('Earlier plans', 'run-1')
    expect(await screen.findByText('9 min by road (estimated)')).toBeInTheDocument()
    choose('Earlier plans', 'run-traffic-1')
    expect(await screen.findByText('9 min by road (simulated heavy traffic)')).toBeInTheDocument()
    // The hospital is told the same about the transfer that is coming to it.
    viewAs('HOSPITAL:2')
    expect(await screen.findByText(/9 min by road \(simulated heavy traffic\)/)).toBeInTheDocument()
  })

  it('tells a facility which travel times its own transfers were planned with', async () => {
    const moves = [transfer({ routing_source: 'estimate_fallback' }), transfer({ id: 11, destination_id: 3, request_ids: [202], routing_source: 'google_live' })]
    serve((path, _method, viewer) => {
      if (path === '/api/health') return { status: 'ok', routing_source: 'google_live', demo_mode: true }
      if (path === '/api/transfers') return scoped(moves, viewer)
      if (path === '/api/requests') return [request(), request({ id: 202, institution_id: 3 })].filter((r) => viewer === 'NETWORK_ADMIN:0' || viewer === `HOSPITAL:${r.institution_id}`)
      if (path === '/api/optimization/latest') return { ...run('run-1', moves), routing_source: 'estimate_fallback' }
    })
    render(<App />)
    await loaded('Network today')
    expect(openCard(10).getByText('9 min by road (estimated)')).toBeInTheDocument()
    expect(openCard(11).getByText('9 min by road (live traffic)')).toBeInTheDocument()
    viewAs('BLOOD_BANK:1')
    await loaded('North Blood Bank')
    expect(openCard(10).getByText('9 min by road (estimated)')).toBeInTheDocument()
    viewAs('HOSPITAL:2')
    expect(await screen.findByText(/9 min by road \(estimated\)/)).toBeInTheDocument()
    viewAs('HOSPITAL:3')
    expect(await screen.findByText(/9 min by road \(live traffic\)/)).toBeInTheDocument()
  })

  it.each([
    [3, 'The request stays open.'],
    [-1, 'The deadline has passed, so ask again if you still need blood.'],
  ])('tells the hospital that units it received cannot be used (%i hours before the deadline)', async (hours, advice) => {
    let row = transfer({ status: 'DISPATCHED' })
    serve((path) => {
      if (path === '/api/transfers') return [row]
      if (path === '/api/requests') return [request({ required_by: inHours(hours) })]
      if (path === '/api/transfers/10/receive') return (row = { ...row, status: 'RECEIVED', units_unusable: 4 })
      if (path === '/api/optimization/latest') return run('run-1', [])
    })
    render(<App />)
    await loaded('Network today')
    viewAs('HOSPITAL:2')
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm receipt' }))
    expect(
      await screen.findByText(`Received, but 4 units cannot be used for this request. Check their release status and expiry. ${advice}`),
    ).toBeInTheDocument()
    expect(screen.getByText('4 units from North Blood Bank arrived but could not be used.')).toBeInTheDocument()
  })

  it('leaves out a simulation that a reset of the demo data has made out of date', async () => {
    const finish: Record<string, (reply: unknown) => void> = {}
    serve((path) => {
      if (path === '/api/benchmark/run' || path === '/api/simulation/twin') return new Promise((resolve) => (finish[path] = resolve))
      if (path === '/api/optimization/latest') return run('run-1', [])
    })
    render(<App />)
    await loaded('Network today')
    openPlanning('Compare methods')
    fireEvent.click(screen.getByRole('button', { name: 'Run the comparison' }))
    openPlanning('Digital twin')
    fireEvent.click(screen.getByRole('button', { name: 'Run digital twin' }))
    openMore('Reset demo data')
    fireEvent.click(screen.getByRole('button', { name: 'Yes, reset it' }))
    await screen.findByText('The demo data is back to its starting state.')

    finish['/api/benchmark/run']({ id: 'b-1', label: 'Simulated', seeds: 1, scenarios: [], notes: [] })
    expect(await screen.findByText(/reset during the comparison, so its result is not shown/)).toBeInTheDocument()
    // The API refuses to save a run whose data changed.
    finish['/api/simulation/twin'](new Error('The record changed'))
    expect(await screen.findByText(/reset during the digital twin run, so its result is not shown/)).toBeInTheDocument()
    expect(screen.queryByText(/The record changed|changed this at the same time/)).not.toBeInTheDocument()
  })

  it('opens nothing by itself after a rejection, so that a second click cannot decide on the next transfer', async () => {
    let rows = [transfer(), transfer({ id: 13 })]
    serve((path) => {
      if (path === '/api/transfers') return rows
      if (path === '/api/optimization/latest') return run('run-1', rows)
      if (path === '/api/transfers/10/reject') return (rows = [transfer({ status: 'REJECTED' }), rows[1]])[0]
    })
    render(<App />)
    await loaded('Network today')
    viewAs('BLOOD_BANK:1')
    await screen.findByRole('article', { name: 'Transfer 10' })
    reject(10)
    expect(await screen.findByText('Rejected: 4 units of A+ red cells to City Hospital. The request stays open.')).toBeInTheDocument()
    expect(screen.queryByRole('article', { name: 'Transfer 10' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Reject' })).not.toBeInTheDocument()
    expect(within(card(13)).getAllByRole('button')[0]).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getByText('1 transfer needs your approval.')).toBeInTheDocument()

    openPage('Stock')
    openPage('Home')
    expect(within(card(13)).getByRole('button', { name: 'Approve transfer' })).toBeInTheDocument()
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
    await screen.findByRole('article', { name: 'Transfer 10' })
    fireEvent.click(screen.getByRole('button', { name: 'Find a new plan' }))
    expect(screen.getByText('This replaces 1 transfer that nobody has approved yet.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Find a new plan' }))
    expect(await screen.findByText(/^Someone else changed this at the same time/)).toBeInTheDocument()
    expect(screen.getByText('No transfer is waiting for approval')).toBeInTheDocument()
  })

  it('still tells a viewer who looked at another view and came back', async () => {
    let finish: (reply: unknown) => void = () => {}
    serve((path, _method, viewer) => {
      if (path === '/api/transfers') return scoped([transfer()], viewer)
      if (path === '/api/optimization/latest') return run('run-1', [transfer()])
      if (path === '/api/transfers/10/reject') return new Promise((resolve) => (finish = resolve))
    })
    render(<App />)
    await screen.findByRole('article', { name: 'Transfer 10' })
    reject(10)
    viewAs('HOSPITAL:3')
    await loaded('Lake Hospital')
    viewAs('NETWORK_ADMIN:0')
    await loaded('Network today')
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
    await screen.findByRole('article', { name: 'Transfer 10' })
    reject(10)
    await waitFor(() => expect(hold).toBeDefined())
    openMore('Network settings')
    fireEvent.click(screen.getByRole('checkbox', { name: 'Use shadow mode' }))
    expect(await screen.findByText(/^Shadow mode is on\. Plans are recorded, but/)).toBeInTheDocument()
    release({ expiring: [], projected_shortages: [] })
    expect(await screen.findByText(/^Rejected: 4 units/)).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: 'Use shadow mode' })).toBeChecked()
  })

  it('shows a facility only the transfers that are still to come, and the others under Past transfers', async () => {
    serve((path) => {
      if (path === '/api/transfers') return [transfer({ status: 'REJECTED', settlement: 'FEE' }), transfer({ id: 8, run_id: 'run-0', status: 'RECEIVED' })]
      if (path === '/api/optimization/latest') return run('run-1', [transfer()])
    })
    render(<App />)
    await loaded('Network today')
    viewAs('HOSPITAL:2')
    expect(await screen.findByText('No open requests')).toBeInTheDocument()
    expect(screen.queryByRole('article')).not.toBeInTheDocument()

    openMore('Past transfers')
    expect(screen.getAllByRole('article')).toHaveLength(2)
    // Rejecting an approved transfer removed its fee.
    expect(openCard(10).getByText('Settlement').nextSibling).toHaveTextContent('None')
    // The other facility is named although the hospital gets only its own row.
    expect(within(card(8)).getByText(/from North Blood Bank/)).toBeInTheDocument()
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
    await screen.findByRole('article', { name: 'Transfer 10' })
    reject(10)
    reject(13)
    viewAs('HOSPITAL:3')
    await loaded('Lake Hospital')
    finish['/api/transfers/13/reject'](refuse('Transfer #13 has gone'))
    expect(await screen.findByText(/started before the viewer changed did not go through/)).toBeInTheDocument()
    finish['/api/transfers/10/reject']({})
    await waitFor(() => expect(vi.mocked(fetch).mock.calls.filter(([url]) => String(url).endsWith('/api/dashboard')).length).toBeGreaterThan(3))
    expect(screen.queryByText(/#1[03]|Rejected|City Hospital/, { selector: '.bm-toast span' })).not.toBeInTheDocument()
  })

  it('loads the page again when an action is refused, and keeps the error while other actions finish', async () => {
    let rows = [transfer(), transfer({ id: 13 })]
    let release: (reply: unknown) => void = () => {}
    serve((path) => {
      if (path === '/api/transfers') return rows
      if (path === '/api/optimization/latest') return run('run-1', rows)
      if (path === '/api/transfers/13/reject') return new Promise((resolve) => (release = resolve))
      if (path === '/api/transfers/10/reject') {
        rows = [transfer({ status: 'EXPIRED' }), rows[1]]
        return refuse('Only recommended transfers can be rejected')
      }
    })
    render(<App />)
    await screen.findByRole('article', { name: 'Transfer 10' })
    reject(13)
    reject(10)
    const refusal = 'Someone has already decided on this transfer, or a newer plan replaced it.'
    expect(await screen.findByText(refusal)).toBeInTheDocument()
    expect(screen.queryByRole('article', { name: 'Transfer 10' })).not.toBeInTheDocument()
    release({})
    expect(await screen.findByText(/^Rejected: 4 units/)).toBeInTheDocument()
    expect(screen.getByText(refusal)).toBeInTheDocument()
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
    await loaded('Network today')
    openPlanning('Test a disruption')
    fireEvent.click(screen.getByRole('button', { name: 'Make a new plan' }))
    expect(await screen.findByText(/now the one waiting for approval/)).toBeInTheDocument()

    openPlanning()
    choose('Earlier plans', 'run-0')
    fireEvent.click(screen.getByRole('button', { name: 'Find a new plan' }))
    expect(await planResult(9)).toBeInTheDocument()
    openOld(run('run-0', []))
    release({ expiring: [], projected_shortages: [] })
    expect(await screen.findByText(/^Plan ready/)).toBeInTheDocument()
    expect(await planResult(9)).toBeInTheDocument()
    openPlanning('Test a disruption')
    expect(screen.queryByText(/now the one waiting for approval/)).not.toBeInTheDocument()
  })

  it('shows a plan’s transfers even if the transfer list is older than the plan', async () => {
    serve((path) => {
      if (path === '/api/optimization/latest') return run('run-1', [transfer()])
    })
    render(<App />)
    await loaded('Network today')
    openPlanning()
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
    await loaded('Network today')
    openPlanning()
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
    await loaded('Network today')
    openPlanning('Test a disruption')
    fireEvent.click(screen.getByRole('button', { name: 'Make a new plan' }))
    expect(await screen.findByText(/^Disruption tested/)).toBeInTheDocument()
    expect(screen.getByText(/now the one waiting for approval/)).toBeInTheDocument()

    latest = run('run-3', [])
    viewAs('HOSPITAL:2')
    viewAs('NETWORK_ADMIN:0')
    await loaded('Network today')
    openPlanning('Test a disruption')
    await waitFor(() => expect(screen.getByRole('button', { name: 'Make a new plan' })).toBeEnabled())
    await waitFor(() => expect(screen.queryByText(/now the one waiting for approval/)).not.toBeInTheDocument())
  })

  it('says that a new traffic setting needs a new plan, also with live travel times', async () => {
    serve((path, method) => {
      if (path === '/api/health') return { status: 'ok', routing_source: 'google_live', demo_mode: true }
      if (path === '/api/network/settings' && method === 'PUT') return { shadow_mode: false, traffic_multiplier: 2, blocked_routes: [], storage_backend: 'memory' }
    })
    render(<App />)
    await loaded('Network today')
    openMore('Network settings')
    expect(screen.getByText(/Lengthens the travel times used in new plans/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '2 × normal' }))
    expect(await screen.findByText(/set to 2 times normal\. Find a new plan to use the new travel times/)).toBeInTheDocument()
  })
})
