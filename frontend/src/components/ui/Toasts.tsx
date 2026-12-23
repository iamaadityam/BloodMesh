import { useEffect } from 'react'
import { AlertCircle, CheckCircle2 } from 'lucide-react'
import { Button } from './Button'

const NOTICE_MS = 8000

/** Results of an action, pinned to the viewport so they are seen wherever the user has scrolled. */
export function Toasts({ error, notice, onDismissError, onDismissNotice }: { error: string | null; notice: string | null; onDismissError: () => void; onDismissNotice: () => void }) {
  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(onDismissNotice, NOTICE_MS)
    return () => window.clearTimeout(timer)
    // Restart only when the message changes, not when the parent re-renders.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notice])

  return (
    <div className="bm-toasts">
      <div role="alert">
        {error && (
          <div className="bm-toast is-error">
            <AlertCircle size={18} aria-hidden="true" />
            <span>{error}</span>
            <Button variant="quiet" onClick={onDismissError}>Dismiss</Button>
          </div>
        )}
      </div>
      <div role="status">
        {notice && (
          <div className="bm-toast">
            <CheckCircle2 size={18} aria-hidden="true" />
            <span>{notice}</span>
            <Button variant="quiet" onClick={onDismissNotice}>Dismiss</Button>
          </div>
        )}
      </div>
    </div>
  )
}
