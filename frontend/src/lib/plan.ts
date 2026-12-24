import type { CompatMode, Strategy } from '../types/api'

export interface PlanOptions {
  strategy: Strategy
  compat_mode: CompatMode
  time_budget_s: number
}

export const DEFAULT_OPTIONS: PlanOptions = { strategy: 'MIN_COST_FLOW', compat_mode: 'COMPATIBLE', time_budget_s: 2 }
