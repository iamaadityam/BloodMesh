import { Fragment, useRef, useState, type FormEvent } from 'react'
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
  groupName,
} from '../lib/labels'
import { unitsByGroup } from '../lib/stock'
import type {
  BloodGroup,
  ComponentType,
  InstitutionSummary,
  InventoryBatch,
  InventoryFeedResult,
  Role,
  ScreeningStatus,
  TransferItem,
} from '../types/api'
import { StockFile } from './StockFile'
import { StockBoard } from './StockBoard'
import { Badge, DemoBadge } from './ui/Badge'
import { BloodUnits } from './ui/BloodGroupTag'
import { Button } from './ui/Button'
import { Field, Select } from './ui/Field'
import { EmptyState, Panel } from './ui/Panel'
import { TableWrap } from './ui/TableWrap'

const FIRST_ROWS = 10
const MORE_ROWS = 50

const CHOOSE = { value: '', label: 'Choose' }
const COMPONENT_OPTIONS = COMPONENTS.map((c) => ({ value: c, label: COMPONENT_LABEL[c] }))
const GROUP_OPTIONS = BLOOD_GROUPS.map((g) => ({ value: g, label: groupName(g) }))

/** Only cleared stock can go into a plan, so every other status says so in words. */
const NOT_USABLE: Partial<Record<ScreeningStatus, string>> = {
  TESTING: 'not usable yet',
  QUARANTINED: 'not usable',
  REACTIVE: 'not usable',
}
const statusText = (s: ScreeningStatus) => (NOT_USABLE[s] ? `${SCREENING_LABEL[s]}, ${NOT_USABLE[s]}` : SCREENING_LABEL[s])
const SCREENING_OPTIONS = SCREENING_STATUSES.map((s) => ({ value: s, label: statusText(s) }))

interface Filters {
  find: string
  group: BloodGroup | ''
  component: ComponentType | ''
  status: ScreeningStatus | ''
  expiring: boolean
}

const NO_FILTERS: Filters = { find: '', group: '', component: '', status: '', expiring: false }

export interface NewBatch {
  institution_id: number
  component: ComponentType
  blood_group: BloodGroup
  quantity: number
  screening_status: ScreeningStatus
}

export type BatchChange = { screening_status?: ScreeningStatus; quantity_available?: number }

interface InventoryViewProps {
  role: Role
  actorInstitutionId: number
  institutions: InstitutionSummary[]
  batches: InventoryBatch[]
  /** Shows where the units of a batch went, which matters when it is recalled. */
  transfers: TransferItem[]
  onCreateBatch: (payload: NewBatch) => Promise<void>
  onPatchBatch: (batchId: number, payload: BatchChange) => Promise<void>
  onSubmitFile: (institutionId: number, csv: string) => Promise<InventoryFeedResult>
  /** Opens the list on what expires within 72 hours. */
  startExpiring?: boolean
}

