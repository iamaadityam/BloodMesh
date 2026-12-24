import { useEffect, useRef, useState, type ReactNode } from 'react'
import { AlertTriangle, Check, ClipboardList, Clock, Truck } from 'lucide-react'
import { restoreFocus } from '../lib/dom'
import { byWhen, dateTime, parseUtc, plural, remaining } from '../lib/format'
import { URGENCY_LABEL, URGENCY_TONE, phenotypes } from '../lib/labels'
import { closedReason, coSuppliersOf, coverOf, hoursLeft, isOverdue, isPast, isTooLate, lateUnits, liveFor, partsOf, travelText } from '../lib/tasks'
import type { BloodRequest, DonorAlert, InstitutionSummary, OptimizationRunPayload, Role, TransferItem } from '../types/api'
import { DonorCall, type UpdateAlert } from './DonorCall'
import { CoverBar } from './Overview'
import { TransferDetails } from './TransferCheck'
import { Badge, Count } from './ui/Badge'
import { BloodUnits } from './ui/BloodGroupTag'
import { Button } from './ui/Button'
import { EmptyState, Panel } from './ui/Panel'
import { TableWrap } from './ui/TableWrap'

const FIRST_CARDS = 10

export interface RequestListProps {
  role: Role
  requests: BloodRequest[]
  transfers: TransferItem[]
  alerts: DonorAlert[]
  institutions: InstitutionSummary[]
  /** The admin's newest plan, which says what it found no stock for. */
  latestRun?: OptimizationRunPayload | null
  /** Plans made with simulated heavy traffic. */
  trafficRuns?: ReadonlySet<string>
  /** The request that was just sent. */
  newId?: number | null
  onUpdateAlert?: UpdateAlert
  /** Opens the form with the same blood and this many units. */
  onAskAgain?: (request: BloodRequest, units: number) => void
}

/** Open requests, one card each: what was asked for, where it comes from and what is missing. */
export function RequestCards({
  title,
  requests,
  startMissing = false,
  empty,
  ...props
}: RequestListProps & {
  title: string
  /** Opens the list on the requests whose units have no source. */
  startMissing?: boolean
  /** What to do next when there is no open request. */
  empty: string
}) {
  const [limit, setLimit] = useState(FIRST_CARDS)
  const [onlyMissing, setOnlyMissing] = useState(startMissing)
  const listRef = useRef<HTMLUListElement>(null)
  const all = requests.filter((r) => !isPast(r, props.transfers))
  // Once the deadline has passed, a source would come too late.
  const missing = all.filter((r) => !isOverdue(r) && (coverOf(r, props.transfers, props.alerts.find((a) => a.request_id === r.id)).missing ?? 0) > 0)
  // Pointless when it would list everything, or nothing.
  const canFilter = missing.length > 0 && missing.length < all.length && props.role === 'NETWORK_ADMIN'
  const open = canFilter && onlyMissing ? missing : all
  // The request that was just sent is always among those shown.
  const count = Math.max(limit, open.findIndex((r) => r.id === props.newId) + 1)
  const showRest = () => {
    setLimit(open.length)
    restoreFocus(() => listRef.current?.children[count]?.querySelector('h3'))
  }
  if (all.length === 0) {
    return (
      <Panel title={title} flush>
        <EmptyState title="No open requests" icon={ClipboardList}>{empty}</EmptyState>
      </Panel>
    )
  }
  return (
    <Panel
      title={title}
      label={title}
      tags={<Count>{open.length}</Count>}
      actions={
        canFilter && (
          <label className="bm-check">
            <input type="checkbox" checked={onlyMissing} onChange={(e) => setOnlyMissing(e.target.checked)} />
            Only without a source ({missing.length})
          </label>
        )
      }
      ruled
      flush
    >
      <ul ref={listRef}>
        {open.slice(0, count).map((r) => (
          <li key={r.id}>
            <RequestCard request={r} requests={requests} {...props} />
          </li>
        ))}
      </ul>
      {open.length > count && (
        <div className="bm-table-foot">
          <span>Showing {count} of {open.length}, needed soonest first</span>
          <Button onClick={showRest}>Show {open.length - count} more</Button>
        </div>
      )}
    </Panel>
  )
}

