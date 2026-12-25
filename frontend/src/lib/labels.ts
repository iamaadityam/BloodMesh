import type {
  BloodGroup,
  CompatMode,
  ComponentType,
  ScreeningStatus,
  Strategy,
  TransferStatus,
  Urgency,
} from '../types/api'

export type Tone = 'critical' | 'warn' | 'ok' | 'info' | 'neutral' | 'ink'

export const BLOOD_GROUPS: BloodGroup[] = ['O-', 'O+', 'A-', 'A+', 'B-', 'B+', 'AB-', 'AB+']
export const COMPONENTS: ComponentType[] = ['RBC', 'PLATELETS', 'PLASMA', 'CRYO']
/** The components that the API forecasts. */
export const FORECAST_COMPONENTS: ComponentType[] = ['RBC', 'PLATELETS']
export const URGENCIES: Urgency[] = ['CRITICAL', 'URGENT', 'ROUTINE']
export const SCREENING_STATUSES: ScreeningStatus[] = ['CLEARED', 'TESTING', 'QUARANTINED', 'REACTIVE']

export const COMPONENT_LABEL: Record<ComponentType, string> = {
  RBC: 'Red cells',
  PLATELETS: 'Platelets',
  PLASMA: 'Plasma',
  CRYO: 'Cryo',
}

/** "O negative (O−)": in full where staff choose or confirm a group, because O− and O+ look alike in a list. */
export const groupName = (group: BloodGroup) =>
  `${group.slice(0, -1)} ${group.endsWith('-') ? 'negative' : 'positive'} (${group.replace('-', '−')})`

/** "2 units of B+ platelets", for use inside a sentence. */
export const bloodText = (units: number, group: BloodGroup, component: ComponentType) =>
  `${units} ${units === 1 ? 'unit' : 'units'} of ${group.replace('-', '−')} ${(COMPONENT_LABEL[component] ?? component).toLowerCase()}`

export const URGENCY_LABEL: Record<Urgency, string> = {
  CRITICAL: 'Critical',
  URGENT: 'Urgent',
  ROUTINE: 'Routine',
}

export const URGENCY_TONE: Record<Urgency, Tone> = {
  CRITICAL: 'critical',
  URGENT: 'warn',
  ROUTINE: 'neutral',
}

export const SCREENING_LABEL: Record<ScreeningStatus, string> = {
  CLEARED: 'Cleared for use',
  TESTING: 'In testing',
  QUARANTINED: 'Quarantined',
  REACTIVE: 'Reactive',
}

export const SCREENING_TONE: Record<ScreeningStatus, Tone> = {
  CLEARED: 'ok',
  TESTING: 'warn',
  QUARANTINED: 'warn',
  REACTIVE: 'critical',
}

/** Transfers that still need someone to act: approve, send or receive. */
export const LIVE_TRANSFER: ReadonlySet<TransferStatus> = new Set<TransferStatus>(['RECOMMENDED', 'APPROVED', 'DISPATCHED'])

export const TRANSFER_LABEL: Record<TransferStatus, string> = {
  RECOMMENDED: 'Needs approval',
  APPROVED: 'Approved',
  DISPATCHED: 'On the way',
  RECEIVED: 'Received',
  REJECTED: 'Rejected',
  CANCELLED: 'Cancelled',
  // Set only when a newer plan replaces a transfer that nobody had approved. The blood itself is fine.
  EXPIRED: 'Replaced',
}

export const TRANSFER_TONE: Record<TransferStatus, Tone> = {
  RECOMMENDED: 'warn',
  APPROVED: 'info',
  DISPATCHED: 'info',
  RECEIVED: 'ok',
  REJECTED: 'neutral',
  CANCELLED: 'neutral',
  EXPIRED: 'neutral',
}

export const FACILITY_LABEL: Record<string, string> = {
  SURPLUS: 'Stock to share',
  BALANCED: 'Balanced',
  AT_RISK: 'Needs attention',
  SHORTAGE: 'Shortage',
  UNAVAILABLE: 'Unavailable',
}