export function InventoryView({
  role,
  actorInstitutionId,
  institutions,
  batches,
  transfers,
  onCreateBatch,
  onPatchBatch,
  onSubmitFile,
  startExpiring = false,
}: InventoryViewProps) {
  const [filters, setFilters] = useState<Filters>({ ...NO_FILTERS, expiring: startExpiring })
  const [limit, setLimit] = useState(FIRST_ROWS)
  const [form, setForm] = useState<'batch' | 'file' | null>(null)
  const [editing, setEditing] = useState<number | null>(null)
  const addRef = useRef<HTMLButtonElement>(null)

  const instName = (id: number) => institutions.find((i) => i.id === id)?.name ?? `Facility #${id}`
  const isAdmin = role === 'NETWORK_ADMIN'
  const canEdit = role !== 'HOSPITAL'

  const changeFilters = (change: Partial<Filters>) => {
    setFilters((current) => ({ ...current, ...change }))
    setLimit(FIRST_ROWS)
    setEditing(null)
  }

  const wanted = filters.find.trim().replace(/^#/, '').toLowerCase()
  // The API returns batches soonest expiry first; filtering keeps that order.
  const matches = batches.filter((b) => {
    if (wanted && String(b.id) !== wanted && !b.external_ref?.toLowerCase().includes(wanted)) return false
    if (filters.group && b.blood_group !== filters.group) return false
    if (filters.component && b.component !== filters.component) return false
    if (filters.status && b.screening_status !== filters.status) return false
    return !filters.expiring || (b.hours_to_expiry > 0 && b.hours_to_expiry <= 72)
  })
  const shown = matches.slice(0, limit)
  const hidden = matches.length - shown.length
  const filtering = Object.values(filters).some(Boolean)

  const closeForm = () => {
    setForm(null)
    restoreFocus(() => addRef.current)
  }

  const openFile = () => {
    setForm('file')
    restoreFocus(() => document.getElementById('feed-facility') ?? document.getElementById('feed-file'))
  }

  const addLabel = canEdit ? 'Add stock' : 'Update stock from a file'
  const showEditColumns = isAdmin ? 6 : canEdit ? 5 : 4

  return (
    <div className="bm-stack bm-stock">
      <Panel
        title="Batches"
        tags={<DemoBadge />}
        note={role === 'HOSPITAL' && 'If a plan takes units from your hospital, the network admin handles that transfer.'}
        flush
        actions={
          <Button
            ref={addRef}
            icon={canEdit && <Plus size={16} aria-hidden="true" />}
            aria-expanded={form !== null}
            aria-controls="add-stock"
            onClick={() => setForm(form ? null : canEdit ? 'batch' : 'file')}
          >
            {addLabel}
          </Button>
        }
      >
        {form && (
          <div id="add-stock" className="bm-inset">
            {form === 'batch' ? (
              <AddBatch
                role={role}
                actorInstitutionId={actorInstitutionId}
                institutions={institutions}
                onSave={onCreateBatch}
                onClose={closeForm}
                onUseFile={openFile}
              />
            ) : (
              <StockFile
                role={role}
                actorInstitutionId={actorInstitutionId}
                institutions={institutions}
                onSubmit={onSubmitFile}
                onClose={closeForm}
              />
            )}
          </div>
        )}

        {batches.length === 0 ? (
          <EmptyState title="No stock is listed yet">Choose {addLabel} to list what your facility holds.</EmptyState>
        ) : (
          <>
            <div className="bm-filters">
              {canEdit && (
                <Field label="Find a batch number" htmlFor="stock-find">
                  <input
                    id="stock-find"
                    type="search"
                    value={filters.find}
                    onChange={(e) => changeFilters({ find: e.target.value })}
                    className="bm-input"
                  />
                </Field>
              )}
              <Field label="Blood group" htmlFor="stock-filter-group">
                <Select
                  id="stock-filter-group"
                  value={filters.group}
                  onValue={(v) => changeFilters({ group: v as Filters['group'] })}
                  options={[{ value: '', label: 'All blood groups' }, ...GROUP_OPTIONS]}
                />
              </Field>
              <label className="bm-check">
                <input type="checkbox" checked={filters.expiring} onChange={(e) => changeFilters({ expiring: e.target.checked })} />
                Expiring within 72 hours
              </label>
              {filtering && <Button variant="quiet" onClick={() => changeFilters(NO_FILTERS)}>Clear filters</Button>}
              <details className="bm-disclosure bm-advanced">
                <summary>More filters</summary>
                <div className="bm-advanced-body">
                  <Field label="Component" htmlFor="stock-filter-component">
                    <Select
                      id="stock-filter-component"
                      value={filters.component}
                      onValue={(v) => changeFilters({ component: v as Filters['component'] })}
                      options={[{ value: '', label: 'All components' }, ...COMPONENT_OPTIONS]}
                    />
                  </Field>
                  <Field label="Release status" htmlFor="stock-filter-status">
                    <Select
                      id="stock-filter-status"
                      value={filters.status}
                      onValue={(v) => changeFilters({ status: v as Filters['status'] })}
                      options={[{ value: '', label: 'All release statuses' }, ...SCREENING_OPTIONS]}
                    />
                  </Field>
                </div>
              </details>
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
                  Clear the filters to see all {batches.length.toLocaleString()} batches.
                </EmptyState>
              </div>
            ) : (
              <>
                <TableWrap label="Stock batches" className="border-t border-rule">
                  <table className="bm-table bm-table-stack">
                    <thead>
                      <tr>
                        <th>Blood</th>
                        {isAdmin && <th>Facility</th>}
                        <th className="is-num">Units</th>
                        <th>Expires</th>
                        <th>Release status</th>
                        {canEdit && <th><span className="sr-only">Change</span></th>}
                      </tr>
                    </thead>
                    <tbody>
                      {shown.map((b) => (
                        <Fragment key={b.id}>
                          <tr>
                            <td data-label="Blood">
                              <div>
                                <BloodUnits group={b.blood_group} component={b.component} />
                                <span className="bm-num block text-[13px] text-ink-2">
                                  #{b.id}
                                  {b.external_ref && `, ${b.external_ref}`}
                                </span>
                              </div>
                            </td>
                            {isAdmin && <td data-label="Facility">{instName(b.institution_id)}</td>}
                            <td data-label="Units" className="is-num">
                              <div>
                                <span className="font-semibold">{b.quantity_available}</span>
                                {b.quantity_reserved > 0 && (
                                  <span className="block text-[13px] text-ink-2">{b.quantity_reserved} reserved</span>
                                )}
                              </div>
                            </td>
                            <td data-label="Expires"><Expiry hours={b.hours_to_expiry} /></td>
                            <td data-label="Release status">
                              <Badge tone={SCREENING_TONE[b.screening_status]}>{statusText(b.screening_status)}</Badge>
                            </td>
                            {canEdit && (
                              <td data-label="" className="text-right">
                                <Button
                                  aria-label={`Edit batch ${b.id}`}
                                  aria-expanded={editing === b.id}
                                  data-edit={b.id}
                                  onClick={() => setEditing(editing === b.id ? null : b.id)}
                                >
                                  Edit
                                </Button>
                              </td>
                            )}
                          </tr>
                          {editing === b.id && (
                            <tr className="bm-edit-row">
                              <td colSpan={showEditColumns}>
                                <EditBatch
                                  batch={b}
                                  transfers={transfers.filter((t) => t.batch_ids.includes(b.id))}
                                  instName={instName}
                                  onSave={(change) => onPatchBatch(b.id, change)}
                                  onClose={() => {
                                    setEditing(null)
                                    restoreFocus(() => document.querySelector(`[data-edit="${b.id}"]`), () => addRef.current)
                                  }}
                                />
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      ))}
                    </tbody>
                  </table>
                </TableWrap>
                <div className="bm-table-foot">
                  <span>
                    Showing {shown.length.toLocaleString()} of {plural(matches.length, 'batch', 'batches')}, soonest expiry first
                  </span>
                  {hidden > 0 && <Button onClick={() => setLimit(limit + MORE_ROWS)}>Show {Math.min(MORE_ROWS, hidden)} more</Button>}
                </div>
              </>
            )}
          </>
        )}
      </Panel>

      {batches.length > 0 && (
        <section aria-label="Units by blood group" className="bm-stock-board">
          <StockBoard data={unitsByGroup(batches)} />
          <p className="mt-2 text-[13px] text-ink-2">Units not yet expired or reserved, cleared for use or not.</p>
        </section>
      )}
    </div>
  )
}

function Expiry({ hours }: { hours: number }) {
  if (hours <= 0) return <Badge tone="critical">Expired</Badge>
  if (hours < 24) return <Badge tone="critical">{hours < 1 ? 'Under 1 h' : `${Math.floor(hours)} h`} left</Badge>
  if (hours <= 72) return <Badge tone="warn">{Math.floor(hours)} h left</Badge>
  return <span className="bm-num">{plural(Math.floor(hours / 24), 'day')} left</span>
}

function AddBatch({
  role,
  actorInstitutionId,
  institutions,
  onSave,
  onClose,
  onUseFile,
}: {
  role: Role
  actorInstitutionId: number
  institutions: InstitutionSummary[]
  onSave: (payload: NewBatch) => Promise<void>
  onClose: () => void
  onUseFile: () => void
}) {
  const isAdmin = role === 'NETWORK_ADMIN'
  // Nothing is chosen in advance, so nobody can save blood as cleared without saying so.
  const [facility, setFacility] = useState(isAdmin ? '' : String(actorInstitutionId))
  const [component, setComponent] = useState<ComponentType | ''>('')
  const [group, setGroup] = useState<BloodGroup | ''>('')
  const [units, setUnits] = useState('')
  const [status, setStatus] = useState<ScreeningStatus | ''>('')
  const [saving, setSaving] = useState(false)

  const save = async (e: FormEvent) => {
    e.preventDefault()
    if (!component || !group || !status) return
    setSaving(true)
    try {
      await onSave({ institution_id: Number(facility), component, blood_group: group, quantity: Number(units), screening_status: status })
      onClose()
    } catch {
      // The error is on screen already. Keep the form open so the batch can be saved again.
    } finally {
      setSaving(false)
    }
  }

  return (
    <form aria-label="Add stock" onSubmit={save} className="grid gap-4">
      <div className="bm-form-row">
        {isAdmin && (
          <Field label="Facility" htmlFor="stock-facility">
            <Select
              id="stock-facility"
              required
              value={facility}
              onValue={setFacility}
              options={[CHOOSE, ...institutions.map((i) => ({ value: i.id, label: `${i.name} (${facilityType(i.type).toLowerCase()})` }))]}
            />
          </Field>
        )}
        <Field label="Component" htmlFor="stock-component">
          <Select id="stock-component" required value={component} onValue={(v) => setComponent(v as ComponentType)} options={[CHOOSE, ...COMPONENT_OPTIONS]} />
        </Field>
        <Field label="Blood group" htmlFor="stock-blood-group">
          <Select id="stock-blood-group" required value={group} onValue={(v) => setGroup(v as BloodGroup)} options={[CHOOSE, ...GROUP_OPTIONS]} />
        </Field>
        <Field label="Units" htmlFor="stock-units">
          <input
            id="stock-units"
            type="number"
            inputMode="numeric"
            required
            min={1}
            max={100}
            value={units}
            onChange={(e) => setUnits(e.target.value)}
            className="bm-input bm-num"
          />
        </Field>
        <Field label="Release status" htmlFor="stock-release-status">
          <Select id="stock-release-status" required value={status} onValue={(v) => setStatus(v as ScreeningStatus)} options={[CHOOSE, ...SCREENING_OPTIONS]} />
        </Field>
      </div>
      <p className="max-w-[78ch] text-[13px] text-ink-2">
        Collection time is set to now, and expiry follows from the component’s shelf life. Only stock cleared for use can go
        into a plan.
      </p>
      <div className="bm-actions">
        <Button type="submit" variant="primary" disabled={saving}>{saving ? 'Saving…' : 'Save batch'}</Button>
        <Button variant="quiet" onClick={onClose}>Cancel</Button>
        <button type="button" className="bm-link min-h-6 pointer-coarse:min-h-11 sm:ml-auto" onClick={onUseFile}>Add from a file instead</button>
      </div>
    </form>
  )
}

/** What a changed batch means for each place that its units were meant for or went to. */
const WHERE: Partial<Record<TransferItem['status'], (to: string) => string>> = {
  RECOMMENDED: (to) => `Proposed for ${to}. It cannot be approved while this batch is not cleared for use.`,
  APPROVED: (to) => `Approved for ${to}. If this batch must not leave, cancel that transfer on the home page.`,
  DISPATCHED: (to) => `On the way to ${to}. If you recall this batch, tell them now.`,
  RECEIVED: (to) => `Received by ${to}. If you recall this batch, tell them now. Their stock does not change by itself.`,
}

function EditBatch({
  batch: b,
  transfers,
  instName,
  onSave,
  onClose,
}: {
  batch: InventoryBatch
  transfers: TransferItem[]
  instName: (id: number) => string
  onSave: (change: BatchChange) => Promise<void>
  onClose: () => void
}) {
  const [status, setStatus] = useState(b.screening_status)
  const [units, setUnits] = useState(String(b.quantity_available))
  const [saving, setSaving] = useState(false)
  const used = transfers.filter((t) => WHERE[t.status])

  const save = async (e: FormEvent) => {
    e.preventDefault()
    // Only what changed, so that an edit of the status cannot undo a count that someone else has just changed.
    const change: BatchChange = {}
    if (status !== b.screening_status) change.screening_status = status
    if (units !== '' && Number(units) !== b.quantity_available) change.quantity_available = Number(units)
    if (Object.keys(change).length === 0) return onClose()
    setSaving(true)
    try {
      await onSave(change)
      onClose()
    } catch {
      // The error is on screen already. Keep what was entered.
    } finally {
      setSaving(false)
    }
  }

  return (
    <form aria-label={`Edit batch ${b.id}`} onSubmit={save} className="grid gap-4">
      <div className="bm-form-row">
        <Field label="Release status" htmlFor={`edit-status-${b.id}`} hint="To recall a batch, choose Quarantined.">
          <Select
            id={`edit-status-${b.id}`}
            autoFocus
            aria-describedby={`edit-status-${b.id}-hint`}
            value={status}
            onValue={(v) => setStatus(v as ScreeningStatus)}
            options={SCREENING_OPTIONS}
          />
        </Field>
        <Field
          label="Units available"
          htmlFor={`edit-units-${b.id}`}
          hint={b.quantity_reserved > 0 && `${b.quantity_reserved} more ${b.quantity_reserved === 1 ? 'is' : 'are'} reserved for approved transfers.`}
        >
          <input
            id={`edit-units-${b.id}`}
            type="number"
            inputMode="numeric"
            required
            min={0}
            value={units}
            onChange={(e) => setUnits(e.target.value)}
            className="bm-input bm-num"
          />
        </Field>
      </div>
      {used.length > 0 && (
        <div>
          <h3>Where units of this batch are</h3>
          <ul className="mt-1 grid gap-1">
            {used.map((t) => <li key={t.id}>{WHERE[t.status]?.(instName(t.destination_id))}</li>)}
          </ul>
        </div>
      )}
      <div className="bm-actions">
        <Button type="submit" variant="primary" disabled={saving}>{saving ? 'Saving…' : 'Save'}</Button>
        <Button variant="quiet" onClick={onClose}>Cancel</Button>
      </div>
    </form>
  )
}
