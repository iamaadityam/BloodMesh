import { useId, useRef, useState, type ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import { restoreFocus } from '../lib/dom'
import { URGENCY_LABEL, URGENCY_TONE, TRANSFER_LABEL, TRANSFER_TONE } from '../lib/labels'
import { coSuppliersOf, deadlineOf, isTooLate, urgencyOf } from '../lib/tasks'
import type { BloodRequest, InstitutionSummary, Role, Settlement, TransferItem, Urgency } from '../types/api'
import { TransferDecision, TransferDetails, TransferFacts } from './TransferCheck'
import { Badge, Count } from './ui/Badge'
import { BloodUnits } from './ui/BloodGroupTag'
import { Button } from './ui/Button'
import { ConfirmButton } from './ui/Confirm'
import { Panel } from './ui/Panel'

export interface TransferActions {
  onApprove: (id: number, settlement: Settlement) => Promise<void>
  onReject: (id: number, reason?: string) => Promise<void>
  onCancel: (id: number, reason?: string) => Promise<void>
  onDispatch: (id: number) => Promise<void>
  onReceive: (id: number) => Promise<void>
}

export interface TransferContext extends TransferActions {
  role: Role
  institutions: InstitutionSummary[]
  /** Every transfer the viewer can see, to find the others that supply the same request. */
  transfers: TransferItem[]
  /** Requests the viewer can see. A blood bank does not get those its stock is for. */
  requests: BloodRequest[]
  /** Shadow mode: plans are recorded but the API refuses approvals. */
  approvalsPaused?: boolean
  /** Plans made with simulated heavy traffic. */
  trafficRuns?: ReadonlySet<string>
}

const FIRST_CARDS = 4

/** Transfers that wait for the same step, one card each. One card is open at a time. */
export function TransferPanel({
  title,
  note,
  tasks,
  openFirst = false,
  showStatus = false,
  first = FIRST_CARDS,
  ...context
}: TransferContext & {
  title: string
  note?: string
  /** In the order in which they are shown. */
  tasks: TransferItem[]
  openFirst?: boolean
  showStatus?: boolean
  /** How many to show before the rest is asked for. */
  first?: number
}) {
  /** Undefined until the user opens, closes or decides something. */
  const [picked, setPicked] = useState<number | null>()
  const [limit, setLimit] = useState(first)
  const listRef = useRef<HTMLUListElement>(null)
  const openId = picked === undefined && openFirst ? tasks[0]?.id : picked

  if (tasks.length === 0) return null

  /** After a decision nothing opens by itself, so that a second click cannot decide on the next transfer. */
  const act = async (id: number, action: () => Promise<void>) => {
    const place = tasks.findIndex((t) => t.id === id)
    // From here on the list does not open its first card on its own.
    setPicked((now) => (now === undefined ? id : now))
    try {
      await action()
    } finally {
      restoreFocus(() => (listRef.current?.children[place] ?? listRef.current?.lastElementChild)?.querySelector('button'))
    }
  }

  const showMore = () => {
    setLimit(first > FIRST_CARDS ? limit + 25 : tasks.length)
    restoreFocus(() => listRef.current?.children[limit]?.querySelector('button'))
  }

  return (
    <Panel title={title} label={title} tags={<Count>{tasks.length}</Count>} note={note} ruled flush>
      <ul ref={listRef}>
        {tasks.slice(0, limit).map((t) => (
          <TransferCard
            key={t.id}
            transfer={t}
            open={t.id === openId}
            onToggle={() => setPicked(t.id === openId ? null : t.id)}
            onAct={(action) => act(t.id, action)}
            showStatus={showStatus}
            {...context}
          />
        ))}
      </ul>
      {tasks.length > limit && (
        <div className="bm-table-foot">
          <span>Showing {limit} of {tasks.length}</span>
          <Button onClick={showMore}>
            {first > FIRST_CARDS ? 'Show more' : `Show all ${tasks.length}`}
          </Button>
        </div>
      )}
    </Panel>
  )
}

function TransferCard({
  open,
  onToggle,
  onAct,
  showStatus,
  ...body
}: TransferContext & {
  transfer: TransferItem
  open: boolean
  onToggle: () => void
  onAct: (action: () => Promise<void>) => Promise<void>
  showStatus: boolean
}) {
  const { transfer: t, role, institutions, requests } = body
  const bodyId = useId()
  const instName = (id: number) => institutions.find((i) => i.id === id)?.name ?? `Facility #${id}`

  return (
    <li>
      <article aria-label={`Transfer ${t.id}`} className={`bm-task ${open ? 'is-open' : ''}`}>
        <h3>
          <button type="button" className="bm-task-head" aria-expanded={open} aria-controls={bodyId} onClick={onToggle}>
            <span className="bm-task-title">
              <BloodUnits group={t.blood_group} component={t.component} units={t.quantity} />
              <span className="bm-task-route">
                {role !== 'BLOOD_BANK' && `from ${instName(t.source_id)} `}
                {role !== 'HOSPITAL' && `to ${instName(t.destination_id)}`}
              </span>
            </span>
            <span className="bm-task-tags">
              {showStatus ? <Badge tone={TRANSFER_TONE[t.status]}>{TRANSFER_LABEL[t.status]}</Badge> : <Exceptions transfer={t} urgency={urgencyOf(t, requests)} tooLate={isTooLate(t, requests)} />}
            </span>
            <span className="bm-task-open">
              {open ? 'Close' : t.status === 'RECOMMENDED' && role !== 'HOSPITAL' ? 'Review' : 'Open'}
              <ChevronDown size={15} aria-hidden="true" />
            </span>
          </button>
        </h3>
        <div id={bodyId} className="bm-task-body" hidden={!open}>
          {open && <TransferBody onAct={onAct} {...body} />}
        </div>
      </article>
    </li>
  )
}

/** Only what is out of the ordinary. The usual case needs no badge. */
function Exceptions({ transfer: t, urgency, tooLate }: { transfer: TransferItem; urgency?: Urgency; tooLate: boolean }) {
  return (
    <>
      {urgency === 'CRITICAL' && <Badge tone={URGENCY_TONE.CRITICAL}>{URGENCY_LABEL.CRITICAL}</Badge>}
      {tooLate && <Badge tone="critical">Too late</Badge>}
      {t.checks.some((c) => !c.passed) && <Badge tone="critical">Safety check failed</Badge>}
      {t.substitution && <Badge tone="warn">Not an exact match</Badge>}
      {t.expiry_margin_hours < 24 && <Badge tone="warn">Under 24 h</Badge>}
    </>
  )
}

/** One transfer in full: the safety facts, the step that is waiting, and the details. */
export function TransferBody({
  transfer: t,
  role,
  institutions,
  transfers,
  requests,
  approvalsPaused = false,
  trafficRuns,
  withMap,
  onAct,
  onApprove,
  onReject,
  onCancel,
  onDispatch,
  onReceive,
}: TransferContext & { transfer: TransferItem; withMap?: boolean; onAct: (action: () => Promise<void>) => Promise<void> }) {
  const [busy, setBusy] = useState(false)
  const run = async (action: () => Promise<void>) => {
    setBusy(true)
    try {
      await onAct(action)
    } finally {
      setBusy(false)
    }
  }
  const facility = (id: number) => institutions.find((i) => i.id === id)
  const receiver = facility(t.destination_id)?.name ?? `Facility #${t.destination_id}`
  const canSend = role !== 'HOSPITAL'
  const canReceive = role !== 'BLOOD_BANK'
  const tooLate = isTooLate(t, requests)
  const waiting = t.status === 'RECOMMENDED' || t.status === 'APPROVED'

  return (
    <>
      <div className="bm-task-facts">
        <TransferFacts transfer={t} role={role} deadline={waiting ? deadlineOf(t, requests) : null} tooLate={tooLate} trafficRuns={trafficRuns} />
      </div>
      {/* Keyed by status, so a new status gets new buttons. Reusing them would leave focus on the next action. */}
      <div key={t.status} role="group" aria-label={`Actions for transfer ${t.id}`} className="bm-task-step">
        {t.status === 'RECOMMENDED' && canSend && (
          <TransferDecision
            transfer={t}
            role={role}
            sender={facility(t.source_id)}
            receiver={receiver}
            busy={busy}
            paused={approvalsPaused}
            tooLate={tooLate}
            onApprove={(settlement) => run(() => onApprove(t.id, settlement))}
            onReject={() => run(() => onReject(t.id, 'Declined by reviewer'))}
          />
        )}
        {t.status === 'APPROVED' && canSend && (
          <Step>
            <p>
              Take the units from batch {t.batch_ids.map((id) => `#${id}`).join(', ')}. Mark them as sent only when the cold
              chain, the packaging and the documents are in order.
            </p>
            <div className="bm-actions">
              <Button variant="primary" disabled={busy || tooLate} onClick={() => void run(() => onDispatch(t.id))}>Mark as sent</Button>
              <ConfirmButton
                variant="quiet"
                disabled={busy}
                question="Cancel this transfer? The units go back to free stock, the fee or credit is removed, and the request needs another source."
                confirm="Yes, cancel it"
                keep="Keep it"
                onConfirm={() => run(() => onCancel(t.id, 'Cancelled'))}
              >
                Cancel transfer
              </ConfirmButton>
            </div>
          </Step>
        )}
        {t.status === 'DISPATCHED' && canReceive && (
          <Step>
            {role === 'NETWORK_ADMIN' && <p>You are confirming for {receiver}.</p>}
            <p>
              Confirm only when the units are here and you have checked the bags, their temperature and the documents. If
              something is wrong, do not confirm. Contact the sender.
            </p>
            <div className="bm-actions">
              <Button variant="primary" disabled={busy} onClick={() => void run(() => onReceive(t.id))}>Confirm receipt</Button>
            </div>
          </Step>
        )}
      </div>
      <details className="bm-disclosure">
        <summary>Details</summary>
        <TransferDetails transfer={t} role={role} institutions={institutions} coSuppliers={coSuppliersOf(t, transfers)} withMap={withMap} />
      </details>
    </>
  )
}

const Step = ({ children }: { children: ReactNode }) => <div className="bm-decision">{children}</div>
