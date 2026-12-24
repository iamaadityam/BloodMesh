import type { BloodRequest, DonorAlert, InstitutionSummary, OptimizationRunPayload, Role, TransferItem, TransferStatus, Urgency } from '../types/api'
import { minutes, parseUtc, plural } from './format'
import { LIVE_TRANSFER } from './labels'

/*
 * What is covered, what is proposed and what is missing. A transfer can serve several requests, and the
 * API does not say how many of its units go to each, so nothing here ever divides one.
 */

export const hoursLeft = (r: BloodRequest) => (parseUtc(r.required_by).getTime() - Date.now()) / 3_600_000

/** The planner leaves out a request once its deadline has passed. */
export const isOverdue = (r: BloodRequest) => hoursLeft(r) <= 0

/** Units on their way or proposed keep a request open, also after its deadline. */
export const liveFor = (r: BloodRequest, transfers: TransferItem[]) =>
  transfers.filter((t) => LIVE_TRANSFER.has(t.status) && t.request_ids.includes(r.id))

/** Filled, or given up: the deadline passed more than a day ago and nothing is coming any more. */
export const isPast = (r: BloodRequest, transfers: TransferItem[]) =>
  r.quantity_fulfilled >= r.quantity_requested || (hoursLeft(r) < -24 && liveFor(r, transfers).length === 0)

/**
 * When the units have to be there. A blood bank does not get the requests, so for it this comes from the
 * planner's note, which gives the time to spare on the planned arrival. Null when neither says.
 */
export const deadlineOf = (t: TransferItem, requests: BloodRequest[]): Date | null => {
  const known = requestsOf(t, requests).map((r) => parseUtc(r.required_by).getTime())
  if (known.length > 0) return new Date(Math.min(...known))
  const spare = /deadline margin (\d+) min/.exec(t.explanation)
  return spare && new Date(parseUtc(t.expected_arrival_at).getTime() + Number(spare[1]) * 60_000)
}

/** The API refuses to approve or send what would arrive after the deadline. */
export const isTooLate = (t: TransferItem, requests: BloodRequest[]) => {
  if (t.status !== 'RECOMMENDED' && t.status !== 'APPROVED') return false
  const deadline = deadlineOf(t, requests)
  return deadline !== null && Date.now() + t.eta_minutes * 60_000 > deadline.getTime()
}

const unitsIn = (transfers: TransferItem[]) => transfers.reduce((sum, t) => sum + t.quantity, 0)

/**
 * Units of a request that did not come in time, or no longer can. Only its own deadline counts: a shared
 * transfer can be too late for the other request while these units can still be planned again.
 */
export const lateUnits = (r: BloodRequest, transfers: TransferItem[]) => {
  const overdue = isOverdue(r)
  const live = liveFor(r, transfers)
  // Units in proposed transfers are still outstanding. Those in approved ones are not.
  const stuck = live.filter((t) => isTooLate(t, [r]) && (t.status === 'APPROVED' || !overdue))
  const inTime = live.filter((t) => !isTooLate(t, [r]) && t.request_ids.length === 1)
  const open = r.quantity_requested - r.quantity_fulfilled - unitsIn(inTime)
  return Math.max(0, Math.min(open, (overdue ? r.quantity_outstanding : 0) + unitsIn(stuck)))
}

/** Why no plan can send blood to a facility, whatever the stock. Null when it can. */
export const closedReason = (facility: InstitutionSummary | undefined) =>
  !facility ? null : facility.operating_status !== 'OPERATIONAL' ? 'is closed' : facility.licence_valid ? null : 'has no valid licence'

export interface Cover {
  /** In transfers that nobody has approved yet. */
  proposed: number
  /** The proposed transfers also serve another request, so this one may get less. */
  atMost: boolean
  /** Units that nothing covers. Null when a shared transfer makes that impossible to say. */
  missing: number | null
}

export const coverOf = (r: BloodRequest, transfers: TransferItem[], alert?: DonorAlert): Cover => {
  if (alert) return { proposed: alert.units_awaiting_approval, atMost: false, missing: alert.units_needed }
  const moves = transfers.filter((t) => t.status === 'RECOMMENDED' && t.request_ids.includes(r.id))
  const units = moves.reduce((sum, t) => sum + t.quantity, 0)
  const atMost = moves.some((t) => t.request_ids.length > 1)
  const proposed = Math.min(units, r.quantity_outstanding)
  return { proposed, atMost, missing: atMost && units > 0 ? null : r.quantity_outstanding - proposed }
}

/** The units a hospital, or the whole network, still needs. Requests whose deadline has passed are not among them. */
export const needOf = (requests: BloodRequest[], transfers: TransferItem[]) => {
  const open = requests.filter((r) => r.quantity_outstanding > 0 && !isOverdue(r))
  const ids = new Set(open.map((r) => r.id))
  const needed = open.reduce((sum, r) => sum + r.quantity_outstanding, 0)
  const proposed = transfers
    .filter((t) => t.status === 'RECOMMENDED' && t.request_ids.some((id) => ids.has(id)))
    .reduce((sum, t) => sum + t.quantity, 0)
  return { requests: open.length, needed, proposed: Math.min(proposed, needed), missing: Math.max(0, needed - proposed) }
}

