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

/** The units of a request that need nothing more, those that are too late, and the rest. Together they are what was asked for. */
const unitsOf = (r: BloodRequest, transfers: TransferItem[]) => {
  let left = r.quantity_requested
  const take = (units: number) => {
    const taken = Math.max(0, Math.min(left, units))
    left -= taken
    return taken
  }
  // An approved transfer that can no longer arrive in time is among the late units.
  const stuck = unitsIn(liveFor(r, transfers).filter((t) => t.status === 'APPROVED' && isTooLate(t, [r])))
  const received = take(r.quantity_fulfilled)
  const late = take(lateUnits(r, transfers))
  const confirmed = take(r.quantity_requested - r.quantity_fulfilled - r.quantity_outstanding - stuck)
  return { received, late, confirmed, rest: left }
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

/**
 * Whether anyone has looked for these units. A facility cannot read the plans, but it sees what they led to:
 * a transfer or a call for donors. Until then the units are not missing, only not planned yet.
 */
export const isSearched = (
  r: BloodRequest,
  transfers: TransferItem[],
  alerts: DonorAlert[],
  latest: OptimizationRunPayload | null | undefined,
) =>
  alerts.some((a) => a.request_id === r.id) ||
  !!latest?.unmet.some((u) => u.request_id === r.id) ||
  // This method covers requests from their own shelves, so older transfers say nothing about it.
  (latest?.strategy !== 'INDEPENDENT' && transfers.some((t) => t.request_ids.includes(r.id)))

export interface Coverage {
  requests: number
  asked: number
  received: number
  /** In transfers that are approved or on the way. */
  confirmed: number
  /** In transfers that nobody has approved yet. */
  proposed: number
  /** They did not come before the deadline, or no longer can. */
  late: number
  /** Someone looked for them, and they have no source. */
  open: number
  /** Nobody has looked for them yet. */
  unplanned: number
}

/** Where the units of all open requests stand, each unit counted once. */
export const coverageOf = (
  requests: BloodRequest[],
  transfers: TransferItem[],
  alerts: DonorAlert[] = [],
  latest?: OptimizationRunPayload | null,
): Coverage => {
  const total: Coverage = { requests: 0, asked: 0, received: 0, confirmed: 0, proposed: 0, late: 0, open: 0, unplanned: 0 }
  let searched = 0
  const listed = requests.filter((r) => !isPast(r, transfers))
  for (const r of listed) {
    const units = unitsOf(r, transfers)
    total.requests += 1
    total.asked += r.quantity_requested
    total.received += units.received
    total.confirmed += units.confirmed
    total.late += units.late
    if (isSearched(r, transfers, alerts, latest)) searched += units.rest
    else total.unplanned += units.rest
  }
  // A shared transfer is counted once here, so this is not the sum over the requests.
  const inTime = transfers.filter(
    (t) => t.status === 'RECOMMENDED' && requestsOf(t, listed).some((r) => !isOverdue(r) && !isTooLate(t, [r])),
  )
  const rest = searched + total.unplanned
  total.proposed = Math.min(unitsIn(inTime), rest)
  total.open = Math.max(0, searched - total.proposed)
  total.unplanned = rest - total.proposed - total.open
  return total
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
  alerts: DonorAlert[] = [],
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
  if (role === 'HOSPITAL') {
    const { requests: listed, open, unplanned } = coverageOf(requests, transfers, alerts, latest)
    const moving = unitsIn(transfers.filter((t) => t.status === 'DISPATCHED'))
    return [
      listed > 0 ? `${plural(listed, 'open request')}.` : 'You have no open requests.',
      moving > 0 && `${plural(moving, 'unit')} on the way.`,
      open > 0 && `${plural(open, 'unit')} ${have(open)} no source yet.`,
      unplanned > 0 && `${plural(unplanned, 'unit')} ${are(unplanned)} not planned yet.`,
    ]
      .filter(Boolean)
      .join(' ')
  }
  // Requests whose deadline has passed get a sentence of their own.
  const due = requests.filter((r) => !isOverdue(r))
  const late = requests.filter((r) => isOverdue(r) && !isPast(r, transfers)).map((r) => lateUnits(r, transfers)).filter(Boolean)
  const stuck = unitsIn(transfers.filter((t) => t.status === 'APPROVED' && requestsOf(t, due).some((r) => isTooLate(t, [r]))))
  const missed = [
    stuck > 0 && `${plural(stuck, 'approved unit')} can no longer arrive in time.`,
    late.length > 0 &&
      `${plural(late.length, 'request')} missed ${late.length === 1 ? 'its' : 'their'} deadline, and ${plural(late.reduce((a, b) => a + b, 0), 'unit')} did not come.`,
  ].filter(Boolean)
  const needed = due.reduce((sum, r) => sum + r.quantity_outstanding, 0)
  return [needed === 0 && missed.length > 0 ? '' : coverText(due, needed, coverageOf(due, transfers, alerts, latest), latest), ...missed].filter(Boolean).join(' ')
}

const coverText = (due: BloodRequest[], needed: number, { proposed, open, unplanned }: Coverage, latest: OptimizationRunPayload | null | undefined) => {
  if (needed === 0) return 'Every open request is covered.'
  if (latest === null) {
    const open = due.filter((r) => r.quantity_outstanding > 0).length
    return `${plural(open, 'request')} ${open === 1 ? 'needs' : 'need'} ${plural(needed, 'unit')}. No plan has looked for them yet.`
  }
  const start = `${plural(needed, 'unit')} ${are(needed)} still needed.`
  // This method covers requests from their own shelves without listing them, so nothing can be said to be missing.
  if (latest?.strategy === 'INDEPENDENT') return `${start} ${proposed} ${are(proposed)} in proposed transfers.`
  if (proposed >= needed) return `${start} All of them are in proposed transfers.`
  if (open + unplanned >= needed) return `${start} None of them ${have(needed)} a source yet.`
  const tooLate = needed - proposed - open - unplanned
  const parts = [
    proposed > 0 && `${proposed} ${are(proposed)} in proposed transfers`,
    open > 0 && `${open} ${have(open)} no source yet`,
    unplanned > 0 && `${unplanned} ${are(unplanned)} not planned yet`,
    tooLate > 0 && `${tooLate} ${are(tooLate)} proposed but would come too late`,
  ].filter(Boolean)
  return `${start} ${parts.join(', ')}.`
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
  const { missing, proposed, atMost } = coverOf(r, transfers, alert)
  const overdue = isOverdue(r)
  const { received, late, confirmed, rest } = unitsOf(r, transfers)
  const without = overdue || !searched ? 0 : Math.min(rest, missing ?? 0)
  const waiting = overdue ? 0 : Math.min(rest - without, proposed)
  const open = late + without
  const parts: UnitPart[] = [
    { kind: 'received', units: received },
    { kind: 'confirmed', units: confirmed, label: `${confirmed} approved or on the way` },
    { kind: 'proposed', units: waiting, label: `${atMost ? 'up to ' : ''}${waiting} waiting for approval` },
    { kind: 'open', units: open, label: `${open} ${late > 0 ? 'missing or too late' : 'without a source'}` },
    { kind: 'rest', units: rest - without - waiting },
  ]
  return parts.filter((p) => p.units > 0)
}
