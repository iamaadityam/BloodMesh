import { useEffect, useRef, useState, type ReactNode } from 'react'
import { restoreFocus } from '../../lib/dom'
import { Button } from './Button'

/** A button for a step that takes something away. It asks once, in place, before it acts. */
export function ConfirmButton({
  children,
  question,
  confirm,
  keep,
  variant = 'secondary',
  confirmVariant = 'danger',
  disabled,
  onConfirm,
}: {
  children: ReactNode
  question: string
  /** The button that goes ahead, named after what it does. */
  confirm: string
  /** The button that leaves everything as it is. */
  keep: string
  variant?: 'primary' | 'secondary' | 'danger' | 'quiet'
  confirmVariant?: 'primary' | 'danger'
  disabled?: boolean
  onConfirm: () => Promise<void> | void
}) {
  const [asking, setAsking] = useState(false)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const questionRef = useRef<HTMLParagraphElement>(null)

  useEffect(() => {
    if (asking) questionRef.current?.focus()
  }, [asking])

  const close = () => {
    setAsking(false)
    restoreFocus(() => buttonRef.current)
  }
  const goAhead = async () => {
    try {
      await onConfirm()
    } finally {
      close()
    }
  }

  if (!asking) {
    return (
      <Button ref={buttonRef} variant={variant} disabled={disabled} onClick={() => setAsking(true)}>
        {children}
      </Button>
    )
  }
  return (
    <div className="bm-confirm" role="group" aria-label={question}>
      <p ref={questionRef} tabIndex={-1}>{question}</p>
      <Button variant={confirmVariant} disabled={disabled} onClick={() => void goAhead()}>{confirm}</Button>
      <Button disabled={disabled} onClick={close}>{keep}</Button>
    </div>
  )
}
