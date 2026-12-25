import { Suspense, lazy, useId, useRef, useState, type ReactNode } from 'react'
import { AlertTriangle, Check, X } from 'lucide-react'
import { restoreFocus } from '../lib/dom'
import { byWhen, inr, plural, remaining } from '../lib/format'
import { checkLabel, rejectionLabel } from '../lib/labels'
import { travelText } from '../lib/tasks'
import type { InstitutionSummary, Role, Settlement, TransferItem } from '../types/api'
import { Button } from './ui/Button'
import { ConfirmButton } from './ui/Confirm'

// Leaflet is large, and it cannot measure a hidden box. Load and mount it only when someone opens a map.
const NetworkMap = lazy(() => import('./NetworkMap').then((m) => ({ default: m.NetworkMap })))

/** What staff must know before they decide. It is never behind a click. */
export function TransferFacts({
  transfer: t,
  role,
  deadline,
  tooLate,
  trafficRuns,
}: {
  transfer: TransferItem
  role: Role
  /** When the units have to be there, while that still matters. */
  deadline: Date | null
  tooLate: boolean
  trafficRuns?: ReadonlySet<string>
}) {
  const short = t.expiry_margin_hours < 24
  const failed = t.checks.filter((c) => !c.passed)
  return (
    <>
      {tooLate && (
        <p className="bm-callout bm-callout-critical">
          <AlertTriangle size={16} aria-hidden="true" />
          <span>
            This can no longer arrive before the deadline.{' '}
            {t.status === 'APPROVED' ? 'Do not send it. Cancel the transfer instead.' : role === 'NETWORK_ADMIN' ? 'Reject it, or find a new plan.' : 'Reject it.'}
          </span>
        </p>
      )}
      {t.substitution && (
        <p className="bm-callout bm-callout-critical">
          <AlertTriangle size={16} aria-hidden="true" />
          <span>Not an exact blood group match. A clinician must review it before use.</span>
        </p>
      )}
      {failed.length > 0 && (
        <div className="bm-callout bm-callout-critical">
          <AlertTriangle size={16} aria-hidden="true" />
          <div>
            <strong>
              {failed.length} of {plural(t.checks.length, 'safety check')} failed
            </strong>
            <ul>
              {failed.map((c) => <li key={c.name}>{checkLabel(c.name, false)}</li>)}
            </ul>
          </div>
        </div>
      )}
      <ul className="bm-task-checks">
        {!t.substitution && <Fact ok>Exact blood group match</Fact>}
        <Fact ok={!short}>
          {remaining(t.expiry_margin_hours)} left before expiry on arrival{short && ' (under 24 h)'}
        </Fact>
        <Fact ok={!tooLate}>{travelText(t, trafficRuns)}</Fact>
        {deadline && <Fact ok={!tooLate}>Needed by {byWhen(deadline)}</Fact>}
        {t.checks.length > 0 && failed.length === 0 && (
          <Fact ok>{t.checks.length === 1 ? 'The safety check' : `All ${t.checks.length} safety checks`} passed</Fact>
        )}
      </ul>
    </>
  )
}

function Fact({ ok, children }: { ok: boolean; children: ReactNode }) {
  return (
    <li className={ok ? '' : 'font-semibold text-critical'}>
      {ok ? <Check size={16} aria-hidden="true" className="text-ok" /> : <AlertTriangle size={16} aria-hidden="true" />}
      <span>{children}</span>
    </li>
  )
}

/** Approve or reject, with the payment chosen first. Charging the fee is the usual case. */
export function TransferDecision({
  transfer: t,
  role,
  sender,
  receiver,
  busy,
  paused,
  tooLate,
  onApprove,
  onReject,
}: {
  transfer: TransferItem
  role: Role
  sender?: InstitutionSummary
  /** Name of the facility that gets the units. */
  receiver: string
  busy: boolean
  /** Shadow mode: the API refuses approvals. */
  paused: boolean
  /** It would miss the deadline, so the API refuses it. */
  tooLate: boolean
  onApprove: (settlement: Settlement) => Promise<void>
  onReject: () => Promise<void>
}) {
  const [settlement, setSettlement] = useState<Settlement>('FEE')
  const name = useId()
  const choices: Array<{ value: Settlement; label: string }> = [
    { value: 'FEE', label: `Charge the handling fee, ${inr(t.processing_fee_inr)}` },
    {
      value: 'CREDIT',
      label: `No fee, ${receiver} owes ${role === 'BLOOD_BANK' ? 'you' : (sender?.name ?? 'the sender')} ${plural(t.quantity, 'unit')} back`,
    },
  ]
  return (
    <div className="bm-decision">
      {role === 'NETWORK_ADMIN' && sender && (
        <p>
          {sender.type === 'HOSPITAL'
            ? `Only the network admin can approve this one, because the units leave a hospital, ${sender.name}.`
            : `You are deciding for ${sender.name}.`}
        </p>
      )}
      {paused ? (
        <p className="text-ink-2">Approvals are paused. You can still reject this transfer.</p>
      ) : !tooLate && (
        <fieldset disabled={busy} className="bm-choices">
          <legend>How should it be settled?</legend>
          {choices.map((c) => (
            <label key={c.value}>
              <input type="radio" name={name} checked={settlement === c.value} onChange={() => setSettlement(c.value)} />
              {c.label}
            </label>
          ))}
        </fieldset>
      )}
      <div className="bm-actions">
        {!paused && (
          <Button variant="primary" disabled={busy || tooLate} onClick={() => void onApprove(settlement)}>
            Approve transfer
          </Button>
        )}
        <ConfirmButton
          variant="danger"
          disabled={busy}
          question="Reject this transfer? This cannot be undone. The request stays open and needs another source."
          confirm="Reject transfer"
          keep="Keep it"
          onConfirm={onReject}
        >
          Reject
        </ConfirmButton>
      </div>
      <p className="text-[13px] text-ink-2">Nothing leaves until it is marked as sent.</p>
    </div>
  )
}

