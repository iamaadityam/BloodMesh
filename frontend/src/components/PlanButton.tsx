import { plural } from '../lib/format'
import { Button } from './ui/Button'
import { ConfirmButton } from './ui/Confirm'

/** Makes a new plan. It asks first when that would replace transfers which nobody has decided on. */
export function PlanButton({
  hasPlan,
  waiting,
  running,
  solid,
  onRun,
}: {
  hasPlan: boolean
  /** Proposed transfers that nobody has approved yet. */
  waiting: number
  running: boolean
  solid: boolean
  onRun: () => Promise<void>
}) {
  const label = running ? 'Finding transfers…' : hasPlan ? 'Find a new plan' : 'Find transfers'
  const variant = solid ? 'primary' : 'secondary'
  if (waiting === 0) return <Button variant={variant} disabled={running} onClick={() => void onRun()}>{label}</Button>
  return (
    <ConfirmButton
      variant={variant}
      confirmVariant="primary"
      disabled={running}
      question={`This replaces ${plural(waiting, 'transfer')} that nobody has approved yet.`}
      confirm={label}
      keep="Keep this plan"
      onConfirm={onRun}
    >
      {label}
    </ConfirmButton>
  )
}
