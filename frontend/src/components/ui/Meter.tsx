/** A thin progress bar. `label` is its accessible name. */
export function Meter({ value, max, label, tone }: { value: number; max: number; label: string; tone?: 'critical' | 'warn' | 'ok' }) {
  const pct = max > 0 ? Math.min(100, Math.max(0, (value / max) * 100)) : 0
  return (
    <span className={`bm-meter ${tone ? `is-${tone}` : ''}`} role="img" aria-label={`${label}: ${value} of ${max}`}>
      <span style={{ width: `${pct}%` }} />
    </span>
  )
}
