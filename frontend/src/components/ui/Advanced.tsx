import type { ReactNode } from 'react'

/** Choices that have a good default, so most people never open them. */
export function AdvancedOptions({ children }: { children: ReactNode }) {
  return (
    <details className="bm-disclosure bm-advanced">
      <summary>Advanced options</summary>
      <div className="bm-advanced-body">{children}</div>
    </details>
  )
}
