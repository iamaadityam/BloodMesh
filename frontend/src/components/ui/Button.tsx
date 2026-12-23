import { useImperativeHandle, type ComponentProps, type ReactNode } from 'react'
import { useHeldFocus } from '../../lib/useHeldFocus'

interface ButtonProps extends ComponentProps<'button'> {
  variant?: 'primary' | 'secondary' | 'danger' | 'quiet'
  icon?: ReactNode
}

export function Button({ ref, variant = 'secondary', icon, className = '', children, type = 'button', ...rest }: ButtonProps) {
  const buttonRef = useHeldFocus(rest.disabled)
  useImperativeHandle(ref, () => buttonRef.current as HTMLButtonElement, [buttonRef])
  return (
    <button ref={buttonRef} type={type} className={`bm-btn bm-btn-${variant} ${className}`} {...rest}>
      {icon}
      <span>{children}</span>
    </button>
  )
}