const settlementText = (t: TransferItem) => {
  if (t.status === 'RECOMMENDED') return 'Chosen when approved'
  // Cancelling or rejecting an approved transfer removes its fee or credit entry.
  if (t.status === 'CANCELLED' || t.status === 'REJECTED' || !t.settlement) return 'None'
  return t.settlement === 'FEE' ? `Fee, ${inr(t.processing_fee_inr)}` : 'Units owed back, no fee'
}

/** The figures that few decisions need: each check by name, the journey, and for the admin the planner's reasons. */
export function TransferDetails({
  transfer: t,
  role,
  institutions,
  coSuppliers,
  withMap = true,
}: {
  transfer: TransferItem
  role: Role
  institutions: InstitutionSummary[]
  /** Facilities that this plan also uses for the same request. */
  coSuppliers: number[]
  withMap?: boolean
}) {
  const [map, setMap] = useState(false)
  const mapRef = useRef<HTMLDivElement>(null)
  const showMap = () => {
    setMap(true)
    restoreFocus(() => mapRef.current)
  }
  const instName = (id: number) => institutions.find((i) => i.id === id)?.name ?? `Facility #${id}`
  const isAdmin = role === 'NETWORK_ADMIN'
  const ruledOut = new Map<string, string[]>()
  // The API also lists the receiving facility, and gives a reason against sites that do supply this request.
  const others = t.alternatives_rejected.filter((a) => a.source_id !== t.destination_id)
  for (const alt of others) {
    const reason = coSuppliers.includes(alt.source_id) ? 'Also chosen by this plan for the same request' : rejectionLabel(alt.reason)
    ruledOut.set(reason, [...(ruledOut.get(reason) ?? []), instName(alt.source_id)])
  }
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 pb-3">
      <dl className="bm-facts">
        <div><dt>Transfer</dt><dd>#{t.id}</dd></div>
        <div><dt>For request</dt><dd>{t.request_ids.map((id) => `#${id}`).join(', ')}</dd></div>
        <div><dt>Distance</dt><dd>{t.distance_km.toFixed(1)} km</dd></div>
        <div><dt>Transport</dt><dd>{inr(t.transport_cost_inr)}</dd></div>
        <div><dt>Settlement</dt><dd>{settlementText(t)}</dd></div>
      </dl>
      {t.checks.length > 0 && (
        <div>
          <h4>Safety checks</h4>
          <ul className="bm-check-list">
            {[...t.checks].sort((a, b) => Number(a.passed) - Number(b.passed)).map((c) => (
              <li key={c.name} className={c.passed ? '' : 'text-critical'}>
                {c.passed ? <Check size={15} aria-label="Passed" className="text-ok" /> : <X size={15} aria-label="Failed" />}
                <span>{checkLabel(c.name, c.passed)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {isAdmin && (
        <div>
          <h4>Note from the planner</h4>
          <p className="max-w-[90ch] text-ink-2">{t.explanation}</p>
        </div>
      )}
      {isAdmin && ruledOut.size > 0 && (
        <div>
          <h4>{plural(others.length, 'other facility', 'other facilities')} considered</h4>
          <dl className="bm-others">
            {[...ruledOut].map(([reason, names]) => (
              <div key={reason}>
                <dt>{reason} ({names.length})</dt>
                <dd>{names.join(', ')}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}
      <p className="text-[13px] text-ink-2">Time before expiry is counted from the arrival time in the plan.</p>
      {withMap && !map && (
        <div>
          <Button onClick={showMap}>Show on map</Button>
        </div>
      )}
      {map && (
        <div ref={mapRef} tabIndex={-1} role="group" aria-label="Map of this transfer" className="bm-route-map">
          <Suspense fallback={<p role="status" className="p-4 text-ink-2">Loading the map…</p>}>
            <NetworkMap
              institutions={institutions.filter((i) => i.id === t.source_id || i.id === t.destination_id)}
              transfers={[t]}
              selectedTransferId={t.id}
              // Only the admin sees another site's stock.
              ownId={isAdmin ? undefined : role === 'HOSPITAL' ? t.destination_id : t.source_id}
            />
          </Suspense>
        </div>
      )}
    </div>
  )
}