function RequestCard({
  request: r,
  role,
  requests,
  transfers,
  alerts,
  institutions,
  latestRun,
  trafficRuns,
  newId,
  onUpdateAlert,
  onAskAgain,
}: RequestListProps & { request: BloodRequest }) {
  const headingRef = useRef<HTMLHeadingElement>(null)
  const isNew = r.id === newId
  useEffect(() => {
    // Not while the user is already typing or pressing something else.
    if (isNew && (document.activeElement === document.body || document.activeElement?.matches('h1'))) headingRef.current?.focus()
  }, [isNew])

  const name = (id: number) => institutions.find((i) => i.id === id)?.name ?? `Facility #${id}`
  const coming = liveFor(r, transfers)
  const lost = transfers.filter((t) => t.status === 'RECEIVED' && t.units_unusable > 0 && t.request_ids.includes(r.id))
  const alert = alerts.find((a) => a.request_id === r.id)
  const { missing } = coverOf(r, transfers, alert)
  const overdue = isOverdue(r)
  const late = lateUnits(r, transfers)
  const sourceless = overdue ? 0 : (missing ?? 0)
  // Whether stock was looked for is known to the hospital that asked, and to the admin once there is a shared plan.
  const searched = role === 'HOSPITAL' || (role === 'NETWORK_ADMIN' && latestRun !== null && latestRun?.strategy !== 'INDEPENDENT')
  const parts = partsOf(r, transfers, alert, searched)
  // A shared transfer keeps to the earliest deadline of its requests.
  const heldUp = coming.some((t) => isTooLate(t, requests) && !isTooLate(t, [r]))
  const closed = closedReason(institutions.find((i) => i.id === r.institution_id))
  const inLastPlan = latestRun?.unmet.find((u) => u.request_id === r.id)
  const notFound = inLastPlan && (inLastPlan.unmet_units ?? inLastPlan.quantity ?? missing ?? 0)
  const turnedDown = transfers.some((t) => (t.status === 'REJECTED' || t.status === 'CANCELLED') && t.request_ids.includes(r.id))
  const updateAlert: UpdateAlert | undefined =
    onUpdateAlert &&
    (async (id, status) => {
      await onUpdateAlert(id, status)
      // The pressed button goes with the call.
      restoreFocus(() => headingRef.current)
    })

  return (
    <article aria-label={`Request ${r.id}`} className={`bm-task bm-request ${isNew ? 'is-new' : ''}`}>
      <div className="bm-request-ask">
        <div className="bm-request-head">
          <h3 ref={headingRef} tabIndex={-1} className="bm-task-title">
            <BloodUnits group={r.blood_group} component={r.component} units={r.quantity_requested} />
            {role === 'NETWORK_ADMIN' && <span className="bm-task-route">for {name(r.institution_id)}</span>}
          </h3>
          <span className="bm-task-tags">
            <Badge tone={URGENCY_TONE[r.urgency]}>{URGENCY_LABEL[r.urgency]}</Badge>
            {r.is_sos && <Badge tone="ink">Emergency</Badge>}
          </span>
          <span className="bm-num text-ink-2">
            {overdue ? `Was needed by ${byWhen(parseUtc(r.required_by))}` : `Needed by ${byWhen(parseUtc(r.required_by))}, ${remaining(hoursLeft(r))} left`}
          </span>
        </div>
        {r.required_phenotype_tags.length > 0 && <p className="bm-must">Must be {phenotypes(r.required_phenotype_tags)}</p>}

        <div className="bm-request-progress">
          <CoverBar label={`Units received: ${r.quantity_fulfilled} of ${r.quantity_requested}`} parts={parts} />
          <span className="bm-num">{r.quantity_fulfilled} of {r.quantity_requested} units received</span>
          {parts.some((p) => p.label) && (
            <p className="bm-parts bm-num">
              {parts.map((p) => p.label && (
                <span key={p.kind}><span className={`bm-cover-dot is-${p.kind}`} aria-hidden="true" />{p.label}</span>
              ))}
            </p>
          )}
        </div>
      </div>

      <div className="bm-request-supply">
        {coming.length + lost.length > 0 && (
          <ul className="bm-task-checks">
            {coming.map((t) => (
              <ComingLine
                key={t.id}
                transfer={t}
                request={r}
                sender={institutions.find((i) => i.id === t.source_id)}
                tooLate={isTooLate(t, requests)}
                trafficRuns={trafficRuns}
              />
            ))}
            {lost.map((t) => (
              <li key={t.id}>
                <AlertTriangle size={16} aria-hidden="true" className="text-warn" />
                <span>{plural(t.units_unusable, 'unit')} from {name(t.source_id)} arrived but could not be used.</span>
              </li>
            ))}
          </ul>
        )}

        {late > 0 ? (
          <>
            <Missing>
              {overdue ? `The deadline has passed. ${plural(late, 'unit')} did not come.` : `${plural(late, 'unit')} can no longer arrive before the deadline.`}
            </Missing>
            {sourceless > 0 && <Missing>{noSource(sourceless)}</Missing>}
            {onAskAgain && (
              <div className="bm-actions">
                <Button onClick={() => onAskAgain(r, late + sourceless)}>Ask again</Button>
              </div>
            )}
          </>
        ) : closed && r.quantity_outstanding > 0 ? (
          <Missing>No plan can send blood to this facility, because it {closed}.</Missing>
        ) : alert && alert.units_needed > 0 ? (
          <Missing>{noSource(alert.units_needed)}</Missing>
        ) : notFound && missing !== null && missing > 0 ? (
          // One method covers requests from their own shelves without listing the units, and a blood bank does
          // not see what is coming to it, so for both the plan's own count is the right one. Otherwise more can
          // be missing than the plan said, because a transfer was turned down since.
          missing > notFound && latestRun?.strategy !== 'INDEPENDENT' && role !== 'BLOOD_BANK' ? (
            <Missing>{noSource(missing)} The last plan found no stock for {notFound} of them.</Missing>
          ) : (
            <Missing>The last plan found no stock for {plural(Math.min(missing, notFound), 'unit')}.</Missing>
          )
        ) : role === 'BLOOD_BANK' ? (
          // The API gives a blood bank only the transfers it sends, so what is coming to it is not known here.
          <p className="text-ink-2">The network admin finds stock for this request and follows its transfers.</p>
        ) : r.quantity_outstanding > 0 && coming.length === 0 ? (
          <p className="text-ink-2">
            {role !== 'NETWORK_ADMIN'
              ? 'No stock is matched yet. The network admin looks for it in the next plan.'
              : latestRun === null
                ? 'No plan has looked for these units yet.'
                : turnedDown
                  ? 'The transfer for these units was turned down, so they need another source.'
                  : latestRun?.strategy === 'INDEPENDENT'
                    ? 'The current plan keeps facilities separate, so nothing is sent for this request.'
                    : 'These units are not in the current plan.'}
          </p>
        ) : missing !== null && missing > 0 ? (
          <Missing>{noSource(missing)}</Missing>
        ) : (
          role === 'HOSPITAL' && !heldUp && coming.length > 0 && !coming.some((t) => t.status === 'DISPATCHED') && (
            <p className="text-ink-2">There is nothing for you to do until the units arrive.</p>
          )
        )}

        {heldUp && (
          <Missing>
            A transfer above is too late for another request, so it cannot go ahead.{' '}
            {role === 'NETWORK_ADMIN' ? 'Reject or cancel it, then find a new plan for these units.' : 'The network admin has to plan these units again.'}
          </Missing>
        )}

        {!overdue && alert && alert.units_needed + alert.units_awaiting_approval > 0 && (
          <details className="bm-disclosure">
            <summary>{alert.units_needed > 0 ? `Ask donors for ${plural(alert.units_needed, 'unit')}` : 'Open call for donors'}</summary>
            <div className="pb-3">
              {/* Transfers that are too late cover nothing any more. */}
              <DonorCall alert={late > 0 ? { ...alert, units_awaiting_approval: 0 } : alert} onUpdate={updateAlert} />
            </div>
          </details>
        )}
        {coming.length > 0 && role !== 'BLOOD_BANK' && (
          <details className="bm-disclosure">
            <summary>Details</summary>
            <div className="grid gap-5 pb-3">
              {coming.map((t) => (
                <section key={t.id} aria-label={`Transfer ${t.id} from ${name(t.source_id)}`}>
                  <h4 className="mb-2">{plural(t.quantity, 'unit')} from {name(t.source_id)}</h4>
                  <TransferDetails transfer={t} role={role} institutions={institutions} coSuppliers={coSuppliersOf(t, transfers)} />
                </section>
              ))}
            </div>
          </details>
        )}
      </div>
    </article>
  )
}