export const FACILITY_TONE: Record<string, Tone> = {
  SURPLUS: 'ok',
  BALANCED: 'neutral',
  AT_RISK: 'warn',
  SHORTAGE: 'critical',
  UNAVAILABLE: 'neutral',
}

/** Special typing a patient needs beyond the blood group. Only batches with the same tag can be matched. */
const PHENOTYPE_LABEL: Record<string, string> = {
  KELL_NEG: 'Kell negative',
  BOMBAY: 'Bombay phenotype',
}

export const phenotypes = (tags: string[]) => tags.map((t) => PHENOTYPE_LABEL[t] ?? codeLabel(t)).join(', ')

export const facilityType = (type: string) => (type === 'BLOOD_BANK' ? 'Blood bank' : 'Hospital')

export const STRATEGY_LABEL: Record<Strategy, string> = {
  MIN_COST_FLOW: 'Min-cost max-flow (network-wide)',
  BLOODMESH: 'CP-SAT lexicographic (network-wide)',
  NEAREST_FIRST: 'Closest facility first',
  FEFO_ONLY: 'Soonest expiry first',
  INDEPENDENT: 'Keep facilities separate',
}

export const STRATEGY_SHORT: Record<Strategy, string> = {
  MIN_COST_FLOW: 'Min-cost flow',
  BLOODMESH: 'CP-SAT',
  NEAREST_FIRST: 'Closest first',
  FEFO_ONLY: 'Soonest expiry',
  INDEPENDENT: 'No sharing',
}

export const COMPAT_LABEL: Record<CompatMode, string> = {
  COMPATIBLE: 'Compatible blood groups',
  STRICT: 'Exact blood group only',
}

/**
 * Feasibility checks from backend/app/optimization/feasibility.py. `passed` names the rule when it
 * holds; `failed` explains why a source was ruled out (the API sends the first failing check).
 */
const CHECKS: Record<string, { passed: string; failed: string }> = {
  screening_cleared: { passed: 'Screening cleared', failed: 'Stock not cleared by screening' },
  batch_unexpired: { passed: 'Batch in date', failed: 'Batch has expired' },
  source_operational_licensed: {
    passed: 'Source open, licensed, transport ready',
    failed: 'Facility closed, unlicensed or without transport',
  },
  destination_operational_licensed_transport: {
    passed: 'Destination open, licensed, transport ready',
    failed: 'Destination closed, unlicensed or without transport',
  },
  component_match: { passed: 'Component matches', failed: 'Does not hold this component' },
  group_compatible: { passed: 'Blood group compatible', failed: 'Blood group not compatible' },
  phenotype_tags: { passed: 'Phenotype requirements met', failed: 'Phenotype requirement not met' },
  route_allowed: { passed: 'Route open', failed: 'Route blocked' },
  transit_limit: { passed: 'Within transit time limit', failed: 'Journey exceeds the transit limit' },
  deadline: { passed: 'Arrives before the deadline', failed: 'Would arrive after the deadline' },
  expiry_through_transit_buffer: {
    passed: 'In date through transit and receipt',
    failed: 'Would expire in transit or at receipt',
  },
  positive_available_stock: { passed: 'Units available', failed: 'No units available' },
  source_reserve: { passed: 'Source keeps its reserve', failed: 'Would break the source reserve' },
  near_expiry_consumption: {
    passed: 'Not close to expiry, or likely to be used in time',
    failed: 'Unlikely to be used before it expires',
  },
}

const sentence = (code: string) => {
  const text = code.replace(/_/g, ' ').trim().toLowerCase()
  return text.charAt(0).toUpperCase() + text.slice(1)
}

export const checkLabel = (name: string, passed: boolean) => {
  const known = CHECKS[name]
  if (known) return passed ? known.passed : known.failed
  return `${sentence(name)}${passed ? '' : ' (failed)'}`
}

/** Checks that hold for a facility or its route, so one failure rules out everything it has. */
const FACILITY_CHECKS = new Set([
  'source_operational_licensed',
  'destination_operational_licensed_transport',
  'route_allowed',
  'transit_limit',
])

