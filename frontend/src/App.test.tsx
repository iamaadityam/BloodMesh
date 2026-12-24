import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { OptimizationHighlight } from './components/OptimizationHighlight'
import { InventoryView } from './components/InventoryView'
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
  it('renders OptimizationHighlight with synthetic label, explanation, and approve action', () => {
    const onApprove = vi.fn().mockResolvedValue(undefined)
    render(
      <OptimizationHighlight
        role="NETWORK_ADMIN"
        institutions={MOCK_INSTITUTIONS}
        latestRun={MOCK_RUN}
        history={[]}
        running={false}
        onRunOptimization={vi.fn()}
        onSelectRunId={vi.fn()}
        onApproveTransfer={onApprove}
        onRejectTransfer={vi.fn()}
        selectedTransferId={null}
        onSelectTransferId={vi.fn()}
      />,
    )

    expect(screen.getByText('Recommended transfer plan')).toBeInTheDocument()
    expect(screen.getByText('DEMO DATA')).toBeInTheDocument()
    expect(screen.getByText('OPTIMAL')).toBeInTheDocument()
    expect(
      screen.getByText(
        'Selected AIIMS Blood Bank for Safdarjung Hospital: 6 eligible unit(s), ETA 9 min.',
      ),
    ).toBeInTheDocument()
    expect(screen.getByText('RESERVE_FLOOR')).toBeInTheDocument()

    fireEvent.click(screen.getByText('Approve (Fee)'))
    expect(onApprove).toHaveBeenCalledWith(10, 'FEE')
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
        onCreateBatch={vi.fn()}
        onPatchBatch={vi.fn()}
      />,
    )

    expect(screen.getByText('18.0h (Critical)')).toBeInTheDocument()
    expect(screen.getByText('15d (360h)')).toBeInTheDocument()

    fireEvent.click(screen.getByLabelText(/Expiring/i))
    expect(screen.getByText('18.0h (Critical)')).toBeInTheDocument()
    expect(screen.queryByText('15d (360h)')).not.toBeInTheDocument()
  })
})
