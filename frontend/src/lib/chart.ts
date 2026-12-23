import type { ComponentType } from '../types/api'

/**
 * Chart colours. The order of `SERIES` was validated for colour-blind separation on white;
 * keep it, and never use the status red, amber or green for a data series.
 */
export const SERIES = ['#1b64be', '#e8702a', '#00a888', '#d99a00', '#c2558a'] as const
export const CHART_INK = '#0b1f3a'
export const CHART_MUTED = '#5b6b80'
export const CHART_GRID = '#e4e8ee'
export const CHART_QUIET = '#b9c3d0'
export const CHART_CRITICAL = '#d62839'

export const COMPONENT_COLOR: Record<ComponentType, string> = {
  RBC: SERIES[0],
  PLATELETS: SERIES[1],
  CRYO: SERIES[2],
  PLASMA: SERIES[3],
}

/** One colour per strategy, everywhere in the app. */
export const STRATEGY_COLOR: Record<string, string> = {
  MIN_COST_FLOW: SERIES[0],
  NEAREST_FIRST: SERIES[1],
  INDEPENDENT: SERIES[2],
  FEFO_ONLY: SERIES[3],
  BLOODMESH: SERIES[4],
}

export const AXIS = {
  tick: { fontSize: 12, fill: CHART_MUTED },
  tickLine: false,
  axisLine: { stroke: CHART_GRID },
} as const