/** Reasons that need their own words when they are about a facility and not about a batch. */
const REJECTION_TEXT: Record<string, string> = {
  'Eligible candidate not selected by the strategy': 'Eligible, but not chosen for this request',
  // A transfer can serve several requests, each with its own deadline.
  deadline: 'Would arrive too late for at least one request',
}

/**
 * Why a facility was not used. The API keeps one reason for each facility, from the last batch it
 * checked there, so a reason about a batch must not read as if it described the whole facility.
 */
export const rejectionLabel = (reason: string) => {
  if (REJECTION_TEXT[reason]) return REJECTION_TEXT[reason]
  const text = reason === 'no allocatable stock' ? 'No units it could send' : CHECKS[reason]?.failed
  if (!text) return /^[a-z_]+$/i.test(reason) ? sentence(reason) : reason
  return FACILITY_CHECKS.has(reason) ? text : `At least one batch ruled out: ${text.charAt(0).toLowerCase()}${text.slice(1)}`
}

/** The planner sends one of these sentences for every request it leaves short, whatever the strategy. */
export const unmetReason = (reason: string) =>
  ({
    'No eligible feasible supply for remaining demand': 'This plan found no stock it could send for these units.',
    'The deadline has passed': 'The deadline has passed. If the units are still needed, create a new request.',
  })[reason] ?? reason

export const codeLabel = sentence

/** Why the API refused to approve or send a transfer, from backend/app/services/workflow.py. */
const REFUSALS: Array<[string, string]> = [
  ['Batch stock, expiry, or screening changed', 'its stock, expiry or release status has changed.'],
  ['Reserved batch has changed', 'its stock, expiry or release status has changed.'],
  ['The batch now has a different component or blood group', 'the batch now has a different component or blood group.'],
  ['Request or phenotype eligibility changed', 'the units no longer have the typing that the request needs.'],
  ['Blood-group compatibility changed', 'the blood groups no longer match.'],
  ['Route, deadline, or expiry constraint changed', 'it would arrive too late, or too close to expiry.'],
  ['Request demand is already allocated', 'other transfers already cover this request.'],
  ['Source reserve would be breached', 'it would use units that the sender keeps in reserve.'],
]

/** Refusals that need a sentence of their own. Each comes with the page loaded again. */
const MOVED_ON: Array<[string, string]> = [
  ['Only recommended transfers can be', 'Someone has already decided on this transfer, or a newer plan replaced it.'],
  ['Transfer cannot be changed from its current state', 'Someone has already decided on this transfer, or a newer plan replaced it.'],
  ['A dispatched transfer cannot be', 'This transfer has already been sent, so it can no longer be stopped here. Contact the receiving facility.'],
  ['Transfer must be approved before dispatch', 'This transfer is no longer waiting to be sent.'],
  ['Transfer must be dispatched before receipt', 'This transfer is no longer on its way.'],
  ['The record changed', 'Someone else changed this at the same time. The page now shows the latest. Check it, then try again.'],
  ['available plus reserved cannot exceed total', 'This is more than the batch holds, counting the units reserved for approved transfers. Enter fewer units.'],
]

/** A refusal in words that staff can act on. Messages without a translation are shown as they are. */
export const refusalText = (message: string) => {
  const moved = MOVED_ON.find(([start]) => message.startsWith(start))
  if (moved) return moved[1]
  const known = REFUSALS.find(([start]) => message.startsWith(start))
  if (!known) return message
  const cancel = message.includes('Cancel this transfer')
  return `This transfer cannot go ahead: ${known[1]} ${cancel ? 'Cancel it, so that' : 'If the units are still needed,'} the network admin ${cancel ? 'can' : 'has to'} find a new plan.`
}

/**
 * The label colours that India's Drugs Rules (Schedule F, Part XII-B) set for blood bags:
 * O blue, A yellow, B pink and AB white.
 */
const ABO_CLASS: Record<string, string> = { O: 'is-o', A: 'is-a', B: 'is-b', AB: 'is-ab' }

export const aboClass = (group: BloodGroup) => ABO_CLASS[group.slice(0, -1)] ?? ''
