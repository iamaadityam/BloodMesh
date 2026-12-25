import { useState } from 'react'
import { ClipboardList, PackageCheck, PackageSearch, Truck, type LucideIcon } from 'lucide-react'
import type { Role } from '../types/api'
import { Button } from './ui/Button'
import { Panel } from './ui/Panel'

const STEPS: Array<{ text: string; who: Role; icon: LucideIcon }> = [
  { text: 'A hospital asks for blood.', who: 'HOSPITAL', icon: ClipboardList },
  { text: 'The network admin finds stock that is safe to share.', who: 'NETWORK_ADMIN', icon: PackageSearch },
  { text: 'The blood bank approves it and sends it.', who: 'BLOOD_BANK', icon: Truck },
  { text: 'The hospital checks it and confirms receipt.', who: 'HOSPITAL', icon: PackageCheck },
]

/** The path of a request, with the viewer's own steps marked. */
export function Steps({ role, from = 0, upright = false }: { role: Role; from?: number; upright?: boolean }) {
  return (
    <ol className={`bm-steps ${upright ? 'is-upright' : ''}`}>
      {STEPS.slice(from).map(({ text, who, icon: Icon }) => (
        <li key={text} className={who === role ? 'is-you' : ''}>
          <span className="bm-step-icon" aria-hidden="true"><Icon size={18} strokeWidth={1.9} /></span>
          <span>
            {text}
            {who === role && ' (you)'}
          </span>
        </li>
      ))}
    </ol>
  )
}

const key = (role: Role) => `bloodmesh.intro.${role}`

/** Shown on the home page until this role hides it. Without storage it simply shows again next time. */
export function FirstVisit({ role }: { role: Role }) {
  const [hidden, setHidden] = useState(() => {
    try {
      return window.localStorage.getItem(key(role)) === 'hidden'
    } catch {
      return false
    }
  })
  if (hidden) return null
  const hide = () => {
    setHidden(true)
    document.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true })
    try {
      window.localStorage.setItem(key(role), 'hidden')
    } catch {
      // Private windows can refuse storage.
    }
  }
  return (
    <section aria-label="How it works" className="bm-intro">
      <header>
        <h2>How it works</h2>
        {role === 'NETWORK_ADMIN' && <p>This demo has three views. Switch between them with the menu at the top right.</p>}
        <Button variant="quiet" onClick={hide}>Hide</Button>
      </header>
      <Steps role={role} />
    </section>
  )
}

const TERMS: Array<{ term: string; text: string; hospital?: string }> = [
  {
    term: 'Exact match and substitution',
    text: 'An exact match is the same ABO and Rh group as requested. A substitution is another group that is compatible on paper. A clinician must review it before use.',
  },
  {
    term: 'Release status',
    text: 'Only units that are cleared for use can go into a plan. To hold back or recall a batch, set it to Quarantined on the stock page.',
    hospital: 'Only units that are cleared for use can go into a plan. To hold back or recall a batch, ask the network admin to set it to Quarantined.',
  },
  {
    term: 'Fee or credit',
    text: 'When a transfer is approved, the receiving facility either pays the handling fee or owes the same number of units back.',
  },
  {
    term: 'Emergency request (SOS)',
    text: 'It makes a new plan at once. It uses exact matches only, and it replaces proposed transfers that nobody has approved yet.',
  },
  {
    term: 'Time before expiry',
    text: 'How long the units can still be used after they arrive, counted from the arrival time in the plan.',
  },
  {
    term: 'Reserve',
    text: 'The stock that a facility keeps for its own patients. A plan never goes below it.',
  },
]

export function GuidePage({ role }: { role: Role }) {
  return (
    <div className="bm-stack">
      <Panel title="From request to receipt">
        <Steps role={role} />
      </Panel>
      <Panel title="Words you will see">
        <dl className="bm-terms">
          {TERMS.map((t) => (
            <div key={t.term}>
              <dt>{t.term}</dt>
              <dd>{(role === 'HOSPITAL' && t.hospital) || t.text}</dd>
            </div>
          ))}
        </dl>
      </Panel>
    </div>
  )
}
