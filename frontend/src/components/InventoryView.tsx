import { useState } from 'react'
import { Plus } from 'lucide-react'
import type {
  BloodGroup,
  ComponentType,
  InstitutionSummary,
  InventoryBatch,
  Role,
  ScreeningStatus,
} from '../types/api'
import { Badge, statusTone } from './ui/Badge'

const BLOOD_GROUPS: BloodGroup[] = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-']
const COMPONENTS: ComponentType[] = ['RBC', 'PLATELETS', 'PLASMA', 'CRYO']
const SCREENING: ScreeningStatus[] = ['CLEARED', 'TESTING', 'QUARANTINED', 'REACTIVE']
<<<<<<< Updated upstream
=======
const SCREENING_LABELS: Record<ScreeningStatus, string> = {
  CLEARED: 'Cleared for use',
  TESTING: 'In testing',
  QUARANTINED: 'Quarantined',
  REACTIVE: 'Reactive',
}
>>>>>>> Stashed changes

interface InventoryViewProps {
  role: Role
  actorInstitutionId: number
  institutions: InstitutionSummary[]
  batches: InventoryBatch[]
  onCreateBatch: (payload: {
    institution_id: number
    component: ComponentType
    blood_group: BloodGroup
    quantity: number
    collected_at: string
    screening_status: ScreeningStatus
  }) => Promise<void>
  onPatchBatch: (
    batchId: number,
    payload: { screening_status?: ScreeningStatus; quantity_available?: number },
  ) => Promise<void>
}

function expiryBadge(hours: number) {
  if (hours <= 24) {
    return (
      <span className="inline-flex items-center rounded bg-[#D62839]/10 text-[#D62839] border border-[#D62839]/30 px-2 py-0.5 text-[11px] font-bold">
        {hours.toFixed(1)}h (Critical)
      </span>
    )
  }
  if (hours <= 72) {
    return (
      <span className="inline-flex items-center rounded bg-amber-50 text-amber-800 border border-amber-200 px-2 py-0.5 text-[11px] font-semibold">
        {hours.toFixed(1)}h (Near)
      </span>
    )
  }
  return (
    <span className="inline-flex items-center rounded bg-emerald-50 text-emerald-800 border border-emerald-200 px-2 py-0.5 text-[11px] font-medium">
      {Math.round(hours / 24)}d ({hours.toFixed(0)}h)
    </span>
  )
}

