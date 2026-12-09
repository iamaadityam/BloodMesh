import { useState } from 'react'
import { ArrowRight, Check, PackageCheck, Truck, X } from 'lucide-react'
import type {
  AuditLogEntry,
  InstitutionSummary,
  LedgerResponse,
  Role,
  Settlement,
  TransferItem,
  TransferStatus,
} from '../types/api'
import { Badge, statusTone } from './ui/Badge'

interface TransfersQueueViewProps {
  role: Role
  institutions: InstitutionSummary[]
  transfers: TransferItem[]
  ledger: LedgerResponse | null
  auditLogs: AuditLogEntry[]
  onApprove: (id: number, settlement: Settlement) => Promise<void>
  onReject: (id: number, reason?: string) => Promise<void>
  onCancel: (id: number, reason?: string) => Promise<void>
  onDispatch: (id: number) => Promise<void>
  onReceive: (id: number) => Promise<void>
}

const STATUS_TABS: Array<'ALL' | TransferStatus> = [
  'ALL',
  'RECOMMENDED',
  'APPROVED',
  'DISPATCHED',
  'RECEIVED',
  'REJECTED',
<<<<<<< Updated upstream
]

=======
  'CANCELLED',
  'EXPIRED',
]

const STATUS_LABELS: Record<'ALL' | TransferStatus, string> = {
  ALL: 'All',
  RECOMMENDED: 'Needs approval',
  APPROVED: 'Approved',
  DISPATCHED: 'On the way',
  RECEIVED: 'Received',
  REJECTED: 'Rejected',
  CANCELLED: 'Cancelled',
  EXPIRED: 'Expired',
}

