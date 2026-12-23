import { useRef, useState } from 'react'
import { Plus } from 'lucide-react'
import { restoreFocus } from '../lib/dom'
import { plural } from '../lib/format'
import {
  BLOOD_GROUPS,
  COMPONENTS,
  COMPONENT_LABEL,
  SCREENING_LABEL,
  SCREENING_STATUSES,
  SCREENING_TONE,
  facilityType,
} from '../lib/labels'
import type {
  BloodGroup,
  ComponentType,
  InstitutionSummary,
  InventoryBatch,
  Role,
  ScreeningStatus,
  UnitsByGroup,
} from '../types/api'
import { StockBoard } from './StockBoard'
import { Badge, DemoBadge } from './ui/Badge'
import { BloodUnits } from './ui/BloodGroupTag'
import { Button } from './ui/Button'
import { Field, Select } from './ui/Field'
import { EmptyState, Panel } from './ui/Panel'
import { TableWrap } from './ui/TableWrap'

const FIRST_ROWS = 25
const MORE_ROWS = 50

const COMPONENT_OPTIONS = COMPONENTS.map((c) => ({ value: c, label: COMPONENT_LABEL[c] }))
const GROUP_OPTIONS = BLOOD_GROUPS.map((g) => ({ value: g, label: g }))
const SCREENING_OPTIONS = SCREENING_STATUSES.map((s) => ({ value: s, label: SCREENING_LABEL[s] }))

/** Only cleared stock can go into a transfer plan, so every other status says so in words. */
const NOT_USABLE: Partial<Record<ScreeningStatus, string>> = {
  TESTING: 'Not usable yet',
  QUARANTINED: 'Not usable',
  REACTIVE: 'Not usable',
}

interface Filters {
  group: BloodGroup | ''
  component: ComponentType | ''
  status: ScreeningStatus | ''
  expiring: boolean
}

const NO_FILTERS: Filters = { group: '', component: '', status: '', expiring: false }

interface InventoryViewProps {
  role: Role
  actorInstitutionId: number
  institutions: InstitutionSummary[]
  batches: InventoryBatch[]
  onCreateBatch: (payload: {
    institution_id: number
    component: ComponentType
    blood_group: BloodGroup
    quantity: number
    collected_at: string
    screening_status: ScreeningStatus
  }) => Promise<void>
  onPatchBatch: (
    batchId: number,
    payload: { screening_status?: ScreeningStatus; quantity_available?: number },
  ) => Promise<void>
  /** Blood group to show first, for example when it was chosen on the overview. */
  initialGroup?: BloodGroup | ''
}