export interface Coverage {
  requests: number
  asked: number
  received: number
  /** In transfers that are approved or on the way. */
  confirmed: number
  /** In transfers that nobody has approved yet. */
  proposed: number
  /** Everything else that was asked for. */
  open: number
}

/** Where the units of the open requests stand. A request whose deadline has passed is not among them. */
export const coverageOf = (requests: BloodRequest[], transfers: TransferItem[]): Coverage => {
  const listed = requests.filter((r) => !isPast(r, transfers) && !isOverdue(r))
  const asked = listed.reduce((sum, r) => sum + r.quantity_requested, 0)
  const received = listed.reduce((sum, r) => sum + Math.min(r.quantity_fulfilled, r.quantity_requested), 0)
  const { needed, proposed, missing } = needOf(listed, transfers)
  return { requests: listed.length, asked, received, confirmed: Math.max(0, asked - received - needed), proposed, open: missing }
}

/** Open requests that the newest plan has not looked at, or whose proposed transfers were all turned down. */
export const notPlanned = (requests: BloodRequest[], transfers: TransferItem[], latest: OptimizationRunPayload | null | undefined) => {
  // This method covers requests from their own shelves and does not list them.
  if (!latest || latest.strategy === 'INDEPENDENT') return []
  return requests.filter(
    (r) =>
      r.quantity_outstanding > 0 &&
      !isOverdue(r) &&
      !latest.unmet.some((u) => u.request_id === r.id) &&
      !transfers.some((t) => t.status === 'RECOMMENDED' && t.request_ids.includes(r.id)),
  )
}

/** How many transfers wait for this viewer. */
export const waitingFor = (role: Role, transfers: TransferItem[]) => {
  const count = (status: TransferItem['status']) => transfers.filter((t) => t.status === status).length
  if (role === 'HOSPITAL') return count('DISPATCHED')
  return count('RECOMMENDED') + (role === 'BLOOD_BANK' ? count('APPROVED') : 0)
}

const have = (n: number) => (n === 1 ? 'has' : 'have')
const are = (n: number) => (n === 1 ? 'is' : 'are')

/** The one sentence under the heading of the home page. It says what is waiting and what is missing. */
export const homeText = (
  role: Role,
  requests: BloodRequest[],
  transfers: TransferItem[],
  latest: OptimizationRunPayload | null | undefined,
) => {
  if (role === 'BLOOD_BANK') {
    const late = transfers.filter((t) => isTooLate(t, requests)).length
    const count = (status: TransferItem['status']) => transfers.filter((t) => t.status === status && !isTooLate(t, requests)).length
    const approve = count('RECOMMENDED')
    const send = count('APPROVED')
    const parts = [
      approve > 0 && `${plural(approve, 'transfer')} ${approve === 1 ? 'needs' : 'need'} your approval`,
      send > 0 && `${approve > 0 ? send : plural(send, 'transfer')} ${are(send)} ready to send`,
    ].filter(Boolean)
    if (parts.length + late === 0) return 'No transfer is waiting for you.'
    return [
      parts.length > 0 && `${parts.join(' and ')}.`,
      late > 0 && `${plural(late, 'transfer')} can no longer arrive in time. Reject or cancel ${late === 1 ? 'it' : 'them'}.`,
    ]
      .filter(Boolean)
      .join(' ')
  }
  const { requests: open, needed, proposed, missing } = needOf(requests, transfers)
  if (role === 'HOSPITAL') {
    const listed = requests.filter((r) => !isPast(r, transfers)).length
    const moving = transfers.filter((t) => t.status === 'DISPATCHED').reduce((sum, t) => sum + t.quantity, 0)
    return [
      listed > 0 ? `${plural(listed, 'open request')}.` : 'You have no open requests.',
      moving > 0 && `${plural(moving, 'unit')} on the way.`,
      missing > 0 && `${plural(missing, 'unit')} ${have(missing)} no source yet.`,
    ]
      .filter(Boolean)
      .join(' ')
  }
  const late = requests.filter((r) => isOverdue(r) && !isPast(r, transfers)).map((r) => lateUnits(r, transfers)).filter(Boolean)
  const missed =
    late.length > 0 &&
    `${plural(late.length, 'request')} missed ${late.length === 1 ? 'its' : 'their'} deadline, and ${plural(late.reduce((a, b) => a + b, 0), 'unit')} did not come.`
  return [needed === 0 && missed ? '' : coverText(open, needed, proposed, missing, latest), missed].filter(Boolean).join(' ')
}

