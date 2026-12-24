import type {
  ActorContext,
  AuditLogEntry,
  BenchmarkResponse,
  BenchmarkScenario,
  BloodGroup,
  BloodRequest,
  CompatMode,
  ComponentType,
  DashboardData,
  DisruptionResponse,
  DonorAlert,
  ForecastResponse,
  HealthResponse,
  InstitutionDetail,
  InstitutionSummary,
  InventoryBatch,
  InventoryFeedResult,
  NetworkSettings,
  LedgerResponse,
  OptimizationHistoryItem,
  OptimizationRunPayload,
  RisksResponse,
  ScreeningStatus,
  Settlement,
  SosPlan,
  Strategy,
  TransferItem,
  TwinResponse,
  TwinScenario,
  Urgency,
} from '../types/api'

const API_BASE = import.meta.env.VITE_API_BASE_URL ?? ''

export class ApiError extends Error {
  status: number
  code: string

  constructor(status: number, code: string, message: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

async function request<T>(
  path: string,
  actor: ActorContext,
  options: RequestInit = {},
): Promise<T> {
  const headers = new Headers(options.headers)
  headers.set('X-Role', actor.role)
  headers.set('X-Institution-Id', String(actor.institutionId))
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
  })

  if (!res.ok) {
    let code = 'http_error'
    let message = `Request failed (${res.status})`
    try {
      const json = await res.json()
      if (json?.error) {
        code = json.error.code ?? code
        message = json.error.message ?? message
      } else if (json?.detail) {
        message = typeof json.detail === 'string' ? json.detail : JSON.stringify(json.detail)
      }
    } catch {
      // ignore non-json error body
    }
    throw new ApiError(res.status, code, message)
  }

  return res.json() as Promise<T>
}

