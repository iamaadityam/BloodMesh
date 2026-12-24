import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { AllocationBreakdown } from './AllocationBreakdown'
import { WorkflowStages } from './CurrentPlan'
import { DigitalTwinView } from './DigitalTwinView'
import { DonorCall, DonorsNearby } from './DonorCall'
import { StockFile } from './StockFile'
import { canOpen, menuFor } from '../lib/pages'
import type { AllocationBreakdownRow, DonorAlert, MetricStats, TwinKpi, TwinResponse } from '../types/api'

const ROW: AllocationBreakdownRow = {
  request_id: 7,
  institution_id: 9,
  institution_name: 'City General Hospital',
  component: 'RBC',
  blood_group: 'O-',
  urgency: 'CRITICAL',
  units_requested: 12,
  units_allocated: 12,
  exact_match: true,
  avg_eta_minutes: 18.7,
  compatible_pct: 100,
  lines: [
    { source_id: 1, source_name: 'Central Blood Bank', blood_group: 'O-', units: 5, eta_minutes: 12, distance_km: 4, expires_at: '2026-12-11T12:00:00', batch_ids: [1], reason: 'Soonest expiry (FEFO)' },
    { source_id: 2, source_name: 'North Regional Bank', blood_group: 'O-', units: 4, eta_minutes: 18, distance_km: 7, expires_at: '2026-12-12T12:00:00', batch_ids: [2], reason: 'Fastest route, reserve safe' },
    { source_id: 3, source_name: 'East Valley Bank', blood_group: 'O-', units: 1, eta_minutes: 29, distance_km: 11, expires_at: '2026-12-13T12:00:00', batch_ids: [3], reason: 'Reserve-safe split to complete the order' },
  ],
}

const ALERT: DonorAlert = {
  id: 3,
  request_id: 5,
  institution_id: 9,
  component: 'RBC',
  blood_group: 'B-',
  eligible_donor_groups: ['B-', 'O-'],
  required_phenotype_tags: [],
  units_needed: 4,
  units_awaiting_approval: 0,
  urgency: 'URGENT',
  reason: 'network stock exhausted',
  status: 'OPEN',
  run_id: 'r1',
  created_at: '2026-12-09T10:00:00',
  collection_sites: [{ institution_id: 1, name: 'Central Blood Bank', eta_minutes: 12 }],
}

const stat = (mean: number): MetricStats => ({ mean, min: mean, max: mean })
const kpis = (o: Partial<Record<TwinKpi, number>>) => {
  const keys: TwinKpi[] = ['wastage_pct', 'urgent_fulfilment_pct', 'avg_delivery_min', 'transport_cost_inr', 'inventory_utilisation_pct', 'fulfilment_pct', 'unmet_units', 'late_units', 'wasted_units', 'demand_units', 'distance_km', 'shipments', 'runtime_ms', 'replans', 'collected_units', 'in_transit_at_end']
  return Object.fromEntries(keys.map((k) => [k, stat(o[k] ?? 0)])) as Record<TwinKpi, MetricStats>
}
const TWIN: TwinResponse = {
  id: 't1',
  label: 'Discrete-event simulation on synthetic data',
  scenario: 'EMERGENCY_SURGE',
  scenario_description: 'Sudden multi-trauma demand spike at one hub hospital.',
  seeds: 1,
  horizon_hours: 24,
  replan_hours: 6,
  compat_mode: 'COMPATIBLE',
  supply_ratio: 1,
  baseline: 'NEAREST_FIRST',
  strategies: {
    INDEPENDENT: kpis({ wastage_pct: 14, shipments: 0 }),
    NEAREST_FIRST: kpis({ wastage_pct: 9, avg_delivery_min: 30, shipments: 100 }),
    MIN_COST_FLOW: kpis({ wastage_pct: 8, avg_delivery_min: 31, shipments: 110 }),
  },
  vs_baseline: {
    INDEPENDENT: {
      wastage_pct: { delta: 5, pct: 55.6, verdict: 'worse' },
      avg_delivery_min: { delta: null, pct: null, verdict: 'not_applicable' },
    },
    MIN_COST_FLOW: {
      wastage_pct: { delta: -1, pct: -11.1, verdict: 'better' },
      avg_delivery_min: { delta: 1, pct: 3.3, verdict: 'worse' },
    },
  },
  timeline: {
    INDEPENDENT: [{ hour: 0, wasted_units: 0, unmet_units: 0, served_on_time: 0, in_transit_units: 0 }],
    NEAREST_FIRST: [{ hour: 0, wasted_units: 0, unmet_units: 0, served_on_time: 0, in_transit_units: 0 }],
    MIN_COST_FLOW: [{ hour: 0, wasted_units: 0, unmet_units: 0, served_on_time: 0, in_transit_units: 0 }],
  },
  wall_time_ms: 1200,
  notes: ['Results are simulated and are not evidence of real-world performance.'],
}

