import { useState } from 'react'
import { AlertCircle, Send } from 'lucide-react'
import type {
  BloodGroup,
  BloodRequest,
  ComponentType,
  InstitutionSummary,
  Role,
  Urgency,
} from '../types/api'
import { Badge, urgencyTone } from './ui/Badge'

const BLOOD_GROUPS: BloodGroup[] = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-']
const COMPONENTS: ComponentType[] = ['RBC', 'PLATELETS', 'PLASMA', 'CRYO']
const URGENCIES: Urgency[] = ['CRITICAL', 'URGENT', 'ROUTINE']
<<<<<<< Updated upstream
=======
const URGENCY_LABELS: Record<Urgency, string> = {
  CRITICAL: 'Critical',
  URGENT: 'Urgent',
  ROUTINE: 'Routine',
}
>>>>>>> Stashed changes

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
}

export function RequestsView({
  role,
  actorInstitutionId,
  institutions,
  requests,
  onCreateRequest,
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

  const canCreate = role === 'NETWORK_ADMIN' || role === 'HOSPITAL'
  const instName = (id: number) => institutions.find((i) => i.id === id)?.name ?? `#${id}`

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
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
      {/* Create Request Form */}
      <div className="bg-white rounded-lg border border-slate-200 p-5 h-fit">
        <div className="flex items-center justify-between mb-4">
          <div>
<<<<<<< Updated upstream
            <h2 className="text-sm font-bold text-[#0B1F3A]">New Blood Request</h2>
            <p className="text-xs text-slate-500">Submit demand or trigger SOS optimization</p>
          </div>
          <Badge tone="red">SYNTHETIC</Badge>
=======
            <h2 className="text-sm font-bold text-[#0B1F3A]">Create a request</h2>
            <p className="text-xs text-slate-500">Tell the network what this facility needs</p>
          </div>
          <Badge tone="red">DEMO DATA</Badge>
>>>>>>> Stashed changes
        </div>

        {!canCreate ? (
          <p className="text-xs text-slate-500 py-4">
            Switch role to <strong>HOSPITAL</strong> or <strong>NETWORK_ADMIN</strong> to create
            new blood requests.
          </p>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-3.5 text-xs">
            {role === 'NETWORK_ADMIN' && (
              <div>
<<<<<<< Updated upstream
                <label className="block font-semibold text-slate-700 mb-1">
                  Requesting Hospital
                </label>
                <select
=======
                <label htmlFor="request-hospital" className="block font-semibold text-slate-700 mb-1">
                  Hospital
                </label>
                <select
                  id="request-hospital"
>>>>>>> Stashed changes
                  value={instId}
                  onChange={(e) => setInstId(Number(e.target.value))}
                  className="w-full rounded border border-slate-300 px-2.5 py-2 text-xs"
                >
                  {institutions.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.name} ({i.type})
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              <div>
<<<<<<< Updated upstream
                <label className="block font-semibold text-slate-700 mb-1">Component</label>
                <select
=======
                <label htmlFor="request-component" className="block font-semibold text-slate-700 mb-1">Component</label>
                <select
                  id="request-component"
>>>>>>> Stashed changes
                  value={component}
                  onChange={(e) => setComponent(e.target.value as ComponentType)}
                  className="w-full rounded border border-slate-300 px-2.5 py-2 text-xs"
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
                <label className="block font-semibold text-slate-700 mb-1">Blood Group</label>
                <select
=======
                <label htmlFor="request-blood-group" className="block font-semibold text-slate-700 mb-1">Blood Group</label>
                <select
                  id="request-blood-group"
>>>>>>> Stashed changes
                  value={bloodGroup}
                  onChange={(e) => setBloodGroup(e.target.value as BloodGroup)}
                  className="w-full rounded border border-slate-300 px-2.5 py-2 text-xs"
                >
                  {BLOOD_GROUPS.map((g) => (
                    <option key={g} value={g}>
                      {g}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
<<<<<<< Updated upstream
                <label className="block font-semibold text-slate-700 mb-1">Units Needed</label>
                <input
=======
                <label htmlFor="request-quantity" className="block font-semibold text-slate-700 mb-1">Units Needed</label>
                <input
                  id="request-quantity"
>>>>>>> Stashed changes
                  type="number"
                  min={1}
                  max={50}
                  value={quantity}
                  onChange={(e) => setQuantity(Number(e.target.value))}
                  className="w-full rounded border border-slate-300 px-2.5 py-2 text-xs"
                />
              </div>
              <div>
<<<<<<< Updated upstream
                <label className="block font-semibold text-slate-700 mb-1">Urgency Tier</label>
                <select
=======
                <label htmlFor="request-urgency" className="block font-semibold text-slate-700 mb-1">How soon is it needed?</label>
                <select
                  id="request-urgency"
>>>>>>> Stashed changes
                  value={urgency}
                  onChange={(e) => setUrgency(e.target.value as Urgency)}
                  className="w-full rounded border border-slate-300 px-2.5 py-2 text-xs"
                >
                  {URGENCIES.map((u) => (
                    <option key={u} value={u}>
<<<<<<< Updated upstream
                      {u}
=======
                      {URGENCY_LABELS[u]}
>>>>>>> Stashed changes
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
<<<<<<< Updated upstream
              <label className="block font-semibold text-slate-700 mb-1">
                Needed Within (hours)
              </label>
              <input
=======
              <label htmlFor="request-deadline" className="block font-semibold text-slate-700 mb-1">
                Needed within (hours)
              </label>
              <input
                id="request-deadline"
>>>>>>> Stashed changes
                type="number"
                min={1}
                max={168}
                value={hoursAhead}
                onChange={(e) => setHoursAhead(Number(e.target.value))}
                className="w-full rounded border border-slate-300 px-2.5 py-2 text-xs"
              />
            </div>

            <label className="flex items-start gap-2 rounded-md border border-[#D62839]/30 bg-[#D62839]/[0.03] p-3 cursor-pointer">
              <input
                type="checkbox"
                checked={isSos}
                onChange={(e) => setIsSos(e.target.checked)}
                className="mt-0.5"
              />
              <div>
                <div className="font-semibold text-[#D62839] flex items-center gap-1">
                  <AlertCircle className="h-3.5 w-3.5" />
<<<<<<< Updated upstream
                  Trigger Immediate SOS Optimization
                </div>
                <p className="text-[11px] text-slate-600 mt-0.5">
                  Automatically runs global BLOODMESH optimization on submission.
=======
                  Check network availability now
                </div>
                <p className="text-[11px] text-slate-600 mt-0.5">
                  Create this request and immediately check available stock across the network.
>>>>>>> Stashed changes
                </p>
              </div>
            </label>

            <button
              type="submit"
              disabled={submitting}
              className="w-full inline-flex items-center justify-center gap-2 rounded-md bg-[#0B1F3A] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#142F54] disabled:opacity-50"
            >
              <Send className="h-3.5 w-3.5" />
<<<<<<< Updated upstream
              <span>{submitting ? 'Submitting...' : 'Submit Request'}</span>
=======
              <span>{submitting ? 'Creating request…' : 'Create blood request'}</span>
>>>>>>> Stashed changes
            </button>
          </form>
        )}
      </div>

      {/* Requests Table */}
      <div className="lg:col-span-2 bg-white rounded-lg border border-slate-200 overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <h2 className="text-sm font-bold text-[#0B1F3A]">
<<<<<<< Updated upstream
            Active &amp; Historical Requests ({requests.length})
=======
            All requests ({requests.length})
>>>>>>> Stashed changes
          </h2>
          <Badge tone="outline">Ordered by deadline</Badge>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#F3F5F8] text-slate-600 uppercase text-[11px] border-b border-slate-200">
              <tr>
                <th className="px-3 py-2.5 font-semibold">ID</th>
                <th className="px-3 py-2.5 font-semibold">Hospital</th>
                <th className="px-3 py-2.5 font-semibold">Request</th>
                <th className="px-3 py-2.5 font-semibold">Urgency</th>
                <th className="px-3 py-2.5 font-semibold">Progress</th>
                <th className="px-3 py-2.5 font-semibold">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {requests.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
<<<<<<< Updated upstream
                    No requests found for this role scope.
=======
                    No requests yet for this facility view.
>>>>>>> Stashed changes
                  </td>
                </tr>
              ) : (
                requests.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50/80">
                    <td className="px-3 py-2.5 font-mono text-slate-600">#{r.id}</td>
                    <td className="px-3 py-2.5 font-medium text-[#0B1F3A]">
                      {instName(r.institution_id)}
                    </td>
                    <td className="px-3 py-2.5">
                      <Badge tone="navy">
                        {r.quantity_requested}u · {r.blood_group} {r.component}
                      </Badge>
                    </td>
                    <td className="px-3 py-2.5">
<<<<<<< Updated upstream
                      <Badge tone={urgencyTone(r.urgency)}>{r.urgency}</Badge>
=======
                      <Badge tone={urgencyTone(r.urgency)}>{URGENCY_LABELS[r.urgency]}</Badge>
>>>>>>> Stashed changes
                      {r.is_sos && (
                        <span className="ml-1 text-[10px] font-bold text-[#D62839]">SOS</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="font-medium text-[#0B1F3A]">
                        {r.quantity_fulfilled}/{r.quantity_requested}u fulfilled
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {r.quantity_outstanding}u outstanding
                      </div>
                    </td>
                    <td className="px-3 py-2.5">
                      <Badge tone={r.quantity_outstanding === 0 ? 'emerald' : 'amber'}>
                        {r.status}
                      </Badge>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
