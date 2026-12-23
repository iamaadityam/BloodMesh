import type { TooltipProps } from 'recharts'

/** Tooltip shared by every chart: ink border, text in ink, colour only in the swatch. */
export function ChartTip({ active, payload, label, title, format }: TooltipProps<number, string> & { title?: (label: string) => string; format?: (value: number, name: string) => string }) {
  if (!active || !payload?.length) return null
  return (
    <div className="bm-chart-tip">
      <strong>{title ? title(String(label)) : label}</strong>
      {payload.map((p) => (
        <div key={String(p.dataKey)}>
          <span className="bm-swatch" style={{ background: p.color ?? p.stroke ?? p.fill }} />
          {p.name}
          <b>{format ? format(Number(p.value), String(p.name)) : p.value}</b>
        </div>
      ))}
    </div>
  )
}