describe('Pitch-deck feature components', () => {
  it('shows every supplying bank with its selection reason and the totals row', () => {
    render(<AllocationBreakdown rows={[ROW]} />)
    expect(screen.getByText('Central Blood Bank')).toBeInTheDocument()
    expect(screen.getByText('Soonest expiry (FEFO)')).toBeInTheDocument()
    expect(screen.getByText('Reserve-safe split to complete the order')).toBeInTheDocument()
    expect(screen.getByText('1 unit (O-)')).toBeInTheDocument()
    expect(screen.getByText('Exact 12-unit match')).toBeInTheDocument()
    expect(screen.getByText(/100% ABO\/Rh safe/)).toBeInTheDocument()
  })

  it('lets those who may close a call for donors do so, and shows a blood bank only the call', async () => {
    const onUpdate = vi.fn().mockResolvedValue(undefined)
    const { rerender } = render(<DonorCall alert={ALERT} onUpdate={onUpdate} />)
    expect(screen.getByText('B−, O−')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Donors found' }))
    expect(onUpdate).toHaveBeenCalledWith(3, 'RESOLVED')
    await waitFor(() => expect(screen.getByRole('button', { name: 'Donors found' })).toBeEnabled())

    rerender(<DonorsNearby alerts={[ALERT]} institutions={[]} />)
    expect(screen.getByText('B−, O−')).toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('tells donors’ sites about a phenotype, and which units still wait for approval', () => {
    const show = (alert: Partial<DonorAlert>) => <DonorsNearby alerts={[{ ...ALERT, ...alert }]} institutions={[]} />
    const { rerender } = render(show({}))
    expect(screen.queryByText(/Donors must also match|Proposed transfers/)).not.toBeInTheDocument()
    rerender(show({ required_phenotype_tags: ['KELL_NEG'], units_needed: 1, units_awaiting_approval: 3 }))
    expect(screen.getByText(/Donors must also match: .*Kell/i)).toBeInTheDocument()
    expect(screen.getByText('Proposed transfers cover 3 more units, if they are approved.')).toBeInTheDocument()
    rerender(show({ units_needed: 0, units_awaiting_approval: 4 }))
    expect(screen.getByText('Proposed transfers cover these units, if they are approved.')).toBeInTheDocument()
    expect(screen.queryByText(/\b0\b/)).not.toBeInTheDocument()
  })

  it('explains in plain words why rows of a stock file were not saved', async () => {
    const reasons = {
      'collection in the future': 'The collection time is in the future.',
      'component or blood group differs from units in an approved transfer':
        'Units of this batch are in an approved transfer, so its component and blood group cannot change.',
      'batch listed twice in this file': 'This batch is in the file more than once. Its quantity and dates come from the first row.',
      'quantity below units reserved for approved transfers; screening status saved': 'Its new release status was saved.',
    }
    const rejected = Object.keys(reasons).map((error, i) => ({ row: i + 1, external_ref: `L${i + 1}`, error }))
    const onSubmit = vi.fn().mockResolvedValue({ institution_id: 1, created: 0, updated: 0, rejected })
    render(<StockFile role="BLOOD_BANK" actorInstitutionId={1} institutions={[]} onSubmit={onSubmit} onClose={vi.fn()} />)
    // Nothing can be sent before a file is chosen, and sample rows only appear when asked for.
    expect(screen.getByRole('button', { name: 'Update stock' })).toBeDisabled()
    fireEvent.click(screen.getByText('Fill in sample rows'))
    fireEvent.click(screen.getByRole('button', { name: 'Update stock' }))
    for (const text of Object.values(reasons)) expect(await screen.findByText(new RegExp(text))).toBeInTheDocument()
    expect(screen.queryByText(/screening status saved/)).not.toBeInTheDocument()
  })

  it('renders twin KPIs against the baseline and never credits a no-transfer strategy', () => {
    render(
      <DigitalTwinView result={TWIN} running={false} onRun={vi.fn()} />,
    )
    const deliveryRow = screen.getByText('Average delivery time').closest('tr') as HTMLElement
    expect(within(deliveryRow).getByText('n/a: no transfers')).toBeInTheDocument()
    expect(within(deliveryRow).getByText(/worse \(\+3\.3%\)/)).toBeInTheDocument()
    const wastageRow = screen.getByText('Blood wastage').closest('tr') as HTMLElement
    expect(within(wastageRow).getByText(/better \(-11\.1%\)/)).toBeInTheDocument()
  })

  it('gives the twin and the other planning pages to the network admin only', () => {
    expect(canOpen('NETWORK_ADMIN', 'planning')).toBe(true)
    for (const role of ['HOSPITAL', 'BLOOD_BANK'] as const) {
      expect(canOpen(role, 'planning')).toBe(false)
      expect(canOpen(role, 'settings')).toBe(false)
      expect([...menuFor(role, true).main, ...menuFor(role, true).more].map((p) => p.id)).not.toContain('planning')
    }
  })

  it('runs the selected scenario', () => {
    const onRun = vi.fn()
    render(<DigitalTwinView result={null} running={false} onRun={onRun} />)
    fireEvent.click(screen.getByRole('radio', { name: /Traffic disruption/ }))
    fireEvent.click(screen.getByText('Run digital twin'))
    expect(onRun).toHaveBeenCalledWith(expect.objectContaining({ scenario: 'TRAFFIC_DISRUPTION' }))
  })

  it('shows the five workflow stages with live counts', () => {
    render(<WorkflowStages stats={{ stockUnits: 989, shortages: 4, hours: 72, plan: '54 of 60 units matched', donorCalls: 2, toApprove: 25 }} />)
    const stages = within(screen.getByRole('list', { name: 'From stock to approval' })).getAllByRole('listitem')
    expect(stages.map((s) => s.textContent)).toEqual([
      '1. Stock989 units',
      '2. Forecast4 likely shortages in 72 h',
      '3. Plan54 of 60 units matched',
      '4. Transfers and donor calls25 proposed transfers, 2 donor calls',
      '5. Staff approval25 waiting',
    ])
  })
})
