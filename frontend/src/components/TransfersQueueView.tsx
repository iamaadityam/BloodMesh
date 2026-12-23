import { useId, useRef, useState } from 'react'
import { ArrowRight } from 'lucide-react'
import { restoreFocus } from '../lib/dom'
import { COMPONENT_LABEL, TRANSFER_LABEL, TRANSFER_TONE, codeLabel } from '../lib/labels'
import { dateTime, inr, minutes, remaining } from '../lib/format'
import type {
  AuditLogEntry,
  InstitutionSummary,
  LedgerResponse,
  Role,
  Settlement,
  TransferItem,
  TransferStatus,
} from '../types/api'
import { Badge, DemoBadge } from './ui/Badge'
import { BloodUnits } from './ui/BloodGroupTag'
import { Button } from './ui/Button'
import { Segments } from './ui/Field'
import { EmptyState, Panel } from './ui/Panel'
import { TableWrap } from './ui/TableWrap'

interface TransferActions {
  onApprove: (id: number, settlement: Settlement) => Promise<void>
  onReject: (id: number, reason?: string) => Promise<void>
  onCancel: (id: number, reason?: string) => Promise<void>
  onDispatch: (id: number) => Promise<void>
  onReceive: (id: number) => Promise<void>
}

interface TransfersQueueViewProps extends TransferActions {
  role: Role
  tab: QueueTab
  onSelectTab: (tab: QueueTab) => void
  institutions: InstitutionSummary[]
  transfers: TransferItem[]
  ledger: LedgerResponse | null
  auditLogs: AuditLogEntry[]
  /** Shadow mode: plans are recorded but the API refuses approvals. */
  approvalsPaused?: boolean
}

type InstName = (id: number) => string
export type QueueTab = 'queue' | 'ledger' | 'audit'
type Filter = 'ALL' | TransferStatus

const VIEWS: Array<{ id: QueueTab; label: string }> = [
  { id: 'queue', label: 'Transfer queue' },
  { id: 'ledger', label: 'Fees & credits' },
  { id: 'audit', label: 'Activity log' },
]

const STATUSES = Object.keys(TRANSFER_LABEL) as TransferStatus[]

export function TransfersQueueView({ role, tab, onSelectTab, institutions, transfers, ledger, auditLogs, approvalsPaused = false, ...actions }: TransfersQueueViewProps) {
  // Null until the user filters or acts, so the queue can open on whatever needs approval.
  const [picked, setPicked] = useState<Filter | null>(null)
  const filter = picked ?? (transfers.some((t) => t.status === 'RECOMMENDED') ? 'RECOMMENDED' : 'ALL')

  const instName: InstName = (id) => institutions.find((i) => i.id === id)?.name ?? `Facility #${id}`

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
      <div className="bm-tabs" role="group" aria-label="Transfer views">
        {VIEWS.map((v) => (
          <button key={v.id} type="button" className="bm-tab" aria-pressed={tab === v.id} onClick={() => onSelectTab(v.id)}>
            {v.label}
          </button>
        ))}
      </div>

      {tab === 'queue' && (
        <QueuePanel role={role} transfers={transfers} instName={instName} filter={filter} onFilter={setPicked} approvalsPaused={approvalsPaused} {...actions} />
      )}
      {tab === 'ledger' && <LedgerPanel ledger={ledger} instName={instName} />}
      {tab === 'audit' && <ActivityPanel logs={auditLogs} instName={instName} ownOnly={role !== 'NETWORK_ADMIN'} />}
    </div>
  )
}

/* ---------- Transfer queue ---------- */