const noSource = (units: number) => `${plural(units, 'unit')} ${units === 1 ? 'has' : 'have'} no source yet.`

function Missing({ children }: { children: ReactNode }) {
  return (
    <p className="flex items-start gap-2 font-semibold text-critical">
      <AlertTriangle size={16} aria-hidden="true" className="mt-[3px] flex-none" />
      <span>{children}</span>
    </p>
  )
}

/** One transfer that serves the request: who sends it, who has to act next, and whether it is the same group. */
function ComingLine({
  transfer: t,
  request: r,
  sender,
  tooLate,
  trafficRuns,
}: {
  transfer: TransferItem
  request: BloodRequest
  sender?: InstitutionSummary
  tooLate: boolean
  trafficRuns?: ReadonlySet<string>
}) {
  const from = sender?.name ?? `Facility #${t.source_id}`
  // A shared transfer can be a substitution for the other request only.
  const exact = t.blood_group === r.blood_group
  const Icon = tooLate ? AlertTriangle : t.status === 'RECOMMENDED' ? Clock : t.status === 'APPROVED' ? Check : Truck
  // Blood banks approve what leaves their site. For a hospital that supplies units, the network admin does.
  const step = tooLate
    ? `too late to ${t.status === 'APPROVED' ? 'send' : 'approve'}`
    : t.status === 'APPROVED'
      ? 'approved, they are preparing it'
      : t.status === 'DISPATCHED'
        ? 'on the way'
        : !sender
          ? 'waiting for approval'
          : sender.type === 'HOSPITAL'
            ? 'waiting for the network admin to approve'
            : 'waiting for them to approve'
  const shared = t.request_ids.filter((id) => id !== r.id)
  return (
    <li>
      <Icon size={16} aria-hidden="true" className={tooLate ? 'text-critical' : t.status === 'RECOMMENDED' ? 'text-warn' : 'text-ok'} />
      <div>
        <strong>{plural(t.quantity, 'unit')}</strong> from {from}: {step}
        {shared.length > 0 && ` (also covers ${shared.map((id) => `request #${id}`).join(', ')})`}
        <span className={`block text-[13px] ${exact ? 'text-ink-2' : 'text-critical'}`}>
          {!exact
            ? `Not an exact match: ${r.blood_group.replace('-', '−')} was requested, ${t.blood_group.replace('-', '−')} is sent. A clinician must review it before use.`
            : 'Exact blood group match.'}{' '}
          {remaining(t.expiry_margin_hours)} left before expiry on arrival. {travelText(t, trafficRuns)}.
        </span>
      </div>
    </li>
  )
}

/** Filled requests, and those whose deadline passed more than a day ago. Closed until someone looks for one. */
export function PastRequests({ role, requests, transfers, institutions }: Pick<RequestListProps, 'role' | 'requests' | 'transfers' | 'institutions'>) {
  const past = requests.filter((r) => isPast(r, transfers)).sort((a, b) => b.id - a.id)
  if (past.length === 0) return null
  return (
    <details className="bm-disclosure bm-section">
      <summary>Past requests ({past.length})</summary>
      <TableWrap label="Past requests">
        <table className="bm-table bm-table-stack">
          <thead>
            <tr>
              <th>Request</th>
              {role === 'NETWORK_ADMIN' && <th>Facility</th>}
              <th>Blood</th>
              <th>Needed by</th>
              <th>Received</th>
            </tr>
          </thead>
          <tbody>
            {past.map((r) => (
              <tr key={r.id}>
                <td data-label="Request" className="bm-num text-ink-2">#{r.id}</td>
                {role === 'NETWORK_ADMIN' && (
                  <td data-label="Facility">{institutions.find((i) => i.id === r.institution_id)?.name ?? `Facility #${r.institution_id}`}</td>
                )}
                <td data-label="Blood"><BloodUnits group={r.blood_group} component={r.component} units={r.quantity_requested} /></td>
                <td data-label="Needed by" className="bm-num">{dateTime(r.required_by)}</td>
                <td data-label="Received" className="bm-num">{r.quantity_fulfilled} of {r.quantity_requested}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableWrap>
    </details>
  )
}