>>>>>>> Stashed changes
export function TransfersQueueView({
  role,
  institutions,
  transfers,
  ledger,
  auditLogs,
  onApprove,
  onReject,
  onCancel,
  onDispatch,
  onReceive,
}: TransfersQueueViewProps) {
  const [subView, setSubView] = useState<'queue' | 'ledger' | 'audit'>('queue')
  const [statusFilter, setStatusFilter] = useState<'ALL' | TransferStatus>('ALL')
  const [busyId, setBusyId] = useState<number | null>(null)

  const instName = (id: number) => institutions.find((i) => i.id === id)?.name ?? `#${id}`
  const filtered =
    statusFilter === 'ALL' ? transfers : transfers.filter((t) => t.status === statusFilter)

  const run = async (id: number, fn: () => Promise<void>) => {
    setBusyId(id)
    try {
      await fn()
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div className="space-y-4">
      <div className="bg-white rounded-lg border border-slate-200 p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setSubView('queue')}
<<<<<<< Updated upstream
=======
            aria-pressed={subView === 'queue'}
>>>>>>> Stashed changes
            className={`px-3 py-1.5 rounded-md text-xs font-semibold ${
              subView === 'queue'
                ? 'bg-[#0B1F3A] text-white'
                : 'bg-[#F3F5F8] text-slate-700 hover:bg-slate-200'
            }`}
          >
<<<<<<< Updated upstream
            Approval &amp; Dispatch Queue ({transfers.length})
=======
            Transfer queue ({transfers.length})
>>>>>>> Stashed changes
          </button>
          <button
            type="button"
            onClick={() => setSubView('ledger')}
<<<<<<< Updated upstream
=======
            aria-pressed={subView === 'ledger'}
>>>>>>> Stashed changes
            className={`px-3 py-1.5 rounded-md text-xs font-semibold ${
              subView === 'ledger'
                ? 'bg-[#0B1F3A] text-white'
                : 'bg-[#F3F5F8] text-slate-700 hover:bg-slate-200'
            }`}
          >
<<<<<<< Updated upstream
            Settlement Ledger
=======
            Fees &amp; credits
>>>>>>> Stashed changes
          </button>
          <button
            type="button"
            onClick={() => setSubView('audit')}
<<<<<<< Updated upstream
=======
            aria-pressed={subView === 'audit'}
>>>>>>> Stashed changes
            className={`px-3 py-1.5 rounded-md text-xs font-semibold ${
              subView === 'audit'
                ? 'bg-[#0B1F3A] text-white'
                : 'bg-[#F3F5F8] text-slate-700 hover:bg-slate-200'
            }`}
          >
<<<<<<< Updated upstream
            Audit Trail
          </button>
        </div>
        <Badge tone="red">HUMAN-IN-THE-LOOP REQUIRED</Badge>
=======
            Activity log
          </button>
        </div>
        <Badge tone="red">HUMAN APPROVAL REQUIRED</Badge>
>>>>>>> Stashed changes
      </div>

      {subView === 'queue' && (
        <>
          <div className="flex flex-wrap gap-1.5">
            {STATUS_TABS.map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setStatusFilter(tab)}
<<<<<<< Updated upstream
=======
                aria-pressed={statusFilter === tab}
>>>>>>> Stashed changes
                className={`rounded-md px-3 py-1.5 text-xs font-medium border ${
                  statusFilter === tab
                    ? 'bg-[#0B1F3A] text-white border-[#0B1F3A]'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                }`}
              >
<<<<<<< Updated upstream
                {tab}
=======
                {STATUS_LABELS[tab]}
>>>>>>> Stashed changes
              </button>
            ))}
          </div>

          <div className="space-y-3">
            {filtered.length === 0 ? (
              <div className="bg-white rounded-lg border border-slate-200 p-8 text-center text-xs text-slate-500">
<<<<<<< Updated upstream
                No transfers in status {statusFilter}.
=======
                No transfers match “{STATUS_LABELS[statusFilter]}”.
>>>>>>> Stashed changes
              </div>
            ) : (
              filtered.map((t) => (
                <div
                  key={t.id}
                  className="bg-white rounded-lg border border-slate-200 p-4 flex flex-wrap items-center justify-between gap-4"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-[#0B1F3A]">
                      <span className="font-mono text-xs text-slate-400">#{t.id}</span>
                      <span>{instName(t.source_id)}</span>
                      <ArrowRight className="h-4 w-4 text-slate-400" />
                      <span>{instName(t.destination_id)}</span>
                      <Badge tone="navy">
                        {t.quantity}u · {t.blood_group} {t.component}
                      </Badge>
<<<<<<< Updated upstream
                      <Badge tone={statusTone(t.status)}>{t.status}</Badge>
                      {t.settlement && <Badge tone="outline">{t.settlement}</Badge>}
=======
                      <Badge tone={statusTone(t.status)}>{STATUS_LABELS[t.status]}</Badge>
                      {t.settlement && <Badge tone="outline">{t.settlement === 'FEE' ? 'Fee' : 'Credit'}</Badge>}
>>>>>>> Stashed changes
                    </div>
                    <p className="text-xs text-slate-600">{t.explanation}</p>
                    <div className="text-[11px] text-slate-500 flex flex-wrap gap-3">
                      <span>ETA: {t.eta_minutes} min</span>
                      <span>Distance: {t.distance_km} km</span>
<<<<<<< Updated upstream
                      <span>Expiry Margin: {t.expiry_margin_hours.toFixed(1)} h</span>
=======
                      <span>Time before expiry: {t.expiry_margin_hours.toFixed(1)} h</span>
>>>>>>> Stashed changes
                      <span>Fee: ₹{t.processing_fee_inr}</span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {t.status === 'RECOMMENDED' &&
                      (role === 'NETWORK_ADMIN' || role === 'BLOOD_BANK') && (
                        <>
                          <button
                            type="button"
                            disabled={busyId === t.id}
                            onClick={() => run(t.id, () => onApprove(t.id, 'FEE'))}
                            className="inline-flex items-center gap-1 rounded bg-[#0B1F3A] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#142F54] disabled:opacity-50"
                          >
                            <Check className="h-3.5 w-3.5" />
<<<<<<< Updated upstream
                            Approve (Fee)
=======
                            Approve with fee
>>>>>>> Stashed changes
                          </button>
                          <button
                            type="button"
                            disabled={busyId === t.id}
                            onClick={() => run(t.id, () => onApprove(t.id, 'CREDIT'))}
                            className="inline-flex items-center gap-1 rounded border border-[#0B1F3A] bg-white px-3 py-1.5 text-xs font-semibold text-[#0B1F3A] hover:bg-slate-50 disabled:opacity-50"
                          >
<<<<<<< Updated upstream
                            Approve (Credit)
=======
                            Approve as credit
>>>>>>> Stashed changes
                          </button>
                          <button
                            type="button"
                            disabled={busyId === t.id}
                            onClick={() =>
<<<<<<< Updated upstream
                              run(t.id, () => onReject(t.id, 'Declined by clinical staff'))
=======
                              run(t.id, () => onReject(t.id, 'Declined by reviewer'))
>>>>>>> Stashed changes
                            }
                            className="inline-flex items-center gap-1 rounded border border-[#D62839]/40 bg-white px-3 py-1.5 text-xs font-semibold text-[#D62839] hover:bg-[#D62839]/5 disabled:opacity-50"
                          >
                            <X className="h-3.5 w-3.5" />
                            Reject
                          </button>
                        </>
                      )}

                    {t.status === 'APPROVED' &&
                      (role === 'NETWORK_ADMIN' || role === 'BLOOD_BANK') && (
                        <>
                          <button
                            type="button"
                            disabled={busyId === t.id}
                            onClick={() => run(t.id, () => onDispatch(t.id))}
                            className="inline-flex items-center gap-1 rounded bg-[#0B1F3A] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#142F54] disabled:opacity-50"
                          >
                            <Truck className="h-3.5 w-3.5" />
<<<<<<< Updated upstream
                            Dispatch (Checklist OK)
=======
                            Mark as dispatched
>>>>>>> Stashed changes
                          </button>
                          <button
                            type="button"
                            disabled={busyId === t.id}
                            onClick={() => run(t.id, () => onCancel(t.id, 'Cancelled'))}
                            className="rounded border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                          >
                            Cancel
                          </button>
                        </>
                      )}

                    {t.status === 'DISPATCHED' &&
                      (role === 'NETWORK_ADMIN' || role === 'HOSPITAL') && (
                        <button
                          type="button"
                          disabled={busyId === t.id}
                          onClick={() => run(t.id, () => onReceive(t.id))}
                          className="inline-flex items-center gap-1 rounded bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                        >
                          <PackageCheck className="h-3.5 w-3.5" />
                          Confirm Receipt
                        </button>
                      )}
                  </div>
                </div>
              ))
            )}
          </div>
        </>
      )}

      {subView === 'ledger' && (
        <div className="bg-white rounded-lg border border-slate-200 p-5 space-y-3">
          <div className="flex items-center justify-between">
<<<<<<< Updated upstream
            <h3 className="text-sm font-bold text-[#0B1F3A]">Inter-Facility Settlement Ledger</h3>
            <div className="text-xs font-semibold text-[#0B1F3A]">
              Total Fees: ₹{ledger?.total_fees_inr ?? 0}
=======
            <h3 className="text-sm font-bold text-[#0B1F3A]">Fees and credits between facilities</h3>
            <div className="text-xs font-semibold text-[#0B1F3A]">
              Total fees: ₹{ledger?.total_fees_inr ?? 0}
>>>>>>> Stashed changes
            </div>
          </div>
          <table className="w-full text-left text-xs">
            <thead className="bg-[#F3F5F8] text-slate-600 uppercase text-[11px]">
              <tr>
                <th className="px-4 py-2.5">Source</th>
                <th className="px-4 py-2.5">Destination</th>
                <th className="px-4 py-2.5">Component</th>
                <th className="px-4 py-2.5">Credit Units Owed</th>
                <th className="px-4 py-2.5">Fees (INR)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {!ledger || ledger.pairs.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-6 text-center text-slate-500">
                    No settlement entries recorded yet.
                  </td>
                </tr>
              ) : (
                ledger.pairs.map((p, idx) => (
                  <tr key={idx}>
                    <td className="px-4 py-2.5 font-medium">{instName(p.from_id)}</td>
                    <td className="px-4 py-2.5 font-medium">{instName(p.to_id)}</td>
                    <td className="px-4 py-2.5">{p.component}</td>
                    <td className="px-4 py-2.5 font-semibold">{p.units_owed_to_from}</td>
                    <td className="px-4 py-2.5 font-semibold">₹{p.fees_inr}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {subView === 'audit' && (
        <div className="bg-white rounded-lg border border-slate-200 p-5">
<<<<<<< Updated upstream
          <h3 className="text-sm font-bold text-[#0B1F3A] mb-3">Recent Audit Trail</h3>
=======
          <h3 className="text-sm font-bold text-[#0B1F3A] mb-3">Recent activity</h3>
>>>>>>> Stashed changes
          <div className="space-y-2 max-h-[420px] overflow-y-auto">
            {auditLogs.map((log) => (
              <div
                key={log.id}
                className="rounded border border-slate-200 px-3 py-2 text-xs flex flex-wrap items-center justify-between gap-2"
              >
                <div className="flex items-center gap-2">
                  <Badge tone="navy">{log.action}</Badge>
                  <span className="font-medium text-[#0B1F3A]">
                    {log.entity_type} #{log.entity_id}
                  </span>
                  <span className="text-slate-500">by {log.actor_role}</span>
                </div>
                <span className="font-mono text-[11px] text-slate-400">
                  {new Date(log.timestamp).toLocaleString()}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