function QueuePanel({
  role,
  transfers,
  instName,
  filter,
  onFilter,
  approvalsPaused,
  ...actions
}: TransferActions & {
  role: Role
  transfers: TransferItem[]
  instName: InstName
  filter: Filter
  onFilter: (filter: Filter) => void
  approvalsPaused: boolean
}) {
  const count = (s: TransferStatus) => transfers.filter((t) => t.status === s).length
  const visible = filter === 'ALL' ? transfers : transfers.filter((t) => t.status === filter)

  return (
    <Panel
      title="Transfers between facilities"
      tags={<DemoBadge />}
      note={
        role === 'HOSPITAL'
          ? 'Transfers to your hospital. If a plan takes units from your hospital, the network admin handles that transfer and it is not listed here.'
          : 'Nothing moves until staff approve it.'
      }
      ruled
      flush
      actions={
        transfers.length > 0 && (
          <Segments
            label="Filter transfers by status"
            value={filter}
            onValue={onFilter}
            options={[
              { value: 'ALL' as Filter, label: 'All', count: transfers.length },
              ...STATUSES.filter((s) => s === 'RECOMMENDED' || s === filter || count(s) > 0).map((s) => ({
                value: s as Filter,
                label: TRANSFER_LABEL[s],
                count: count(s),
              })),
            ]}
          />
        )
      }
    >
      {transfers.length === 0 ? (
        <EmptyState title="No transfers yet">
          {role === 'NETWORK_ADMIN'
            ? 'Choose “Find transfer plan” on the Overview page. Proposed transfers then appear here for approval.'
            : `Transfers ${role === 'HOSPITAL' ? 'to' : 'from'} your facility appear here once a transfer plan includes them.`}
        </EmptyState>
      ) : visible.length === 0 && filter !== 'ALL' ? (
        <EmptyState
          title={filter === 'RECOMMENDED' ? 'Nothing is waiting for approval' : `No transfers marked “${TRANSFER_LABEL[filter]}”`}
          action={<Button onClick={() => onFilter('ALL')}>Show all transfers</Button>}
        >
          Choose another status, or show every transfer.
        </EmptyState>
      ) : (
        // One grid from xl up, so the columns line up from row to row. Below that each row stacks.
        <ul className="xl:grid xl:grid-cols-[auto_auto_minmax(0,1fr)_auto_auto_auto_auto] xl:gap-x-4">
          <li
            aria-hidden="true"
            className="hidden border-b border-rule-2 px-[18px] py-2 text-[13px] font-semibold text-ink-2 xl:col-span-full xl:grid xl:grid-cols-subgrid"
          >
            <span>No.</span>
            <span>Blood</span>
            <span>From and to</span>
            <span className="text-right">Travel time</span>
            <span className="text-right">Time before expiry</span>
            <span>Status</span>
          </li>
          {visible.map((t) => (
            <TransferRow
              key={t.id}
              transfer={t}
              role={role}
              instName={instName}
              approvalsPaused={approvalsPaused}
              // Acting on a row settles the filter, so the list does not switch once the last approval is done.
              onAct={() => onFilter(filter)}
              {...actions}
            />
          ))}
        </ul>
      )}
    </Panel>
  )
}

const settlementText = (t: TransferItem) => {
  if (t.status === 'RECOMMENDED') return 'Chosen when approved'
  // Cancelling or rejecting an approved transfer removes its fee or credit entry.
  if (t.status === 'CANCELLED' || t.status === 'REJECTED' || !t.settlement) return 'None'
  return t.settlement === 'FEE' ? 'Fee charged' : 'Units owed back, no fee'
}