export function InventoryView({
  role,
  actorInstitutionId,
  institutions,
  batches,
  onCreateBatch,
  onPatchBatch,
  initialGroup = '',
}: InventoryViewProps) {
  const [filters, setFilters] = useState<Filters>({ ...NO_FILTERS, group: initialGroup })
  const [limit, setLimit] = useState(FIRST_ROWS)
  const [showAdd, setShowAdd] = useState(false)
  const addButtonRef = useRef<HTMLButtonElement>(null)

  // Add batch form state
  const defaultInstId =
    role === 'BLOOD_BANK'
      ? actorInstitutionId
      : (institutions.find((i) => i.type === 'BLOOD_BANK')?.id ?? 1)
  const [formInstId, setFormInstId] = useState<number>(defaultInstId)
  const [formComp, setFormComp] = useState<ComponentType>('RBC')
  const [formGroup, setFormGroup] = useState<BloodGroup>('O+')
  const [formQty, setFormQty] = useState<number>(6)
  const [formScreening, setFormScreening] = useState<ScreeningStatus>('CLEARED')
  const [submitting, setSubmitting] = useState(false)

  const instName = (id: number) => institutions.find((i) => i.id === id)?.name ?? `Facility #${id}`
  const canEdit = role === 'NETWORK_ADMIN' || role === 'BLOOD_BANK'

  const changeFilters = (change: Partial<Filters>) => {
    setFilters((current) => ({ ...current, ...change }))
    setLimit(FIRST_ROWS)
  }

  // The board counts every group that passes the other filters, so it stays usable as the group filter.
  const inScope = batches.filter((b) => {
    if (filters.component && b.component !== filters.component) return false
    if (filters.status && b.screening_status !== filters.status) return false
    if (filters.expiring && (b.hours_to_expiry <= 0 || b.hours_to_expiry > 72)) return false
    return true
  })
  // The API returns batches soonest expiry first; filtering keeps that order.
  const matches = filters.group ? inScope.filter((b) => b.blood_group === filters.group) : inScope
  const shown = matches.slice(0, limit)
  const hidden = matches.length - shown.length
  const filtering = filters.group !== '' || filters.component !== '' || filters.status !== '' || filters.expiring

  const closeAdd = () => {
    setShowAdd(false)
    restoreFocus(() => addButtonRef.current)
  }

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault()
    setSubmitting(true)
    try {
      await onCreateBatch({
        institution_id: role === 'BLOOD_BANK' ? actorInstitutionId : formInstId,
        component: formComp,
        blood_group: formGroup,
        quantity: formQty,
        collected_at: new Date().toISOString(),
        screening_status: formScreening,
      })
      closeAdd()
    } catch {
      // The error is on screen already. Keep the form open so the batch can be saved again.
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Panel
      title="Stock batches"
      tags={<DemoBadge />}
      note={batches.length > 0 && 'Units not yet expired or reserved, cleared for use or not. Choose a group to list only its batches.'}
      flush
      actions={
        canEdit && (
          <Button
            ref={addButtonRef}
            variant={showAdd ? 'secondary' : 'primary'}
            icon={<Plus size={16} aria-hidden="true" />}
            aria-expanded={showAdd}
            aria-controls="add-stock-batch"
            onClick={() => setShowAdd((v) => !v)}
          >
            Add stock batch
          </Button>
        )
      }
    >
      {showAdd && canEdit && (
        <form
          id="add-stock-batch"
          aria-label="Add stock batch"
          onSubmit={handleAdd}
          className="mb-4 grid gap-4 border-y border-rule bg-canvas px-[18px] py-4 max-sm:px-4"
        >
          <p className="text-ink-2">
            Collection time is set to now, and expiry follows from the component's shelf life. Only stock cleared for
            use can go into a transfer plan.
          </p>
          <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-3 sm:grid-cols-4 xl:grid-cols-6">
            {role === 'NETWORK_ADMIN' && (
              <Field label="Facility" htmlFor="stock-facility" className="col-span-2 sm:col-span-4 xl:col-span-2">
                <Select
                  id="stock-facility"
                  value={formInstId}
                  onValue={(v) => setFormInstId(Number(v))}
                  options={institutions.map((i) => ({ value: i.id, label: `${i.name} (${facilityType(i.type)})` }))}
                />
              </Field>
            )}
            <Field label="Component" htmlFor="stock-component">
              <Select
                id="stock-component"
                value={formComp}
                onValue={(v) => setFormComp(v as ComponentType)}
                options={COMPONENT_OPTIONS}
              />
            </Field>
            <Field label="Blood group" htmlFor="stock-blood-group">
              <Select
                id="stock-blood-group"
                value={formGroup}
                onValue={(v) => setFormGroup(v as BloodGroup)}
                options={GROUP_OPTIONS}
              />
            </Field>
            <Field label="Units" htmlFor="stock-units">
              <input
                id="stock-units"
                type="number"
                min={1}
                max={100}
                value={formQty}
                onChange={(e) => setFormQty(Number(e.target.value))}
                className="bm-input bm-num"
              />
            </Field>
            <Field label="Release status" htmlFor="stock-release-status">
              <Select
                id="stock-release-status"
                value={formScreening}
                onValue={(v) => setFormScreening(v as ScreeningStatus)}
                options={SCREENING_OPTIONS}
              />
            </Field>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="primary" disabled={submitting}>
              {submitting ? 'Saving…' : 'Save batch'}
            </Button>
            <Button onClick={closeAdd}>Cancel</Button>
          </div>
        </form>
      )}

      {batches.length === 0 ? (
        <EmptyState title="No stock batches yet">
          {canEdit
            ? 'Choose Add stock batch to add the first one.'
            : 'A network admin can add stock for your facility.'}
        </EmptyState>
      ) : (
        <>
          <div className="grid grid-cols-[minmax(0,1fr)] gap-3 px-[18px] pt-1 pb-3 max-sm:px-4">
            <div role="group" aria-label="Filter by blood group">
              <StockBoard
                data={unitsByGroup(inScope)}
                selected={filters.group}
                onSelect={(group) => changeFilters({ group: filters.group === group ? '' : group })}
              />
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <Select
                auto
                aria-label="Filter by component"
                value={filters.component}
                onValue={(v) => changeFilters({ component: v as Filters['component'] })}
                options={[{ value: '', label: 'All components' }, ...COMPONENT_OPTIONS]}
              />
              <Select
                auto
                aria-label="Filter by release status"
                value={filters.status}
                onValue={(v) => changeFilters({ status: v as Filters['status'] })}
                options={[{ value: '', label: 'All release statuses' }, ...SCREENING_OPTIONS]}
              />
              <label className="bm-check">
                <input
                  type="checkbox"
                  checked={filters.expiring}
                  onChange={(e) => changeFilters({ expiring: e.target.checked })}
                />
                Expiring within 72 hours
              </label>
              {filtering && (
                <Button variant="quiet" onClick={() => changeFilters(NO_FILTERS)}>
                  Clear filters
                </Button>
              )}
            </div>
          </div>

          {/* Always mounted, so a filter that leaves nothing is announced too. */}
          <p role="status" className="sr-only">
            {matches.length === 0
              ? 'No batches match these filters'
              : `Showing ${shown.length.toLocaleString()} of ${plural(matches.length, 'batch', 'batches')}`}
          </p>
          {matches.length === 0 ? (
            <div className="border-t border-rule">
              <EmptyState title="No batches match these filters">
                Choose another blood group, or clear the filters to see all {batches.length.toLocaleString()} batches.
              </EmptyState>
            </div>
          ) : (
            <>
              <TableWrap label="Stock batches" className="border-t border-rule">
                <table className="bm-table bm-table-stack bm-batches">
                  <thead>
                    <tr>
                      <th>Batch</th>
                      <th>Facility</th>
                      <th>Blood</th>
                      <th className="is-num">Available</th>
                      <th className="is-num">Reserved</th>
                      <th className="is-num">Total</th>
                      <th>Expires in</th>
                      <th>Release status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((b) => (
                      <tr key={b.id}>
                        <td data-label="Batch" className="bm-num text-ink-2">#{b.id}</td>
                        <td data-label="Facility">{instName(b.institution_id)}</td>
                        <td data-label="Blood">
                          <BloodUnits group={b.blood_group} component={b.component} />
                        </td>
                        <td data-label="Available" className="is-num font-semibold">{b.quantity_available}</td>
                        <td data-label="Reserved" className="is-num">{b.quantity_reserved}</td>
                        <td data-label="Total" className="is-num">{b.quantity_total}</td>
                        <td data-label="Expires in" className="bm-num">
                          <ExpiryBadge hours={b.hours_to_expiry} />
                        </td>
                        <td data-label="Release status">
                          <ReleaseStatus
                            batch={b}
                            onChange={canEdit ? (screening_status) => onPatchBatch(b.id, { screening_status }) : undefined}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableWrap>
              <div className="bm-table-foot">
                <span>
                  Showing {shown.length.toLocaleString()} of {matches.length.toLocaleString()}{' '}
                  {matches.length === 1 ? 'batch' : 'batches'}, soonest expiry first
                </span>
                {hidden > 0 && (
                  <Button onClick={() => setLimit(limit + MORE_ROWS)}>Show {Math.min(MORE_ROWS, hidden)} more</Button>
                )}
              </div>
            </>
          )}
        </>
      )}
    </Panel>
  )
}

function unitsByGroup(batches: InventoryBatch[]): UnitsByGroup[] {
  return BLOOD_GROUPS.flatMap((blood_group) =>
    COMPONENTS.map((component) => ({
      blood_group,
      component,
      units: batches
        .filter((b) => b.blood_group === blood_group && b.component === component && b.hours_to_expiry > 0)
        .reduce((sum, b) => sum + b.quantity_available, 0),
    })),
  )
}

function ExpiryBadge({ hours }: { hours: number }) {
  if (hours <= 0) return <Badge tone="critical">Expired</Badge>
  if (hours <= 24) return <Badge tone="critical">{hours.toFixed(1)}h (Critical)</Badge>
  if (hours <= 72) return <Badge tone="warn">{hours.toFixed(1)}h (Near)</Badge>
  return (
    <Badge>
      {Math.round(hours / 24)}d ({hours.toFixed(0)}h)
    </Badge>
  )
}

/** The release status, as a select for staff who may change it and as a badge for everyone else. */
function ReleaseStatus({ batch, onChange }: { batch: InventoryBatch; onChange?: (status: ScreeningStatus) => void }) {
  const status = batch.screening_status
  const blocked = NOT_USABLE[status]
  if (!onChange) {
    return (
      <Badge tone={SCREENING_TONE[status]}>
        {SCREENING_LABEL[status]}
        {blocked && `, ${blocked.toLowerCase()}`}
      </Badge>
    )
  }
  return (
    <div className="flex min-w-[170px] flex-wrap items-center gap-x-2 gap-y-1 max-sm:justify-end">
      <Select
        auto
        aria-label={`Screening status for batch ${batch.id}`}
        value={status}
        onValue={(v) => onChange(v as ScreeningStatus)}
        options={SCREENING_OPTIONS}
      />
      {blocked && <Badge tone={SCREENING_TONE[status]}>{blocked}</Badge>}
    </div>
  )
}
