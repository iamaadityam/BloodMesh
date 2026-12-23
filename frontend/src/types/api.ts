export type Role = 'NETWORK_ADMIN' | 'BLOOD_BANK' | 'HOSPITAL'

export type ComponentType = 'RBC' | 'PLATELETS' | 'PLASMA' | 'CRYO'
export type BloodGroup = 'A+' | 'A-' | 'B+' | 'B-' | 'AB+' | 'AB-' | 'O+' | 'O-'
export type Urgency = 'ROUTINE' | 'URGENT' | 'CRITICAL'
export type ScreeningStatus = 'CLEARED' | 'TESTING' | 'QUARANTINED' | 'REACTIVE'
export type CompatMode = 'STRICT' | 'COMPATIBLE'
export type Strategy = 'BLOODMESH' | 'NEAREST_FIRST' | 'FEFO_ONLY' | 'INDEPENDENT'
export type TransferStatus =
  | 'RECOMMENDED'
  | 'APPROVED'
  | 'DISPATCHED'
  | 'RECEIVED'
  | 'REJECTED'
  | 'CANCELLED'
  | 'EXPIRED'
export type Settlement = 'FEE' | 'CREDIT'
export type BenchmarkScenario =
  | 'NORMAL'
  | 'MULTI_EMERGENCY'
  | 'DEMAND_SPIKE'
  | 'MASS_EXPIRY'
  | 'BANK_SHUTDOWN'
  | 'TRAFFIC_CONGESTION'
  | 'ALL'

export interface ActorContext {
  role: Role
  institutionId: number
}

export interface HealthResponse {
  status: string
  routing_source: string
  demo_mode: boolean
}

export interface DashboardAlert {
  severity: 'CRITICAL' | 'WARNING' | 'INFO'
  text: string
}

export interface UnitsByGroup {
  blood_group: BloodGroup
  component: ComponentType
  units: number
}

export interface DashboardData {
  total_units: number
  transferable_units: number
  near_expiry_units: number
  unmet_units: number
  critical_open_requests: number
  pending_transfers: number
  units_by_group: UnitsByGroup[]
  alerts: DashboardAlert[]
}

export interface InstitutionSummary {
  id: number
  name: string
  type: 'HOSPITAL' | 'BLOOD_BANK' | string
  lat: number
  lng: number
  operating_status: string
  licence_valid: boolean
  status_summary: 'UNAVAILABLE' | 'SHORTAGE' | 'SURPLUS' | 'BALANCED' | 'AT_RISK'
  total_units: number
  transferable_units: number
  open_demand_units: number
}

export interface InventoryBatch {
  id: number
  institution_id: number
  component: ComponentType
  blood_group: BloodGroup
  phenotype_tags: string[]
  quantity_total: number
  quantity_available: number
  quantity_reserved: number
  screening_status: ScreeningStatus
  collected_at: string
  expires_at: string
  hours_to_expiry: number
  at_risk: boolean
}

export interface BloodRequest {
  id: number
  institution_id: number
  component: ComponentType
  blood_group: BloodGroup
  required_phenotype_tags: string[]
  quantity_requested: number
  quantity_fulfilled: number
  quantity_outstanding: number
  urgency: Urgency
  required_by: string
  status: string
  is_sos: boolean
}

export interface ReservePolicy {
  institution_id: number
  component: ComponentType
  blood_group: BloodGroup
  minimum_reserve: number
  safety_buffer: number
}

export interface InstitutionDetail {
  id: number
  name: string
  type: string
  lat: number
  lng: number
  operating_status: string
  licence_valid: boolean
  transport_available: boolean
  data_label: string
  inventory: InventoryBatch[]
  requests: BloodRequest[]
  reserves: ReservePolicy[]
}

export interface TransferCheck {
  name: string
  passed: boolean
  detail?: string
}

export interface AlternativeRejected {
  source_id: number
  reason: string
}

export interface TransferItem {
  id: number
  run_id: string
  status: TransferStatus
  source_id: number
  destination_id: number
  component: ComponentType
  blood_group: BloodGroup
  quantity: number
  batch_ids: number[]
  request_ids: number[]
  distance_km: number
  eta_minutes: number
  planned_dispatch_at: string
  expected_arrival_at: string
  expiry_margin_hours: number
  transport_cost_inr: number
  processing_fee_inr: number
  settlement: Settlement | null
  substitution: boolean
  requires_clinical_approval: boolean
  explanation: string
  checks: TransferCheck[]
  alternatives_rejected: AlternativeRejected[]
}

export interface UrgencyTotals {
  requested: number
  fulfilled: number
}

export interface OptimizationTotals {
  requested: number
  fulfilled: number
  unmet: number
  by_urgency: Record<Urgency, UrgencyTotals>
}

export interface UnmetItem {
  request_id: number
  institution_id?: number
  component?: ComponentType
  blood_group?: BloodGroup
  unmet_units?: number
  quantity?: number
  reason?: string
}

export interface OptimizationRunPayload {
  id: string
  strategy: Strategy
  compat_mode: CompatMode
  solver_status: string
  runtime_ms: number
  input_snapshot_version: string
  routing_source: string
  totals: OptimizationTotals
  transfers: TransferItem[]
  unmet: UnmetItem[]
}

/**
 * A plan as the current viewer knows it. A hospital's SOS request returns only the id and that
 * hospital's transfers, because the network totals are for the network admin.
 */
export type PlanView = Pick<OptimizationRunPayload, 'id' | 'transfers'> & Partial<OptimizationRunPayload>

export interface OptimizationHistoryItem {
  id: string
  created_at: string
  strategy: Strategy
  compat_mode: CompatMode
  solver_status: string
  runtime_ms: number
  totals: OptimizationTotals
}

export interface LedgerPair {
  from_id: number
  to_id: number
  component: ComponentType
  units_owed_to_from: number
  fees_inr: number
}

export interface LedgerResponse {
  pairs: LedgerPair[]
  total_fees_inr: number
}

export interface AuditLogEntry {
  id: number
  actor_role: string
  institution_id: number | null
  action: string
  entity_type: string
  entity_id: string
  timestamp: string
  metadata: Record<string, unknown> | null
}

export interface ExpiringRiskItem {
  batch_id: number
  institution_id: number
  component: ComponentType
  blood_group: BloodGroup
  units: number
  hours_to_expiry: number
}

export interface ProjectedShortageItem {
  institution_id: number
  component: ComponentType
  blood_group: BloodGroup
  projected_gap_units: number
  horizon_hours: number
}

export interface RisksResponse {
  expiring: ExpiringRiskItem[]
  projected_shortages: ProjectedShortageItem[]
}

export interface DisruptionResponse {
  before_run_id: string | null
  after_run: OptimizationRunPayload
  diff: {
    added: TransferItem[]
    removed: TransferItem[]
    changed: Array<{ before: TransferItem; after: TransferItem }>
    summary: string
  }
}

export interface MetricStats {
  mean: number
  min: number
  max: number
}

export interface BenchmarkStrategyResult {
  strategy: Strategy
  metrics: Record<string, MetricStats>
}

export interface BenchmarkScenarioResult {
  scenario: BenchmarkScenario
  strategies: BenchmarkStrategyResult[]
  improvement_vs_nearest_first: Record<
    string,
    { pct: number | null; direction: 'better' | 'worse' | 'equal' }
  >
}

export interface BenchmarkResponse {
  id: string
  label: string
  seeds: number
  scenarios: BenchmarkScenarioResult[]
  notes: string[]
}