function TransferRow({
  transfer: t,
  role,
  instName,
  approvalsPaused,
  onAct,
  onApprove,
  onReject,
  onCancel,
  onDispatch,
  onReceive,
}: TransferActions & { transfer: TransferItem; role: Role; instName: InstName; approvalsPaused: boolean; onAct: () => void }) {
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState(false)
  const detailId = useId()
  const rowRef = useRef<HTMLLIElement>(null)

  const run = async (action: () => Promise<void>) => {
    const list = rowRef.current?.parentElement
    const place = list ? [...list.children].indexOf(rowRef.current!) : -1
    onAct()
    setBusy(true)
    try {
      await action()
    } finally {
      setBusy(false)
      // The row often leaves the list. Go to the start of the row now in its place, not to its approve button.
      restoreFocus(() => (rowRef.current ?? list?.children[place] ?? list?.lastElementChild)?.querySelector('button'))
    }
  }

  const canSend = role === 'NETWORK_ADMIN' || role === 'BLOOD_BANK'
  const canReceive = role === 'NETWORK_ADMIN' || role === 'HOSPITAL'
  const shortMargin = t.expiry_margin_hours < 24

  const buttons =
    t.status === 'RECOMMENDED' && canSend ? (
      <>
        <Button variant="primary" disabled={busy || approvalsPaused} onClick={() => run(() => onApprove(t.id, 'FEE'))}>
          Approve with fee
        </Button>
        <Button disabled={busy || approvalsPaused} onClick={() => run(() => onApprove(t.id, 'CREDIT'))}>
          Approve as credit
        </Button>
        <Button variant="danger" disabled={busy} onClick={() => run(() => onReject(t.id, 'Declined by reviewer'))}>
          Reject
        </Button>
      </>
    ) : t.status === 'APPROVED' && canSend ? (
      <>
        <Button variant="primary" disabled={busy} onClick={() => run(() => onDispatch(t.id))}>
          Mark as dispatched
        </Button>
        <Button disabled={busy} onClick={() => run(() => onCancel(t.id, 'Cancelled'))}>
          Cancel transfer
        </Button>
      </>
    ) : t.status === 'DISPATCHED' && canReceive ? (
      <Button variant="primary" disabled={busy} onClick={() => run(() => onReceive(t.id))}>
        Confirm receipt
      </Button>
    ) : null

  return (
    <li ref={rowRef} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 border-b border-rule px-[18px] py-3 last:border-b-0 max-sm:px-4 xl:col-span-full xl:grid-cols-subgrid xl:py-2">
      <div className="flex flex-wrap items-start gap-x-3 gap-y-1 xl:contents">
        <span className="bm-num text-ink-2">#{t.id}</span>
        <div className="grid justify-items-start gap-0.5">
          <BloodUnits group={t.blood_group} component={t.component} units={t.quantity} />
          {t.substitution && <Badge tone="warn">Clinician review needed</Badge>}
          <button
            type="button"
            className="bm-link min-h-6 pointer-coarse:min-h-11"
            aria-expanded={open}
            aria-controls={open ? detailId : undefined}
            onClick={() => setOpen(!open)}
          >
            Why this transfer
          </button>
        </div>
      </div>

      <div className="col-span-full min-w-0 xl:col-span-1">
        <div className="font-semibold">{instName(t.source_id)}</div>
        <div className="flex items-start gap-1.5">
          <ArrowRight size={14} aria-label="to" className="mt-1 flex-none text-ink-3" />
          <span className="min-w-0">{instName(t.destination_id)}</span>
        </div>
      </div>

      <dl className="col-span-full flex flex-wrap gap-x-8 gap-y-1 md:col-span-1 xl:contents">
        <div className="xl:text-right">
          <dt className="text-[13px] text-ink-3 xl:sr-only">Travel time</dt>
          <dd className="bm-num whitespace-nowrap">{minutes(t.eta_minutes)}</dd>
        </div>
        <div className="xl:text-right">
          <dt className="text-[13px] text-ink-3 xl:sr-only">Time before expiry</dt>
          <dd className={`bm-num whitespace-nowrap ${shortMargin ? 'font-semibold text-critical' : ''}`}>
            {remaining(t.expiry_margin_hours)}
            {shortMargin && <span className="block text-[13px]">Under 24 h</span>}
          </dd>
        </div>
      </dl>

      <div className="col-start-2 row-start-1 self-start justify-self-end xl:col-start-auto xl:row-start-auto xl:self-center xl:justify-self-start">
        <Badge tone={TRANSFER_TONE[t.status]}>{TRANSFER_LABEL[t.status]}</Badge>
      </div>

      {buttons && (
        // Keyed by status, so a new status gets new buttons. Reusing them would leave focus on the next action,
        // and a second press of Enter would then dispatch or cancel the transfer.
        <div
          key={t.status}
          role="group"
          aria-label={`Actions for transfer ${t.id}`}
          className="col-span-full flex flex-wrap gap-2 md:col-span-1 xl:flex-nowrap"
        >
          {buttons}
        </div>
      )}

      {open && (
        <div id={detailId} className="col-span-full grid grid-cols-[minmax(0,1fr)] gap-3 border-t border-rule pt-3 xl:mt-2 xl:pb-1">
          {t.substitution && (
            <p className="text-warn">Not an exact blood group match. A clinician must review it before use.</p>
          )}
          <p className="max-w-[90ch] text-ink-2">{t.explanation}</p>
          <dl className="bm-facts max-w-[620px]">
            <div><dt>Distance</dt><dd>{t.distance_km.toFixed(1)} km</dd></div>
            <div><dt>Handling fee</dt><dd>{inr(t.processing_fee_inr)}</dd></div>
            <div><dt>Settlement</dt><dd>{settlementText(t)}</dd></div>
          </dl>
          <p className="text-[13px] text-ink-2">Time before expiry is counted from the estimated arrival.</p>
        </div>
      )}
    </li>
  )
}

