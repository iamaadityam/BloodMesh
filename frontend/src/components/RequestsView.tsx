import { useState } from 'react'
import { Plus } from 'lucide-react'
import {
  BLOOD_GROUPS,
  COMPONENTS,
  COMPONENT_LABEL,
  URGENCIES,
  URGENCY_LABEL,
  URGENCY_TONE,
  codeLabel,
  facilityType,
  type Tone,
  phenotypes,
} from '../lib/labels'
import { dateTime, parseUtc, remaining } from '../lib/format'
import type {
  BloodGroup,
  BloodRequest,
  ComponentType,
  InstitutionSummary,
  Role,
  Urgency,
} from '../types/api'
import { Badge, DemoBadge } from './ui/Badge'
import { BloodUnits } from './ui/BloodGroupTag'
import { Button } from './ui/Button'
import { Field, Segments, Select } from './ui/Field'
import { Meter } from './ui/Meter'
import { EmptyState, Panel } from './ui/Panel'
import { TableWrap } from './ui/TableWrap'

/**
 * `quantity_outstanding` already leaves out units on approved and dispatched transfers, so a
 * request can have nothing outstanding before a single unit has been received.
 */
type Stage = 'OPEN' | 'AWAITING' | 'FILLED'
type Filter = 'ALL' | Stage

const stageOf = (r: BloodRequest): Stage => {
  if (r.quantity_outstanding > 0) return 'OPEN'
  return r.quantity_fulfilled < r.quantity_requested ? 'AWAITING' : 'FILLED'
}

const STAGE_LABEL: Record<Stage, string> = { OPEN: 'Open', AWAITING: 'Awaiting delivery', FILLED: 'Filled' }

const EMPTY_FILTER: Record<Stage, { title: string; text: string }> = {
  OPEN: { title: 'No open requests', text: 'Every request is filled or covered by approved transfers.' },
  AWAITING: { title: 'No requests awaiting delivery', text: 'Requests appear here when approved transfers cover everything still needed.' },
  FILLED: { title: 'No filled requests yet', text: 'A request moves here once all its units have been received.' },
}

const STATUS: Record<string, { label: string; tone: Tone }> = {
  OPEN: { label: 'Open', tone: 'neutral' },
  PARTIAL: { label: 'Part filled', tone: 'neutral' },
  FULFILLED: { label: 'Filled', tone: 'ok' },
}

const statusOf = (r: BloodRequest) =>
  stageOf(r) === 'AWAITING'
    ? { label: STAGE_LABEL.AWAITING, tone: 'info' as const }
    : (STATUS[r.status] ?? { label: codeLabel(r.status), tone: 'neutral' as const })

interface RequestsViewProps {
  role: Role
  actorInstitutionId: number
  institutions: InstitutionSummary[]
  requests: BloodRequest[]
  onCreateRequest: (payload: {
    institution_id: number
    component: ComponentType
    blood_group: BloodGroup
    quantity: number
    urgency: Urgency
    required_by: string
    is_sos: boolean
  }) => Promise<void>
  /** Open the form at once, for example from “New request” on the overview. */
  startWithForm?: boolean
}