const coverText = (open: number, needed: number, proposed: number, missing: number, latest: OptimizationRunPayload | null | undefined) => {
  if (needed === 0) return 'Every open request is covered.'
  if (latest === null) return `${plural(open, 'request')} ${open === 1 ? 'needs' : 'need'} ${plural(needed, 'unit')}. No plan has looked for them yet.`
  const start = `${plural(needed, 'unit')} ${are(needed)} still needed.`
  // This method covers requests from their own shelves without listing them, so nothing can be said to be missing.
  if (latest?.strategy === 'INDEPENDENT') return `${start} ${proposed} ${are(proposed)} in proposed transfers.`
  if (missing === 0) return `${start} All of them are in proposed transfers.`
  if (proposed === 0) return `${start} None of them ${have(needed)} a source yet.`
  return `${start} ${proposed} ${are(proposed)} in proposed transfers, ${missing} ${have(missing)} no source yet.`
}

export const travelText = (t: TransferItem, trafficRuns?: ReadonlySet<string>) =>
  `${minutes(t.eta_minutes)} by road (${trafficRuns?.has(t.run_id) ? 'simulated heavy traffic' : t.routing_source === 'google_live' ? 'live traffic' : 'estimated'})`

/** The other facilities that supply the same request in the same plan. */
export const coSuppliersOf = (t: TransferItem, all: TransferItem[]) =>
  all
    .filter((o) => o.id !== t.id && o.run_id === t.run_id && o.request_ids.some((id) => t.request_ids.includes(id)))
    .map((o) => o.source_id)

/** For a blood bank, which sees deadlines but not the urgency: what has to arrive first comes first. */
export const bySoonest = (a: TransferItem, b: TransferItem) =>
  (deadlineOf(a, [])?.getTime() ?? Infinity) - (deadlineOf(b, [])?.getTime() ?? Infinity) || a.expiry_margin_hours - b.expiry_margin_hours || a.id - b.id

const RANK: Record<Urgency, number> = { CRITICAL: 0, URGENT: 1, ROUTINE: 2 }

export const requestsOf = (t: TransferItem, requests: BloodRequest[]) => requests.filter((r) => t.request_ids.includes(r.id))
export const urgencyOf = (t: TransferItem, requests: BloodRequest[]): Urgency | undefined =>
  requestsOf(t, requests).map((r) => r.urgency).sort((a, b) => RANK[a] - RANK[b])[0]

export const byUrgency = (requests: BloodRequest[]) => (a: TransferItem, b: TransferItem) => {
  const rank = (t: TransferItem) => RANK[urgencyOf(t, requests) ?? 'ROUTINE']
  return rank(a) - rank(b) || a.expiry_margin_hours - b.expiry_margin_hours || a.id - b.id
}

const PAST = new Set<TransferStatus>(['RECEIVED', 'REJECTED', 'CANCELLED', 'EXPIRED'])

/** Transfers that need nobody any more, newest first. */
export const pastTransfers = (transfers: TransferItem[]) => transfers.filter((t) => PAST.has(t.status)).sort((a, b) => b.id - a.id)

export interface UnitPart {
  kind: 'received' | 'confirmed' | 'proposed' | 'open' | 'rest'
  units: number
  /** Left out where the card already says it. */
  label?: string
}

/** Where the units of one request stand, each unit counted once. */
export const partsOf = (
  r: BloodRequest,
  transfers: TransferItem[],
  alert: DonorAlert | undefined,
  /** Someone looked for stock, so units outside every transfer have no source. Otherwise that is not known yet. */
  searched: boolean,
): UnitPart[] => {
  let left = r.quantity_requested
  const take = (units: number) => {
    const taken = Math.max(0, Math.min(left, units))
    left -= taken
    return taken
  }
  const { missing, proposed, atMost } = coverOf(r, transfers, alert)
  const overdue = isOverdue(r)
  const late = lateUnits(r, transfers)
  // An approved transfer that can no longer arrive in time is among the late units.
  const stuck = liveFor(r, transfers).filter((t) => t.status === 'APPROVED' && isTooLate(t, [r])).reduce((sum, t) => sum + t.quantity, 0)
  const received = take(r.quantity_fulfilled)
  const open = take(late + (overdue || !searched ? 0 : (missing ?? 0)))
  const confirmed = take(r.quantity_requested - r.quantity_fulfilled - r.quantity_outstanding - stuck)
  const waiting = overdue ? 0 : take(proposed)
  const parts: UnitPart[] = [
    { kind: 'received', units: received },
    { kind: 'confirmed', units: confirmed, label: `${confirmed} approved or on the way` },
    { kind: 'proposed', units: waiting, label: `${atMost ? 'up to ' : ''}${waiting} waiting for approval` },
    { kind: 'open', units: open, label: `${open} ${late > 0 ? 'missing or too late' : 'without a source'}` },
    { kind: 'rest', units: left },
  ]
  return parts.filter((p) => p.units > 0)
}
