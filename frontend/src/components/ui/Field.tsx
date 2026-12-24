import type { ComponentProps, ReactNode } from 'react'

/**
 * Label above a control. Pass the control's id as `htmlFor`. A hint gets the id `<htmlFor>-hint` and an
 * error `<htmlFor>-error`, for the control's aria-describedby.
 */
export function Field({ label, htmlFor, hint, error, className = '', children }: { label: string; htmlFor: string; hint?: ReactNode; error?: string | false; className?: string; children: ReactNode }) {
  return (
    <div className={`bm-field ${className}`}>
      <label htmlFor={htmlFor}>{label}</label>
      {children}
      {error && <span id={`${htmlFor}-error`} className="bm-field-error">{error}</span>}
      {hint && <span id={`${htmlFor}-hint`} className="bm-field-hint">{hint}</span>}
    </div>
  )
}

type Option = { value: string | number; label: string }

interface SelectProps extends Omit<ComponentProps<'select'>, 'onChange'> {
  options: Option[]
  onValue: (value: string) => void
  /** Size to the content instead of filling the row. */
  auto?: boolean
}

export function Select({ options, onValue, auto, className = '', ...rest }: SelectProps) {
  return (
    <select className={`bm-select ${auto ? 'bm-select-auto' : ''} ${className}`} onChange={(e) => onValue(e.target.value)} {...rest}>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  )
}

/** A short row of mutually exclusive choices, each optionally with a count. */
export function Segments<T extends string | number>({ label, options, value, onValue }: { label: string; options: Array<{ value: T; label: string; count?: number }>; value: T | null; onValue: (value: T) => void }) {
  return (
    <div className="bm-segments" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" className="bm-segment" aria-pressed={o.value === value} onClick={() => onValue(o.value)}>
          {o.label}
          {o.count != null && <span className="bm-segment-count">{o.count}</span>}
        </button>
      ))}
    </div>
  )
}