export const api = {
  health(actor: ActorContext) {
    return request<HealthResponse>('/api/health', actor)
  },

  resetDemo(actor: ActorContext, seed = 42) {
    return request<Record<string, unknown>>('/api/demo/reset', actor, {
      method: 'POST',
      body: JSON.stringify({ seed }),
    })
  },

  dashboard(actor: ActorContext) {
    return request<DashboardData>('/api/dashboard', actor)
  },

  institutions(actor: ActorContext) {
    return request<InstitutionSummary[]>('/api/institutions', actor)
  },

  institutionDetail(actor: ActorContext, id: number) {
    return request<InstitutionDetail>(`/api/institutions/${id}`, actor)
  },

  inventory(
    actor: ActorContext,
    filters?: {
      institution_id?: number
      component?: ComponentType
      blood_group?: BloodGroup
      screening_status?: ScreeningStatus
      expiring_within_hours?: number
    },
  ) {
    const params = new URLSearchParams()
    if (filters?.institution_id !== undefined) params.set('institution_id', String(filters.institution_id))
    if (filters?.component) params.set('component', filters.component)
    if (filters?.blood_group) params.set('blood_group', filters.blood_group)
    if (filters?.screening_status) params.set('screening_status', filters.screening_status)
    if (filters?.expiring_within_hours !== undefined) {
      params.set('expiring_within_hours', String(filters.expiring_within_hours))
    }
    const qs = params.toString()
    return request<InventoryBatch[]>(`/api/inventory${qs ? `?${qs}` : ''}`, actor)
  },

  createInventory(
    actor: ActorContext,
    payload: {
      institution_id: number
      component: ComponentType
      blood_group: BloodGroup
      quantity: number
      expires_at?: string
      screening_status?: ScreeningStatus
    },
  ) {
    return request<InventoryBatch>('/api/inventory', actor, {
      method: 'POST',
      body: JSON.stringify(payload),
    })
  },

  patchInventory(
    actor: ActorContext,
    batchId: number,
    payload: { quantity_available?: number; screening_status?: ScreeningStatus },
  ) {
    return request<InventoryBatch>(`/api/inventory/${batchId}`, actor, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    })
  },

  requests(actor: ActorContext, filters?: { urgency?: Urgency; status?: string }) {
    const params = new URLSearchParams()
    if (filters?.urgency) params.set('urgency', filters.urgency)
    if (filters?.status) params.set('status', filters.status)
    const qs = params.toString()
    return request<BloodRequest[]>(`/api/requests${qs ? `?${qs}` : ''}`, actor)
  },

  createRequest(
    actor: ActorContext,
    payload: {
      institution_id: number
      component: ComponentType
      blood_group: BloodGroup
      quantity: number
      urgency: Urgency
      required_by: string
      is_sos: boolean
      required_phenotype_tags: string[]
    },
  ) {
    return request<BloodRequest | { request: BloodRequest; run: OptimizationRunPayload | SosPlan | null }>(
      '/api/requests',
      actor,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    )
  },

  runOptimization(
    actor: ActorContext,
    payload: {
      strategy: Strategy
      compat_mode: CompatMode
      time_budget_s: number
      use_forecast?: boolean
    },
  ) {
    return request<OptimizationRunPayload>('/api/optimization/run', actor, {
      method: 'POST',
      body: JSON.stringify(payload),
    })
  },

  optimizationHistory(actor: ActorContext, limit = 10) {
    return request<OptimizationHistoryItem[]>(`/api/optimization?limit=${limit}`, actor)
  },

  latestOptimization(actor: ActorContext) {
    return request<OptimizationRunPayload>('/api/optimization/latest', actor)
  },

  getOptimizationRun(actor: ActorContext, runId: string) {
    return request<OptimizationRunPayload>(`/api/optimization/${encodeURIComponent(runId)}`, actor)
  },

  transfers(actor: ActorContext, status?: string) {
    const qs = status ? `?status=${encodeURIComponent(status)}` : ''
    return request<TransferItem[]>(`/api/transfers${qs}`, actor)
  },

  approveTransfer(actor: ActorContext, transferId: number, settlement: Settlement) {
    return request<TransferItem>(`/api/transfers/${transferId}/approve`, actor, {
      method: 'POST',
      body: JSON.stringify({ settlement }),
    })
  },

  rejectTransfer(actor: ActorContext, transferId: number, reason?: string) {
    return request<TransferItem>(`/api/transfers/${transferId}/reject`, actor, {
      method: 'POST',
      body: JSON.stringify({ reason: reason || null }),
    })
  },

  cancelTransfer(actor: ActorContext, transferId: number, reason?: string) {
    return request<TransferItem>(`/api/transfers/${transferId}/cancel`, actor, {
      method: 'POST',
      body: JSON.stringify({ reason: reason || null }),
    })
  },

  dispatchTransfer(
    actor: ActorContext,
    transferId: number,
    checklist: { cold_chain_ok: boolean; packaging_ok: boolean; documents_ok: boolean },
  ) {
    return request<TransferItem>(`/api/transfers/${transferId}/dispatch`, actor, {
      method: 'POST',
      body: JSON.stringify({ checklist }),
    })
  },

  receiveTransfer(
    actor: ActorContext,
    transferId: number,
    checklist: { visual_inspection_ok: boolean; temp_ok: boolean; documents_ok: boolean },
  ) {
    return request<TransferItem>(`/api/transfers/${transferId}/receive`, actor, {
      method: 'POST',
      body: JSON.stringify({ checklist }),
    })
  },

  ledger(actor: ActorContext) {
    return request<LedgerResponse>('/api/ledger', actor)
  },

  auditLogs(actor: ActorContext, limit = 50) {
    return request<AuditLogEntry[]>(`/api/audit-logs?limit=${limit}`, actor)
  },

  risks(actor: ActorContext, horizonHours = 72) {
    return request<RisksResponse>(`/api/risks?horizon_hours=${horizonHours}`, actor)
  },

  runDisruption(
    actor: ActorContext,
    payload: {
      type: 'BANK_DOWN' | 'TRAFFIC' | 'ROUTE_BLOCKED'
      institution_id?: number
      from_id?: number
      to_id?: number
      traffic_multiplier?: number
    },
  ) {
    return request<DisruptionResponse>('/api/disruptions', actor, {
      method: 'POST',
      body: JSON.stringify(payload),
    })
  },

  runBenchmark(
    actor: ActorContext,
    payload: {
      scenario: BenchmarkScenario
      seeds: number
      compat_mode: CompatMode
      horizon_hours: number
    },
  ) {
    return request<BenchmarkResponse>('/api/benchmark/run', actor, {
      method: 'POST',
      body: JSON.stringify(payload),
    })
  },

  async downloadBenchmarkCsv(actor: ActorContext, benchmarkId: string) {
    const res = await fetch(`${API_BASE}/api/benchmark/${encodeURIComponent(benchmarkId)}/csv`, {
      headers: {
        'X-Role': actor.role,
        'X-Institution-Id': String(actor.institutionId),
      },
    })
    if (!res.ok) {
      throw new ApiError(res.status, 'csv_download_failed', `Failed to download CSV (${res.status})`)
    }
    return res.text()
  },

  donorAlerts(actor: ActorContext, status = 'OPEN') {
    return request<DonorAlert[]>(`/api/donor-alerts?status=${encodeURIComponent(status)}`, actor)
  },

  updateDonorAlert(actor: ActorContext, alertId: number, status: 'RESOLVED' | 'CANCELLED') {
    return request<DonorAlert>(`/api/donor-alerts/${alertId}/status`, actor, {
      method: 'POST',
      body: JSON.stringify({ status }),
    })
  },

  networkSettings(actor: ActorContext) {
    return request<NetworkSettings>('/api/network/settings', actor)
  },

  updateNetworkSettings(actor: ActorContext, payload: Partial<Omit<NetworkSettings, 'storage_backend'>>) {
    return request<NetworkSettings>('/api/network/settings', actor, {
      method: 'PUT',
      body: JSON.stringify(payload),
    })
  },

  forecast(
    actor: ActorContext,
    params: { component: ComponentType; blood_group: BloodGroup; institution_id?: number | null; horizon_days?: number },
  ) {
    const qs = new URLSearchParams({
      component: params.component,
      blood_group: params.blood_group,
      horizon_days: String(params.horizon_days ?? 7),
    })
    if (params.institution_id != null) qs.set('institution_id', String(params.institution_id))
    return request<ForecastResponse>(`/api/forecast?${qs.toString()}`, actor)
  },

  runTwin(
    actor: ActorContext,
    payload: { scenario: TwinScenario; seeds: number; horizon_hours: number; replan_hours: number; compat_mode: CompatMode },
  ) {
    return request<TwinResponse>('/api/simulation/twin', actor, {
      method: 'POST',
      body: JSON.stringify(payload),
    })
  },

  inventoryFeed(actor: ActorContext, payload: { institution_id: number; csv: string }) {
    return request<InventoryFeedResult>('/api/connectors/inventory-feed', actor, {
      method: 'POST',
      body: JSON.stringify(payload),
    })
  },
}