export function InventoryView({
  role,
  actorInstitutionId,
  institutions,
  batches,
  onCreateBatch,
  onPatchBatch,
}: InventoryViewProps) {
  const [compFilter, setCompFilter] = useState<string>('')
  const [groupFilter, setGroupFilter] = useState<string>('')
  const [statusFilter, setStatusFilter] = useState<string>('')
  const [onlyExpiring, setOnlyExpiring] = useState(false)
  const [showAdd, setShowAdd] = useState(false)

  // Add batch form state
  const defaultInstId =
    role === 'BLOOD_BANK'
      ? actorInstitutionId
      : (institutions.find((i) => i.type === 'BLOOD_BANK')?.id ?? 1)
  const [formInstId, setFormInstId] = useState<number>(defaultInstId)
  const [formComp, setFormComp] = useState<ComponentType>('RBC')
  const [formGroup, setFormGroup] = useState<BloodGroup>('O+')
  const [formQty, setFormQty] = useState<number>(6)
  const [formScreening, setFormScreening] = useState<ScreeningStatus>('CLEARED')
  const [submitting, setSubmitting] = useState(false)

  const instName = (id: number) => institutions.find((i) => i.id === id)?.name ?? `#${id}`
  const canEdit = role === 'NETWORK_ADMIN' || role === 'BLOOD_BANK'

  const filtered = batches.filter((b) => {
    if (compFilter && b.component !== compFilter) return false
    if (groupFilter && b.blood_group !== groupFilter) return false
    if (statusFilter && b.screening_status !== statusFilter) return false
    if (onlyExpiring && b.hours_to_expiry > 72) return false
    return true
  })

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault()
    setSubmitting(true)
    try {
      await onCreateBatch({
        institution_id: role === 'BLOOD_BANK' ? actorInstitutionId : formInstId,
        component: formComp,
        blood_group: formGroup,
        quantity: formQty,
        collected_at: new Date().toISOString(),
        screening_status: formScreening,
      })
      setShowAdd(false)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="space-y-4">
      <div className="bg-white rounded-lg border border-slate-200 p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-base font-bold text-[#0B1F3A]">
<<<<<<< Updated upstream
              Batch Inventory &amp; FEFO Expiry
            </h2>
            <Badge tone="red">SYNTHETIC</Badge>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            Sorted earliest-expiring first · Red (&lt;24h), Amber (24–72h), Green (&gt;72h)
=======
              Stock batches
            </h2>
            <Badge tone="red">DEMO DATA</Badge>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            Sorted by soonest expiry · Red: under 24h · Amber: 1–3 days · Green: over 3 days
>>>>>>> Stashed changes
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Filter Component"
            value={compFilter}
            onChange={(e) => setCompFilter(e.target.value)}
            className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
          >
<<<<<<< Updated upstream
            <option value="">All Components</option>
=======
            <option value="">All components</option>
>>>>>>> Stashed changes
            {COMPONENTS.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter Blood Group"
            value={groupFilter}
            onChange={(e) => setGroupFilter(e.target.value)}
            className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
          >
<<<<<<< Updated upstream
            <option value="">All Blood Groups</option>
=======
            <option value="">All blood groups</option>
>>>>>>> Stashed changes
            {BLOOD_GROUPS.map((g) => (
              <option key={g} value={g}>
                {g}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter Screening"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
          >
<<<<<<< Updated upstream
            <option value="">All Screening</option>
            {SCREENING.map((s) => (
              <option key={s} value={s}>
                {s}
=======
            <option value="">All release statuses</option>
            {SCREENING.map((s) => (
              <option key={s} value={s}>
                {SCREENING_LABELS[s]}
>>>>>>> Stashed changes
              </option>
            ))}
          </select>

          <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 px-2">
            <input
              type="checkbox"
              checked={onlyExpiring}
              onChange={(e) => setOnlyExpiring(e.target.checked)}
              className="rounded border-slate-300"
            />
<<<<<<< Updated upstream
            Expiring &le;72h
=======
            Expiring within 72h
>>>>>>> Stashed changes
          </label>

          {canEdit && (
            <button
              type="button"
              onClick={() => setShowAdd((v) => !v)}
<<<<<<< Updated upstream
              className="inline-flex items-center gap-1.5 rounded-md bg-[#0B1F3A] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#142F54]"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Add Batch</span>
=======
              aria-expanded={showAdd}
              aria-controls="add-stock-batch"
              className="inline-flex items-center gap-1.5 rounded-md bg-[#0B1F3A] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#142F54]"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{showAdd ? 'Close form' : 'Add stock batch'}</span>
>>>>>>> Stashed changes
            </button>
          )}
        </div>
      </div>

      {showAdd && canEdit && (
        <form
<<<<<<< Updated upstream
          onSubmit={handleAdd}
          className="bg-white rounded-lg border border-[#0B1F3A]/20 p-5 grid grid-cols-2 md:grid-cols-6 gap-3 items-end"
        >
          {role === 'NETWORK_ADMIN' && (
            <div className="col-span-2 md:col-span-2">
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Facility
              </label>
              <select
=======
          id="add-stock-batch"
          onSubmit={handleAdd}
          className="bg-white rounded-lg border border-[#0B1F3A]/20 p-5 grid grid-cols-2 md:grid-cols-6 gap-3 items-end"
        >
          <div className="col-span-2 md:col-span-6">
            <h3 className="text-sm font-bold text-[#0B1F3A]">Add stock to a facility</h3>
            <p className="mt-1 text-xs text-slate-500">Only released units can be included in a transfer plan.</p>
          </div>
          {role === 'NETWORK_ADMIN' && (
            <div className="col-span-2 md:col-span-2">
              <label htmlFor="stock-facility" className="block text-[11px] font-semibold text-slate-600 mb-1">
                Facility
              </label>
              <select
                id="stock-facility"
>>>>>>> Stashed changes
                value={formInstId}
                onChange={(e) => setFormInstId(Number(e.target.value))}
                className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
              >
                {institutions.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.name} ({i.type})
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
<<<<<<< Updated upstream
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Component</label>
            <select
=======
            <label htmlFor="stock-component" className="block text-[11px] font-semibold text-slate-600 mb-1">Component</label>
            <select
              id="stock-component"
>>>>>>> Stashed changes
              value={formComp}
              onChange={(e) => setFormComp(e.target.value as ComponentType)}
              className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
            >
              {COMPONENTS.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          <div>
<<<<<<< Updated upstream
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              Blood Group
            </label>
            <select
=======
            <label htmlFor="stock-blood-group" className="block text-[11px] font-semibold text-slate-600 mb-1">
              Blood Group
            </label>
            <select
              id="stock-blood-group"
>>>>>>> Stashed changes
              value={formGroup}
              onChange={(e) => setFormGroup(e.target.value as BloodGroup)}
              className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
            >
              {BLOOD_GROUPS.map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </select>
          </div>

          <div>
<<<<<<< Updated upstream
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Units</label>
            <input
=======
            <label htmlFor="stock-units" className="block text-[11px] font-semibold text-slate-600 mb-1">Units</label>
            <input
              id="stock-units"
>>>>>>> Stashed changes
              type="number"
              min={1}
              max={100}
              value={formQty}
              onChange={(e) => setFormQty(Number(e.target.value))}
              className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
            />
          </div>

          <div>
<<<<<<< Updated upstream
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Screening</label>
            <select
=======
            <label htmlFor="stock-release-status" className="block text-[11px] font-semibold text-slate-600 mb-1">Release status</label>
            <select
              id="stock-release-status"
>>>>>>> Stashed changes
              value={formScreening}
              onChange={(e) => setFormScreening(e.target.value as ScreeningStatus)}
              className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
            >
              {SCREENING.map((s) => (
                <option key={s} value={s}>
<<<<<<< Updated upstream
                  {s}
=======
                  {SCREENING_LABELS[s]}
>>>>>>> Stashed changes
                </option>
              ))}
            </select>
          </div>

          <div className="flex gap-2">
            <button
              type="submit"
              disabled={submitting}
              className="rounded bg-[#D62839] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#b8202f] disabled:opacity-50"
            >
              {submitting ? 'Saving...' : 'Save'}
            </button>
            <button
              type="button"
              onClick={() => setShowAdd(false)}
              className="rounded border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-600"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      <div className="bg-white rounded-lg border border-slate-200 overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="bg-[#F3F5F8] text-slate-600 uppercase text-[11px] border-b border-slate-200">
            <tr>
              <th className="px-4 py-3 font-semibold">Batch</th>
              <th className="px-4 py-3 font-semibold">Facility</th>
              <th className="px-4 py-3 font-semibold">Type</th>
              <th className="px-4 py-3 font-semibold">Available / Reserved / Total</th>
              <th className="px-4 py-3 font-semibold">Expiry Window</th>
              <th className="px-4 py-3 font-semibold">Screening</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                  No batches match the selected filters.
                </td>
              </tr>
            ) : (
              filtered.map((b) => (
                <tr key={b.id} className="hover:bg-slate-50/80">
                  <td className="px-4 py-3 font-mono text-slate-600">#{b.id}</td>
                  <td className="px-4 py-3 font-medium text-[#0B1F3A]">
                    {instName(b.institution_id)}
                  </td>
                  <td className="px-4 py-3">
                    <Badge tone="navy">
                      {b.blood_group} {b.component}
                    </Badge>
                  </td>
                  <td className="px-4 py-3">
                    <span className="font-bold text-[#0B1F3A]">{b.quantity_available}</span>
                    <span className="text-slate-400">
                      {' '}
                      / {b.quantity_reserved} res / {b.quantity_total} tot
                    </span>
                  </td>
                  <td className="px-4 py-3">{expiryBadge(b.hours_to_expiry)}</td>
                  <td className="px-4 py-3">
                    {canEdit ? (
                      <select
                        aria-label={`Screening status for batch ${b.id}`}
                        value={b.screening_status}
                        onChange={(e) =>
                          onPatchBatch(b.id, {
                            screening_status: e.target.value as ScreeningStatus,
                          })
                        }
                        className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium"
                      >
                        {SCREENING.map((s) => (
                          <option key={s} value={s}>
                            {s}
                          </option>
                        ))}
                      </select>
                    ) : (
<<<<<<< Updated upstream
                      <Badge tone={statusTone(b.screening_status)}>{b.screening_status}</Badge>
=======
                      <Badge tone={statusTone(b.screening_status)}>{SCREENING_LABELS[b.screening_status]}</Badge>
>>>>>>> Stashed changes
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}
