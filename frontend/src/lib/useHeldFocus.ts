import { useLayoutEffect, useRef } from 'react'

/**
 * Browsers drop keyboard focus when the focused button is disabled, for example while its action runs.
 * This gives focus back once the button is enabled again, unless the user has moved on.
 */
export function useHeldFocus(disabled = false) {
  const ref = useRef<HTMLButtonElement>(null)
  const held = useRef(false)

  useLayoutEffect(() => {
    if (disabled) {
      held.current = document.activeElement === ref.current
      if (!held.current) return
      // Focusing anything else in the meantime means the user has moved on.
      const release = () => {
        held.current = false
      }
      document.addEventListener('focusin', release)
      return () => document.removeEventListener('focusin', release)
    }
    if (!held.current) return
    held.current = false
    if (!document.activeElement || document.activeElement === document.body) ref.current?.focus({ preventScroll: true })
  }, [disabled])

  return ref
}
