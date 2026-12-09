import type { ReactNode } from 'react'

type BadgeTone = 'navy' | 'red' | 'amber' | 'emerald' | 'slate' | 'outline'

const TONE_CLASSES: Record<BadgeTone, string> = {
<<<<<<< Updated upstream
  navy: 'bg-[#0B1F3A] text-white border-[#0B1F3A]',
  red: 'bg-[#D62839]/10 text-[#D62839] border-[#D62839]/30',
  amber: 'bg-amber-50 text-amber-800 border-amber-200',
  emerald: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  slate: 'bg-slate-100 text-slate-700 border-slate-200',
  outline: 'bg-white text-[#0B1F3A] border-slate-300',
=======
  navy: 'bg-[#12353b] text-white border-[#12353b]',
  red: 'bg-[#db555e]/10 text-[#bd424e] border-[#db555e]/30',
  amber: 'bg-amber-50 text-amber-800 border-amber-200',
  emerald: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  slate: 'bg-slate-100 text-slate-700 border-slate-200',
  outline: 'bg-white text-[#35545a] border-slate-300',
>>>>>>> Stashed changes
}

export function Badge({
  children,
  tone = 'slate',
  className = '',
}: {
  children: ReactNode
  tone?: BadgeTone
  className?: string
}) {
  return (
    <span
<<<<<<< Updated upstream
      className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-semibold tracking-wide ${TONE_CLASSES[tone]} ${className}`}
=======
      className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-xs font-semibold tracking-wide ${TONE_CLASSES[tone]} ${className}`}
>>>>>>> Stashed changes
    >
      {children}
    </span>
  )
}

export function urgencyTone(urgency: string): BadgeTone {
  if (urgency === 'CRITICAL') return 'red'
  if (urgency === 'URGENT') return 'amber'
  return 'slate'
}

export function statusTone(status: string): BadgeTone {
  switch (status) {
    case 'SURPLUS':
    case 'OPTIMAL':
    case 'RECEIVED':
    case 'CLEARED':
      return 'emerald'
    case 'SHORTAGE':
    case 'CRITICAL':
    case 'REJECTED':
    case 'EXPIRED':
    case 'REACTIVE':
    case 'UNAVAILABLE':
      return 'red'
    case 'AT_RISK':
    case 'RECOMMENDED':
    case 'TESTING':
    case 'QUARANTINED':
      return 'amber'
    case 'APPROVED':
    case 'DISPATCHED':
      return 'navy'
    default:
      return 'slate'
  }
}
