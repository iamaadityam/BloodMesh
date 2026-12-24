import { useState } from 'react'
import { dateTime, inr } from '../lib/format'
import { COMPONENT_LABEL, TRANSFER_LABEL, codeLabel } from '../lib/labels'
import { pastTransfers } from '../lib/tasks'
import type { AuditLogEntry, LedgerResponse, TransferStatus } from '../types/api'
import { TransferPanel, type TransferContext } from './TransferTasks'
import { DemoBadge } from './ui/Badge'
import { Button } from './ui/Button'
import { Select } from './ui/Field'
import { EmptyState, Panel } from './ui/Panel'
import { TableWrap } from './ui/TableWrap'

type InstName = (id: number) => string

const PAST_STATUSES: TransferStatus[] = ['RECEIVED', 'REJECTED', 'CANCELLED', 'EXPIRED']

export function PastTransfersPage({ work }: { work: TransferContext }) {
  const [status, setStatus] = useState<TransferStatus | ''>('')
  const past = pastTransfers(work.transfers)
  const shown = status ? past.filter((t) => t.status === status) : past
  if (past.length === 0) {
    return (
      <div className="bm-panel">
        <EmptyState title="No past transfers yet">Transfers move here once they are received, rejected, cancelled or replaced by a newer plan.</EmptyState>
      </div>
    )
  }
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <Select
        auto
        aria-label="Show"
        value={status}
        onValue={(v) => setStatus(v as TransferStatus | '')}
        options={[{ value: '', label: 'All past transfers' }, ...PAST_STATUSES.map((s) => ({ value: s, label: s === 'EXPIRED' ? 'Replaced by a newer plan' : TRANSFER_LABEL[s] }))]}
      />
      {shown.length === 0 ? (
        <div className="bm-panel"><EmptyState title="None of these yet">Choose another kind of transfer, or show them all.</EmptyState></div>
      ) : (
        <TransferPanel key={status} {...work} title="Past transfers" tasks={shown} showStatus first={10} />
      )}
    </div>
  )
}

/* ---------- Fees and credits ---------- */

export function LedgerPanel({ ledger, instName }: { ledger: LedgerResponse | null; instName: InstName }) {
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
  DISPATCH: 'Transfer sent',
  RECEIVE: 'Transfer received',
  OPTIMIZATION_RUN: 'Transfer plan created',
  RECOMMENDATIONS_SUPERSEDED: 'Unapproved transfers replaced by a new plan',
  REQUEST_CREATE: 'Blood request created',
  INVENTORY_CREATE: 'Stock batch added',
  INVENTORY_EDIT: 'Stock batch updated',
  INVENTORY_FEED: 'Stock feed synced',
  DONOR_ALERT_RESOLVED: 'Donors found, call closed',
  DONOR_ALERT_CANCELLED: 'Donor call cancelled',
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
  donor_alert: 'Donor call',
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

const LOG_PAGE = 10

/** The API gives a facility only the actions of its own team, even when others act on its transfers. */
export function ActivityPanel({ logs, instName, ownOnly }: { logs: AuditLogEntry[]; instName: InstName; ownOnly: boolean }) {
  const [shown, setShown] = useState(LOG_PAGE)
  return (
    <Panel
      title="Recent activity"
      tags={<DemoBadge />}
      note={
        ownOnly
          ? 'This lists your own team’s actions, not those of the network admin or other facilities.'
          : undefined
      }
      flush
    >
      {logs.length === 0 ? (
        <EmptyState title={ownOnly ? 'No actions by your team yet' : 'No activity yet'}>
          {ownOnly
            ? 'Your team’s requests, approvals, deliveries and stock changes are listed here.'
            : 'Approvals, deliveries and stock changes are listed here as they happen.'}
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
              {shown < logs.length && <Button onClick={() => setShown(shown + 25)}>Show more</Button>}
            </div>
          )}
        </>
      )}
    </Panel>
  )
}
