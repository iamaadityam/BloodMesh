export const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false

/**
 * Disabling or removing the button that was just pressed drops keyboard focus to the page. Once the
 * result of an action has rendered, move focus to the first of these that can take it.
 */
export function restoreFocus(...targets: Array<() => Element | null | undefined>) {
  const page = document
  window.setTimeout(() => {
    const active = page.activeElement
    if (active && active !== page.body && !active.matches(':disabled')) return
    for (const target of targets) {
      const el = target()
      if (el instanceof HTMLElement && el.isConnected && !el.matches(':disabled')) {
        el.focus({ preventScroll: true })
        // Follow the focus for keyboard users only. After a click the page stays where it is.
        if (el.matches(':focus-visible')) el.scrollIntoView?.({ block: 'nearest' })
        return
      }
    }
    page.getElementById('main')?.focus({ preventScroll: true })
  }, 60)
}
