import { AlertTriangle } from 'lucide-react'
import type { ReactNode } from 'react'
import { byWhen, parseUtc, plural } from '../lib/format'
import { bloodText } from '../lib/labels'
import { bySoonest, byUrgency } from '../lib/tasks'
import type { BloodRequest, DonorAlert, InstitutionSummary } from '../types/api'
import { ClosedNotice } from './ClosedNotice'
import { DonorsNearby } from './DonorCall'
import { PastRequests, RequestCards, type RequestListProps } from './RequestCards'
import { TransferPanel, type TransferContext } from './TransferTasks'
import { BloodUnits } from './ui/BloodGroupTag'
import { Button } from './ui/Button'
import { EmptyState, Panel } from './ui/Panel'

const byExpiry = byUrgency([])

/** Opens the stock page on the batches that expire first. */
function ExpiringLink({ units, onOpen }: { units: number; onOpen: () => void }) {
  if (units === 0) return null
  return (
    <p>
      <button type="button" className="bm-link min-h-6 pointer-coarse:min-h-11" onClick={onOpen}>
        {units.toLocaleString()} cleared {units === 1 ? 'unit' : 'units'} in your stock {units === 1 ? 'expires' : 'expire'} within 72 hours
      </button>
    </p>
  )
}

export function HospitalHome({
  facility,
  work,
  list,
  expiring,
  onOpenExpiring,
}: {
  facility?: InstitutionSummary
  work: TransferContext
  list: RequestListProps
  expiring: number
  onOpenExpiring: () => void
}) {
  const arriving = work.transfers.filter((t) => t.status === 'DISPATCHED').sort(byExpiry)
  return (
    <>
      <ClosedNotice facility={facility} />
      <TransferPanel {...work} title="On the way to you" tasks={arriving} openFirst />
      <RequestCards {...list} title="Your open requests" empty="When you need blood, choose Request blood. You can then follow it here until it arrives." />
      <ExpiringLink units={expiring} onOpen={onOpenExpiring} />
      <PastRequests {...list} />
    </>
  )
}

export function BankHome({ work, alerts, expiring, onOpenExpiring }: { work: TransferContext; alerts: DonorAlert[]; expiring: number; onOpenExpiring: () => void }) {
  const { transfers, institutions } = work
  const approve = transfers.filter((t) => t.status === 'RECOMMENDED').sort(bySoonest)
  const send = transfers.filter((t) => t.status === 'APPROVED').sort(bySoonest)
  const moving = transfers.filter((t) => t.status === 'DISPATCHED').sort(byExpiry)
  return (
    <>
      {approve.length + send.length === 0 && (
        <div className="bm-panel">
          <EmptyState title="Nothing is waiting for you">
            When a hospital needs blood that you can share, the transfer appears here for your approval.
          </EmptyState>
        </div>
      )}
      <TransferPanel {...work} title="To approve" note="Nothing leaves your site until you approve it." tasks={approve} openFirst />
      <TransferPanel {...work} title="To send" tasks={send} openFirst />
      {moving.length > 0 && (
        <Panel title="On the way" ruled>
          <ul className="grid gap-2">
            {moving.map((t) => (
              <li key={t.id} className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <BloodUnits group={t.blood_group} component={t.component} units={t.quantity} />
                <span>to {institutions.find((i) => i.id === t.destination_id)?.name ?? `Facility #${t.destination_id}`}. Waiting for them to confirm receipt.</span>
              </li>
            ))}
          </ul>
        </Panel>
      )}
      <ExpiringLink units={expiring} onOpen={onOpenExpiring} />
      <DonorsNearby alerts={alerts} institutions={institutions} />
    </>
  )
}

export function AdminHome({
  work,
  unplanned,
  noSource,
  empty,
  onOpenRequests,
}: {
  work: TransferContext
  /** Open requests that the newest plan leaves out. */
  unplanned: BloodRequest[]
  noSource: DonorAlert[]
  /** What to say when no transfer waits for approval. */
  empty: ReactNode
  onOpenRequests: () => void
}) {
  const { transfers, requests, institutions } = work
  const sort = byUrgency(requests)
  const approve = transfers.filter((t) => t.status === 'RECOMMENDED').sort(sort)
  const send = transfers.filter((t) => t.status === 'APPROVED').sort(sort)
  const moving = transfers.filter((t) => t.status === 'DISPATCHED').sort(sort)
  const missing = noSource.reduce((sum, a) => sum + a.units_needed, 0)
  const critical = noSource.filter((a) => a.urgency === 'CRITICAL').length
  const next = unplanned[0]
  return (
    <>
      {next && (
        <p className="bm-callout bm-callout-warn">
          <AlertTriangle size={16} aria-hidden="true" />
          <span>
            <strong>{plural(unplanned.length, 'open request')} {unplanned.length === 1 ? 'has' : 'have'} no proposed transfer.</strong>{' '}
            {unplanned.length > 1 && 'The first is '}
            {bloodText(next.quantity_outstanding, next.blood_group, next.component)} for{' '}
            {institutions.find((i) => i.id === next.institution_id)?.name ?? `facility #${next.institution_id}`}, needed by{' '}
            {byWhen(parseUtc(next.required_by))}. Find a new plan to look for stock.
          </span>
        </p>
      )}
      {approve.length === 0 && empty}
      {/* While a new plan is due, deciding on this one can wait. */}
      <TransferPanel {...work} title="To approve" note="Nothing moves until staff approve it." tasks={approve} openFirst={!next} />
      {missing > 0 && (
        <div className="bm-callout bm-callout-critical bm-callout-action">
          <AlertTriangle size={16} aria-hidden="true" />
          <span>
            <strong>{plural(missing, 'unit')} {missing === 1 ? 'has' : 'have'} no source yet</strong>{' '}
            ({plural(noSource.length, 'request')}{critical > 0 && `, ${critical} critical`}). Ask donors or an outside supplier.
          </span>
          <Button onClick={onOpenRequests}>See these requests</Button>
        </div>
      )}
      {send.length + moving.length > 0 && (
        <details className="bm-disclosure bm-section" open={approve.length === 0}>
          <summary>Approved and on the way ({send.length + moving.length})</summary>
          <div className="grid gap-5 pb-4">
            <TransferPanel {...work} title="To send" tasks={send} />
            <TransferPanel {...work} title="On the way" tasks={moving} />
          </div>
        </details>
      )}
    </>
  )
}
