import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { InventoryView } from './components/InventoryView'
import { TransferPanel } from './components/TransferTasks'
import type { InstitutionSummary, InventoryBatch, OptimizationRunPayload } from './types/api'

const MOCK_INSTITUTIONS: InstitutionSummary[] = [
  {
    id: 1,
    name: 'AIIMS Blood Bank',
    type: 'BLOOD_BANK',
    lat: 28.5672,
    lng: 77.21,
    operating_status: 'OPERATIONAL',
    licence_valid: true,
    status_summary: 'SURPLUS',
    total_units: 40,
    transferable_units: 25,
    open_demand_units: 0,
  },
  {
    id: 2,
    name: 'Safdarjung Hospital',
    type: 'HOSPITAL',
    lat: 28.568,
    lng: 77.206,
    operating_status: 'OPERATIONAL',
    licence_valid: true,
    status_summary: 'SHORTAGE',
    total_units: 8,
    transferable_units: 0,
    open_demand_units: 6,
  },
]

const MOCK_RUN: OptimizationRunPayload = {
  id: 'run-123',
  strategy: 'BLOODMESH',
  compat_mode: 'STRICT',
  solver_status: 'OPTIMAL',
  runtime_ms: 14.2,
  input_snapshot_version: 'v1',
  routing_source: 'demo_estimate',
  totals: {
    requested: 6,
    fulfilled: 6,
    unmet: 0,
    by_urgency: {
      CRITICAL: { requested: 6, fulfilled: 6 },
      URGENT: { requested: 0, fulfilled: 0 },
      ROUTINE: { requested: 0, fulfilled: 0 },
    },
  },
  transfers: [
    {
      id: 10,
      run_id: 'run-123',
      status: 'RECOMMENDED',
      source_id: 1,
      destination_id: 2,
      component: 'RBC',
      blood_group: 'A+',
      quantity: 6,
      batch_ids: [101],
      request_ids: [201],
      distance_km: 2.1,
      eta_minutes: 9,
      routing_source: 'demo_estimate',
      units_unusable: 0,
      planned_dispatch_at: '2026-12-09T10:00:00',
      expected_arrival_at: '2026-12-09T10:09:00',
      expiry_margin_hours: 48.5,
      transport_cost_inr: 63,
      processing_fee_inr: 900,
      settlement: null,
      substitution: false,
      requires_clinical_approval: false,
      explanation: 'Selected AIIMS Blood Bank for Safdarjung Hospital: 6 eligible unit(s), ETA 9 min.',
      checks: [{ name: 'RESERVE_FLOOR', passed: true }],
      alternatives_rejected: [{ source_id: 3, reason: 'Longer ETA' }],
    },
  ],
  unmet: [],
}

