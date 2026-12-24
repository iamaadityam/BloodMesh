export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`

export const inr = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`

/** API timestamps without an offset are UTC. */
export const parseUtc = (iso: string) => new Date(/(Z|[+-]\d\d:?\d\d)$/.test(iso) ? iso : `${iso}Z`)

export const shortDate = (iso: string) =>
  parseUtc(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })

export const dateTime = (iso: string, seconds = false) =>
  parseUtc(iso).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: seconds ? '2-digit' : undefined,
  })

export const minutes = (m: number) => {
  const total = Math.round(m)
  return total < 90 ? `${total} min` : `${Math.floor(total / 60)} h ${total % 60} min`
}

/** Compact remaining time: hours while it is urgent, days once it is not. */
export const remaining = (hours: number) =>
  hours < 48 ? `${hours.toFixed(1)} h` : `${(hours / 24).toFixed(hours < 240 ? 1 : 0)} days`

/** "today 18:40", "tomorrow 14:55" or "Dec 26, 14:00": a deadline as staff would say it. */
export const byWhen = (date: Date) => {
  const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toDateString()
  const time = date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
  if (date.toDateString() === day(0)) return `today ${time}`
  if (date.toDateString() === day(1)) return `tomorrow ${time}`
  return `${date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}, ${time}`
}
