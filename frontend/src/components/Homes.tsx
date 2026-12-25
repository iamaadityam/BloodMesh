import { AlertTriangle, CircleCheck, Truck } from 'lucide-react'
import type { ReactNode } from 'react'
import { byWhen, parseUtc, plural } from '../lib/format'
import { bloodText } from '../lib/labels'
import { bySoonest, byUrgency, isTooLate } from '../lib/tasks'
import type { BloodRequest, DonorAlert, InstitutionSummary } from '../types/api'
import { ClosedNotice } from './ClosedNotice'
import { DonorsNearby } from './DonorCall'
import { PastRequests, RequestCards, type RequestListProps } from './RequestCards'
import { TransferPanel, type TransferContext } from './TransferTasks'
import { BloodUnits } from './ui/BloodGroupTag'
import { Button } from './ui/Button'
import { EmptyState, Panel } from './ui/Panel'

const byExpiry = byUrgency([])

export function HospitalHome({
  facility,
  work,
  list,
}: {
  facility?: InstitutionSummary
  work: TransferContext
  list: RequestListProps
}) {
  const arriving = work.transfers.filter((t) => t.status === 'DISPATCHED').sort(byExpiry)
  return (
    <>
      <ClosedNotice facility={facility} />
      <TransferPanel {...work} title="On the way to you" tasks={arriving} openFirst />
      <RequestCards {...list} title="Your open requests" empty="When you need blood, choose Request blood. You can then follow it here until it arrives." />
      <PastRequests {...list} />
    </>
  )
}

export function BankHome({ work, alerts }: { work: TransferContext; alerts: DonorAlert[] }) {
  const { transfers, institutions } = work
  const approve = transfers.filter((t) => t.status === 'RECOMMENDED').sort(bySoonest)
  const send = transfers.filter((t) => t.status === 'APPROVED').sort(bySoonest)
  const moving = transfers.filter((t) => t.status === 'DISPATCHED').sort(byExpiry)
  return (
    <>
      {approve.length + send.length === 0 && (
        <div className="bm-panel">
          <EmptyState title="Nothing is waiting for you" icon={CircleCheck}>
            When a hospital needs blood that you can share, the transfer appears here for your approval.
          </EmptyState>
        </div>
      )}
      <TransferPanel {...work} title="To approve" note="Nothing leaves your site until you approve it." tasks={approve} openFirst />
      <TransferPanel {...work} title="To send" tasks={send} openFirst />
      {moving.length > 0 && (
        <Panel title="On the way" ruled>
          <ul className="bm-moving">
            {moving.map((t) => (
              <li key={t.id}>
                <Truck size={18} strokeWidth={1.9} aria-hidden="true" />
                <BloodUnits group={t.blood_group} component={t.component} units={t.quantity} />
                <span>to {institutions.find((i) => i.id === t.destination_id)?.name ?? `Facility #${t.destination_id}`}. Waiting for them to confirm receipt.</span>
              </li>
            ))}
          </ul>
        </Panel>
      )}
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
  const late = approve.filter((t) => isTooLate(t, requests)).length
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
      {!next && late > 0 && (
        <p className="bm-callout bm-callout-warn">
          <AlertTriangle size={16} aria-hidden="true" />
          <span>
            <strong>{plural(late, 'proposed transfer')} can no longer arrive in time.</strong> Find a new plan to replace {late === 1 ? 'it' : 'them'}.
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
          <summary>Approved and on the way ({plural(send.length + moving.length, 'transfer')})</summary>
          <div className="grid gap-5 pb-4">
            <TransferPanel {...work} title="To send" tasks={send} />
            <TransferPanel {...work} title="On the way" tasks={moving} />
          </div>
        </details>
      )}
    </>
  )
}