describe('BloodMesh Frontend Components', () => {
  it('renders a proposed transfer with the demo label, its checks, the planner’s note and the approve action', async () => {
    const onApprove = vi.fn().mockResolvedValue(undefined)
    const nothing = vi.fn().mockResolvedValue(undefined)
    render(
      <TransferPanel
        role="NETWORK_ADMIN"
        title="To approve"
        institutions={MOCK_INSTITUTIONS}
        transfers={MOCK_RUN.transfers}
        tasks={MOCK_RUN.transfers}
        requests={[]}
        openFirst
        onApprove={onApprove}
        onReject={nothing}
        onCancel={nothing}
        onDispatch={nothing}
        onReceive={nothing}
      />,
    )

    expect(screen.getByRole('heading', { name: 'To approve' })).toBeInTheDocument()
    expect(screen.getByText('DEMO DATA')).toBeInTheDocument()
    expect(screen.getByText('The safety check passed')).toBeInTheDocument()
    expect(
      screen.getByText(
        'Selected AIIMS Blood Bank for Safdarjung Hospital: 6 eligible unit(s), ETA 9 min.',
      ),
    ).toBeInTheDocument()
    expect(screen.getByText('Reserve floor')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Approve transfer' }))
    expect(onApprove).toHaveBeenCalledWith(10, 'FEE')
    await waitFor(() => expect(screen.getByRole('button', { name: 'Approve transfer' })).toBeEnabled())
  })

  it('renders InventoryView with expiry coloring and filters', () => {
    const batches: InventoryBatch[] = [
      {
        id: 1,
        institution_id: 1,
        component: 'PLATELETS',
        blood_group: 'O-',
        phenotype_tags: [],
        quantity_total: 5,
        quantity_available: 5,
        quantity_reserved: 0,
        screening_status: 'CLEARED',
        collected_at: '2026-12-08T10:00:00',
        expires_at: '2026-12-10T04:00:00',
        hours_to_expiry: 18.0,
        at_risk: true,
      },
      {
        id: 2,
        institution_id: 1,
        component: 'RBC',
        blood_group: 'A+',
        phenotype_tags: [],
        quantity_total: 12,
        quantity_available: 12,
        quantity_reserved: 0,
        screening_status: 'CLEARED',
        collected_at: '2026-12-01T10:00:00',
        expires_at: '2026-12-25T10:00:00',
        hours_to_expiry: 360.0,
        at_risk: false,
      },
    ]

    render(
      <InventoryView
        role="NETWORK_ADMIN"
        actorInstitutionId={0}
        institutions={MOCK_INSTITUTIONS}
        batches={batches}
        transfers={[]}
        onCreateBatch={vi.fn()}
        onPatchBatch={vi.fn()}
        onSubmitFile={vi.fn()}
      />,
    )

    expect(screen.getByText('18 h left')).toBeInTheDocument()
    expect(screen.getByText('15 days left')).toBeInTheDocument()

    fireEvent.click(screen.getByLabelText(/Expiring/i))
    expect(screen.getByText('18 h left')).toBeInTheDocument()
    expect(screen.queryByText('15 days left')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }))
    fireEvent.change(screen.getByLabelText('Find a batch number'), { target: { value: '#2' } })
    expect(screen.getByText('15 days left')).toBeInTheDocument()
    expect(screen.queryByText('18 h left')).not.toBeInTheDocument()
  })

  it('names the places that hold units of a batch, for a recall, and saves only what changed', async () => {
    const batch: InventoryBatch = {
      id: 101,
      institution_id: 1,
      component: 'RBC',
      blood_group: 'A+',
      phenotype_tags: [],
      quantity_total: 12,
      quantity_available: 6,
      quantity_reserved: 6,
      screening_status: 'CLEARED',
      collected_at: '2026-12-01T10:00:00',
      expires_at: '2026-12-25T10:00:00',
      hours_to_expiry: 360,
      at_risk: false,
    }
    const onPatch = vi.fn().mockResolvedValue(undefined)
    render(
      <InventoryView
        role="BLOOD_BANK"
        actorInstitutionId={1}
        institutions={MOCK_INSTITUTIONS}
        batches={[batch]}
        transfers={[{ ...MOCK_RUN.transfers[0], status: 'DISPATCHED' }, { ...MOCK_RUN.transfers[0], id: 11, status: 'REJECTED' }]}
        onCreateBatch={vi.fn()}
        onPatchBatch={onPatch}
        onSubmitFile={vi.fn()}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Edit batch 101' }))
    expect(screen.getByText('On the way to Safdarjung Hospital. If you recall this batch, tell them now.')).toBeInTheDocument()
    expect(screen.getByText('6 more are reserved for approved transfers.')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Release status', { selector: '#edit-status-101' }), { target: { value: 'QUARANTINED' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(onPatch).toHaveBeenCalledWith(101, { screening_status: 'QUARANTINED' })
    await waitFor(() => expect(screen.queryByRole('form', { name: 'Edit batch 101' })).not.toBeInTheDocument())
  })

  it('lets a hospital look at its stock but not change single batches', () => {
    render(
      <InventoryView
        role="HOSPITAL"
        actorInstitutionId={2}
        institutions={MOCK_INSTITUTIONS}
        batches={[]}
        transfers={[]}
        onCreateBatch={vi.fn()}
        onPatchBatch={vi.fn()}
        onSubmitFile={vi.fn()}
      />,
    )
    expect(screen.queryByRole('button', { name: 'Add stock' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Update stock from a file' })).toBeInTheDocument()
  })
})
