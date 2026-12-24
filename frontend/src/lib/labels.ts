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
export const URGENCIES: Urgency[] = ['CRITICAL', 'URGENT', 'ROUTINE']
export const SCREENING_STATUSES: ScreeningStatus[] = ['CLEARED', 'TESTING', 'QUARANTINED', 'REACTIVE']

export const COMPONENT_LABEL: Record<ComponentType, string> = {
  RBC: 'Red cells',
  PLATELETS: 'Platelets',
  PLASMA: 'Plasma',
  CRYO: 'Cryo',
}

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
