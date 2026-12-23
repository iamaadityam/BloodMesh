/**
 * Chart colours. The order of `SERIES` was validated for colour-blind separation on white;
 * keep it, and never use the status red, amber or green for a data series.
 */
export const SERIES = ['#1b64be', '#e8702a', '#00a888', '#d99a00', '#c2558a'] as const
export const CHART_INK = '#0b1f3a'
export const CHART_MUTED = '#5b6b80'
export const CHART_GRID = '#e4e8ee'

/** One colour per strategy, everywhere in the app. */
export const STRATEGY_COLOR: Record<string, string> = {
  BLOODMESH: SERIES[0],
  NEAREST_FIRST: SERIES[1],
  INDEPENDENT: SERIES[2],
  FEFO_ONLY: SERIES[3],
}

export const AXIS = {
  tick: { fontSize: 12, fill: CHART_MUTED },
  tickLine: false,
  axisLine: { stroke: CHART_GRID },
} as const