export function RequestsView({
  role,
  actorInstitutionId,
  institutions,
  requests,
  onCreateRequest,
  startWithForm = false,
}: RequestsViewProps) {
  const defaultHospitalId =
    role === 'HOSPITAL'
      ? actorInstitutionId
      : (institutions.find((i) => i.type === 'HOSPITAL')?.id ?? 2)

  const [instId, setInstId] = useState<number>(defaultHospitalId)
  const [component, setComponent] = useState<ComponentType>('RBC')
  const [bloodGroup, setBloodGroup] = useState<BloodGroup>('A+')
  const [quantity, setQuantity] = useState<number>(4)
  const [urgency, setUrgency] = useState<Urgency>('URGENT')
  const [hoursAhead, setHoursAhead] = useState<number>(6)
  const [isSos, setIsSos] = useState<boolean>(false)
  const [submitting, setSubmitting] = useState(false)
  const [formOpen, setFormOpen] = useState(startWithForm)
  const [filter, setFilter] = useState<Filter>('ALL')

  const canCreate = role === 'NETWORK_ADMIN' || role === 'HOSPITAL'
  const showForm = canCreate && formOpen
  const instName = (id: number) => institutions.find((i) => i.id === id)?.name ?? `Facility #${id}`

  // The API returns requests by deadline. Keep that order, with the open ones first.
  const inStage = (stage: Stage) => requests.filter((r) => stageOf(r) === stage)
  const open = inStage('OPEN')
  const ordered = [...open, ...requests.filter((r) => stageOf(r) !== 'OPEN')]
  const visible = filter === 'ALL' ? ordered : inStage(filter)
  const awaiting = inStage('AWAITING').length

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setSubmitting(true)
    try {
      const requiredBy = new Date(Date.now() + hoursAhead * 3600 * 1000).toISOString()
      await onCreateRequest({
        institution_id: role === 'HOSPITAL' ? actorInstitutionId : instId,
        component,
        blood_group: bloodGroup,
        quantity,
        urgency,
        required_by: requiredBy,
        is_sos: isSos,
      })
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Panel
      title="Requests by deadline"
      tags={<DemoBadge />}
      note={canCreate ? 'Open requests come first.' : 'Open requests come first. Hospitals and network admins can create requests.'}
      flush
      actions={
        <>
          {requests.length > 0 && (
            <Segments
              label="Show requests"
              value={filter}
              onValue={setFilter}
              options={[
                { value: 'ALL' as Filter, label: 'All', count: requests.length },
                { value: 'OPEN', label: STAGE_LABEL.OPEN, count: open.length },
                ...(awaiting > 0 || filter === 'AWAITING'
                  ? [{ value: 'AWAITING' as Filter, label: STAGE_LABEL.AWAITING, count: awaiting }]
                  : []),
                { value: 'FILLED', label: STAGE_LABEL.FILLED, count: inStage('FILLED').length },
              ]}
            />
          )}
          {canCreate && (
            <Button
              variant={formOpen ? 'secondary' : 'primary'}
              icon={formOpen ? undefined : <Plus size={16} aria-hidden="true" />}
              aria-expanded={formOpen}
              onClick={() => setFormOpen(!formOpen)}
            >
              {formOpen ? 'Close form' : 'New request'}
            </Button>
          )}
        </>
      }
    >
      {showForm && (
        <form
          onSubmit={handleSubmit}
          aria-labelledby="request-form-title"
          className="grid grid-cols-[minmax(0,1fr)] gap-4 border-y border-rule bg-canvas px-[18px] py-4 max-sm:px-4"
        >
          <h3 id="request-form-title">New request</h3>

          <div className="grid grid-cols-2 items-end gap-4 lg:grid-cols-5">
            {role === 'NETWORK_ADMIN' && (
              <Field label="Facility" htmlFor="request-hospital" className="col-span-2 lg:col-span-1">
                <Select
                  id="request-hospital"
                  value={instId}
                  onValue={(v) => setInstId(Number(v))}
                  options={institutions.map((i) => ({ value: i.id, label: `${i.name} (${facilityType(i.type).toLowerCase()})` }))}
                />
              </Field>
            )}
            <Field label="Component" htmlFor="request-component">
              <Select
                id="request-component"
                value={component}
                onValue={(v) => setComponent(v as ComponentType)}
                options={COMPONENTS.map((c) => ({ value: c, label: COMPONENT_LABEL[c] }))}
              />
            </Field>
            <Field label="Blood group" htmlFor="request-blood-group">
              <Select
                id="request-blood-group"
                value={bloodGroup}
                onValue={(v) => setBloodGroup(v as BloodGroup)}
                options={BLOOD_GROUPS.map((g) => ({ value: g, label: g }))}
              />
            </Field>
            <Field label="Units needed" htmlFor="request-quantity">
              <input
                id="request-quantity"
                type="number"
                min={1}
                max={50}
                value={quantity}
                onChange={(e) => setQuantity(Number(e.target.value))}
                className="bm-input"
              />
            </Field>
            <Field label="Needed within (hours)" htmlFor="request-deadline">
              <input
                id="request-deadline"
                type="number"
                min={1}
                max={168}
                value={hoursAhead}
                onChange={(e) => setHoursAhead(Number(e.target.value))}
                className="bm-input"
              />
            </Field>
          </div>

          <div className="flex flex-wrap items-start gap-x-10 gap-y-4">
            <div className="bm-field">
              <span>Urgency</span>
              <div id="request-urgency">
                <Segments
                  label="Urgency"
                  value={urgency}
                  onValue={setUrgency}
                  options={URGENCIES.map((u) => ({ value: u, label: URGENCY_LABEL[u] }))}
                />
              </div>
            </div>
            <div className="min-w-0">
              <label className="bm-check">
                <input
                  type="checkbox"
                  checked={isSos}
                  onChange={(e) => setIsSos(e.target.checked)}
                  aria-describedby="request-sos-hint"
                />
                <span>Mark as SOS and plan transfers now</span>
              </label>
              <p id="request-sos-hint" className="max-w-[60ch] text-[13px] text-ink-2">
                Runs a new transfer plan as soon as the request is saved, replacing any transfers still waiting for approval.
              </p>
            </div>
          </div>

          <div>
            <Button type="submit" variant="primary" disabled={submitting}>
              {submitting ? 'Creating request…' : 'Create request'}
            </Button>
          </div>
        </form>
      )}

      {requests.length === 0 ? (
        <EmptyState title="No requests yet">
          {canCreate
            ? 'Choose “New request” to tell the network what a facility needs.'
            : 'Nothing has been requested for this facility. To see hospital requests, change who you are viewing as.'}
        </EmptyState>
      ) : visible.length === 0 && filter !== 'ALL' ? (
        <EmptyState
          title={EMPTY_FILTER[filter].title}
          action={<Button onClick={() => setFilter('ALL')}>Show all requests</Button>}
        >
          {EMPTY_FILTER[filter].text}
        </EmptyState>
      ) : (
        <TableWrap label="Blood requests">
          <table className="bm-table bm-table-stack">
            <thead>
              <tr>
                <th>Request</th>
                <th>Facility</th>
                <th>Blood</th>
                <th>Urgency</th>
                <th>Needed by</th>
                <th>Progress</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((r) => (
                <RequestRow key={r.id} request={r} facility={instName(r.institution_id)} />
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}
    </Panel>
  )
}

function RequestRow({ request: r, facility }: { request: BloodRequest; facility: string }) {
  const stage = stageOf(r)
  const status = statusOf(r)
  const hoursLeft = (parseUtc(r.required_by).getTime() - Date.now()) / 3_600_000
  const onTransfers = r.quantity_requested - r.quantity_fulfilled - r.quantity_outstanding

  return (
    <tr>
      <td data-label="Request" className="bm-num text-ink-2">#{r.id}</td>
      <td data-label="Facility" className="font-semibold">{facility}</td>
      <td data-label="Blood">
        <div>
          <BloodUnits group={r.blood_group} component={r.component} units={r.quantity_requested} />
          {r.required_phenotype_tags.length > 0 && (
            <span className="block text-[13px] text-ink-2">Must be {phenotypes(r.required_phenotype_tags)}</span>
          )}
        </div>
      </td>
      <td data-label="Urgency">
        <span className="inline-flex items-center gap-1.5">
          <Badge tone={URGENCY_TONE[r.urgency]}>{URGENCY_LABEL[r.urgency]}</Badge>
          {r.is_sos && <Badge tone="ink">SOS</Badge>}
        </span>
      </td>
      <td data-label="Needed by">
        <div className="bm-num whitespace-nowrap">
          {dateTime(r.required_by)}
          {stage !== 'FILLED' && (
            <span className={`block text-[13px] ${hoursLeft > 0 ? 'text-ink-2' : 'font-semibold text-critical'}`}>
              {hoursLeft > 0 ? `${remaining(hoursLeft)} left` : 'Deadline passed'}
            </span>
          )}
        </div>
      </td>
      <td data-label="Progress">
        <div className="bm-num grid min-w-[150px] gap-1">
          <span>{r.quantity_fulfilled} of {r.quantity_requested} filled</span>
          <Meter
            value={r.quantity_fulfilled}
            max={r.quantity_requested}
            label={`Request ${r.id}, units filled`}
            tone={stage === 'FILLED' ? 'ok' : undefined}
          />
          {onTransfers > 0 && <span className="text-[13px] text-ink-2">{onTransfers} on approved transfers</span>}
        </div>
      </td>
      <td data-label="Status">
        <Badge tone={status.tone}>{status.label}</Badge>
      </td>
    </tr>
  )
}