/* ---------- Fees & credits ---------- */

function LedgerPanel({ ledger, instName }: { ledger: LedgerResponse | null; instName: InstName }) {
  const pairs = ledger?.pairs ?? []
  return (
    <Panel
      title="Fees and credits between facilities"
      tags={<DemoBadge />}
      note="Recorded when a transfer is approved, and removed if it is cancelled. Units are owed back to the facility that supplied them."
      flush
    >
      {!ledger || pairs.length === 0 ? (
        <EmptyState title="No fees or credits yet">
          An entry is added each time a transfer is approved with a fee or as a credit.
        </EmptyState>
      ) : (
        <TableWrap label="Fees and credits between facilities">
          <table className="bm-table bm-table-stack">
            <thead>
              <tr>
                <th>Supplied by</th>
                <th>Supplied to</th>
                <th>Component</th>
                <th className="is-num">Units owed back</th>
                <th className="is-num">Fees</th>
              </tr>
            </thead>
            <tbody>
              {pairs.map((p) => (
                <tr key={`${p.from_id}-${p.to_id}-${p.component}`}>
                  <td data-label="Supplied by" className="font-semibold">{instName(p.from_id)}</td>
                  <td data-label="Supplied to">{instName(p.to_id)}</td>
                  <td data-label="Component">{COMPONENT_LABEL[p.component] ?? codeLabel(p.component)}</td>
                  <td data-label="Units owed back" className="is-num">{p.units_owed_to_from}</td>
                  <td data-label="Fees" className="is-num">{inr(p.fees_inr)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td data-label="" colSpan={3}>Total</td>
                <td data-label="Units owed back" className="is-num">{pairs.reduce((sum, p) => sum + p.units_owed_to_from, 0)}</td>
                <td data-label="Fees" className="is-num">{inr(ledger.total_fees_inr)}</td>
              </tr>
            </tfoot>
          </table>
        </TableWrap>
      )}
    </Panel>
  )
}

/* ---------- Activity log ---------- */

/** Every action the API writes to its audit log. */
const ACTION_LABEL: Record<string, string> = {
  APPROVE: 'Transfer approved',
  REJECT: 'Transfer rejected',
  CANCEL: 'Transfer cancelled',
  DISPATCH: 'Transfer dispatched',
  RECEIVE: 'Transfer received',
  OPTIMIZATION_RUN: 'Transfer plan created',
  RECOMMENDATIONS_SUPERSEDED: 'Unapproved transfers replaced by a new plan',
  REQUEST_CREATE: 'Blood request created',
  INVENTORY_CREATE: 'Stock batch added',
  INVENTORY_EDIT: 'Stock batch updated',
  INVENTORY_FEED: 'Stock feed synced',
  DONOR_ALERT_RESOLVED: 'Donor alert marked as donors found',
  DONOR_ALERT_CANCELLED: 'Donor alert cancelled',
  NETWORK_SETTINGS: 'Network settings changed',
  DISRUPTION: 'Disruption tested',
  DIGITAL_TWIN_RUN: 'Digital twin run',
  DEMO_RESET: 'Demo data reset',
}

const ROLE_LABEL: Record<string, string> = {
  NETWORK_ADMIN: 'Network admin',
  BLOOD_BANK: 'Blood bank team',
  HOSPITAL: 'Hospital team',
}

const RECORD_LABEL: Record<string, string> = {
  transfer: 'Transfer',
  request: 'Request',
  inventory_batch: 'Batch',
  donor_alert: 'Donor alert',
  optimization_run: 'Plan',
  disruption: 'Disruption',
  simulation: 'Run',
}

const recordName = (log: AuditLogEntry, instName: InstName) => {
  if (log.entity_type === 'institution') return instName(Number(log.entity_id))
  // These two have no record of their own to point to.
  if (log.entity_type === 'demo' || log.entity_type === 'network_settings') return 'Whole network'
  const label = RECORD_LABEL[log.entity_type] ?? codeLabel(log.entity_type)
  // Plans and simulations use long generated ids; the first eight characters tell them apart.
  return /^\d+$/.test(log.entity_id) ? `${label} #${log.entity_id}` : `${label} ${log.entity_id.slice(0, 8)}`
}

const LOG_PAGE = 25

/** The API gives a facility only the actions of its own team, even when others act on its transfers. */
function ActivityPanel({ logs, instName, ownOnly }: { logs: AuditLogEntry[]; instName: InstName; ownOnly: boolean }) {
  const [shown, setShown] = useState(LOG_PAGE)
  return (
    <Panel
      title="Recent activity"
      tags={<DemoBadge />}
      note={
        ownOnly
          ? 'What your own team did, newest first. Actions by the network admin and other facilities are not listed.'
          : 'Who did what, newest first.'
      }
      flush
    >
      {logs.length === 0 ? (
        <EmptyState title={ownOnly ? 'No actions by your team yet' : 'No activity yet'}>
          {ownOnly
            ? 'Requests, approvals, dispatches, receipts and stock changes your team makes are listed here.'
            : 'Approvals, dispatches, receipts and stock changes are listed here as they happen.'}
        </EmptyState>
      ) : (
        <>
          <TableWrap label="Recent activity">
            <table className="bm-table bm-table-stack">
              <thead>
                <tr>
                  <th>Action</th>
                  <th>Record</th>
                  <th>Done by</th>
                  <th className="is-num">When</th>
                </tr>
              </thead>
              <tbody>
                {logs.slice(0, shown).map((log) => (
                  <tr key={log.id}>
                    <td data-label="Action" className="font-semibold">{ACTION_LABEL[log.action] ?? codeLabel(log.action)}</td>
                    <td data-label="Record">{recordName(log, instName)}</td>
                    <td data-label="Done by">{ROLE_LABEL[log.actor_role] ?? codeLabel(log.actor_role)}</td>
                    <td data-label="When" className="is-num">{dateTime(log.timestamp)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
          {logs.length > LOG_PAGE && (
            <div className="bm-table-foot">
              <span>Showing the latest {Math.min(shown, logs.length)} actions</span>
              {shown < logs.length && <Button onClick={() => setShown(shown + LOG_PAGE)}>Show more</Button>}
            </div>
          )}
        </>
      )}
    </Panel>
  )
}
