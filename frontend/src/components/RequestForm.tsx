import { useRef, useState, type FormEvent } from 'react'
import { AlertTriangle } from 'lucide-react'
import { byWhen } from '../lib/format'
import { BLOOD_GROUPS, COMPONENTS, COMPONENT_LABEL, URGENCIES, URGENCY_LABEL, bloodText, facilityType, groupName, phenotypes } from '../lib/labels'
import type { BloodGroup, ComponentType, InstitutionSummary, Role, Urgency } from '../types/api'
import { ClosedNotice } from './ClosedNotice'
import { Button } from './ui/Button'
import { Field, Segments, Select } from './ui/Field'

export interface RequestPayload {
  institution_id: number
  component: ComponentType
  blood_group: BloodGroup
  quantity: number
  urgency: Urgency
  required_by: string
  is_sos: boolean
  /** What the patient needs beyond the blood group, such as Kell negative. */
  required_phenotype_tags: string[]
}

/** What “Ask again” fills in. */
export type RequestStart = Pick<RequestPayload, 'institution_id' | 'component' | 'blood_group' | 'quantity' | 'required_phenotype_tags'>

/** The planner rules out stock that would arrive too late, so a shorter time than needed can hide usable blood. */
const SOON: Array<{ label: string; text: string; hours: number; urgency: Urgency; sos: boolean }> = [
  { label: 'Emergency: within 8 hours', text: 'BloodMesh looks for stock as soon as you send this.', hours: 8, urgency: 'CRITICAL', sos: true },
  { label: 'Urgent: within 24 hours', text: 'The network admin looks for stock in the next plan.', hours: 24, urgency: 'URGENT', sos: false },
  { label: 'Routine: within 3 days', text: 'The network admin looks for stock in the next plan.', hours: 72, urgency: 'ROUTINE', sos: false },
]

const CHOOSE = { value: '', label: 'Choose' }

export function RequestForm({
  role,
  actorInstitutionId,
  institutions,
  start,
  onSubmit,
  onCancel,
}: {
  role: Role
  actorInstitutionId: number
  institutions: InstitutionSummary[]
  start?: RequestStart | null
  /** Resolves also when the request was refused: the page shows why, and the form stays filled in. */
  onSubmit: (payload: RequestPayload) => Promise<void>
  onCancel: () => void
}) {
  const isAdmin = role === 'NETWORK_ADMIN'
  // Nothing is chosen in advance, so nobody can send a blood group that they never looked at.
  const [facility, setFacility] = useState(isAdmin ? String(start?.institution_id ?? '') : String(actorInstitutionId))
  const [component, setComponent] = useState<ComponentType | ''>(start?.component ?? '')
  const [group, setGroup] = useState<BloodGroup | ''>(start?.blood_group ?? '')
  const [units, setUnits] = useState(start ? String(start.quantity) : '')
  const [hours, setHours] = useState('')
  const [urgency, setUrgency] = useState<Urgency | null>(null)
  const [sos, setSos] = useState(false)
  const [tried, setTried] = useState(false)
  const [sending, setSending] = useState(false)
  const formRef = useRef<HTMLFormElement>(null)
  const moreRef = useRef<HTMLDetailsElement>(null)

  const count = Number(units)
  const time = Number(hours)
  const missing = {
    facility: !facility && 'Choose the facility that needs the blood.',
    component: !component && 'Choose what you need.',
    group: !group && 'Choose a blood group.',
    units: !(Number.isInteger(count) && count >= 1 && count <= 50) && 'Enter a number from 1 to 50.',
    soon: !urgency && !hours && 'Choose how soon you need it.',
    hours: Boolean(urgency || hours) && !(time >= 1 && time <= 168) && 'Enter a time from 1 to 168 hours.',
    urgency: Boolean(hours) && !urgency && 'Choose the urgency.',
  }
  const complete = !Object.values(missing).some(Boolean)
  const preset = SOON.find((s) => s.hours === time && s.urgency === urgency && s.sos === sos)
  const site = institutions.find((i) => i.id === Number(facility))
  const name = site?.name ?? 'your facility'
  const tags = start?.required_phenotype_tags ?? []
  const deadline = () => new Date(Date.now() + time * 3_600_000)
  const told = (key: keyof typeof missing, id: string) =>
    tried && missing[key] ? { 'aria-invalid': true, 'aria-describedby': `${id}-error` } : {}

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setTried(true)
    if (!complete || !component || !group || !urgency) {
      // Wait for the messages, then go to the first answer that is missing.
      if ((missing.hours || missing.urgency) && moreRef.current) moreRef.current.open = true
      window.setTimeout(() => formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"], [data-missing] button')?.focus())
      return
    }
    setSending(true)
    try {
      await onSubmit({
        institution_id: Number(facility),
        component,
        blood_group: group,
        quantity: count,
        urgency,
        required_by: deadline().toISOString(),
        is_sos: sos,
        required_phenotype_tags: tags,
      })
    } finally {
      setSending(false)
    }
  }

  return (
    <form ref={formRef} onSubmit={submit} noValidate aria-label="Request blood" className="bm-panel bm-form">
      {isAdmin && (
        <Field label="Facility" htmlFor="request-facility" error={tried && missing.facility}>
          <Select
            id="request-facility"
            value={facility}
            onValue={setFacility}
            options={[CHOOSE, ...institutions.map((i) => ({ value: i.id, label: `${i.name} (${facilityType(i.type).toLowerCase()})` }))]}
            {...told('facility', 'request-facility')}
          />
        </Field>
      )}
      <ClosedNotice facility={site} />
      {tags.length > 0 && <p className="bm-callout bm-callout-info">Must be {phenotypes(tags)}, as in the first request.</p>}
      <div className="bm-form-row">
        <Field label="What do you need?" htmlFor="request-component" error={tried && missing.component}>
          <Select
            id="request-component"
            value={component}
            onValue={(v) => setComponent(v as ComponentType)}
            options={[CHOOSE, ...COMPONENTS.map((c) => ({ value: c, label: COMPONENT_LABEL[c] }))]}
            {...told('component', 'request-component')}
          />
        </Field>
        <Field label="Blood group" htmlFor="request-blood-group" error={tried && missing.group}>
          <Select
            id="request-blood-group"
            value={group}
            onValue={(v) => setGroup(v as BloodGroup)}
            options={[CHOOSE, ...BLOOD_GROUPS.map((g) => ({ value: g, label: groupName(g) }))]}
            {...told('group', 'request-blood-group')}
          />
        </Field>
        <Field label="Units" htmlFor="request-units" error={tried && missing.units}>
          <input
            id="request-units"
            type="number"
            inputMode="numeric"
            min={1}
            max={50}
            value={units}
            onChange={(e) => setUnits(e.target.value)}
            className="bm-input"
            {...told('units', 'request-units')}
          />
        </Field>
      </div>

      <fieldset className="bm-choices bm-choices-row">
        <legend>How soon?</legend>
        {SOON.map((s, i) => (
          <label key={s.label} className={preset === s ? 'is-chosen' : ''}>
            <input
              type="radio"
              name="request-soon"
              checked={preset === s}
              onChange={() => {
                setHours(String(s.hours))
                setUrgency(s.urgency)
                setSos(s.sos)
              }}
              {...(i === 0 ? told('soon', 'request-soon') : {})}
            />
            <span>
              <strong>{s.label}</strong>
              <span className="block text-ink-2">{s.text}</span>
            </span>
          </label>
        ))}
        {tried && missing.soon && <span id="request-soon-error" className="bm-field-error">{missing.soon}</span>}
      </fieldset>

      <details ref={moreRef} className="bm-disclosure bm-advanced">
        <summary>Set another time or urgency</summary>
        <div className="bm-advanced-body">
          <Field label="Needed within (hours)" htmlFor="request-hours" error={tried && missing.hours}>
            <input
              id="request-hours"
              type="number"
              inputMode="numeric"
              min={1}
              max={168}
              value={hours}
              onChange={(e) => setHours(e.target.value)}
              className="bm-input"
              {...told('hours', 'request-hours')}
            />
          </Field>
          <div className="bm-field" data-missing={tried && missing.urgency ? '' : undefined}>
            <span>Urgency</span>
            <Segments label="Urgency" value={urgency} onValue={setUrgency} options={URGENCIES.map((u) => ({ value: u, label: URGENCY_LABEL[u] }))} />
            {tried && missing.urgency && <span role="alert" className="bm-field-error">{missing.urgency}</span>}
          </div>
          <label className="bm-check">
            <input type="checkbox" checked={sos} onChange={(e) => setSos(e.target.checked)} />
            Look for stock as soon as I send this (emergency)
          </label>
        </div>
      </details>

      {sos && (
        <p className="bm-callout bm-callout-warn">
          <AlertTriangle size={16} aria-hidden="true" />
          <span>
            Only exact blood group matches are used. Sending this replaces proposed transfers across the network that nobody
            has approved yet.
          </span>
        </p>
      )}
      {complete && component && group && (
        <p aria-live="polite" className="text-[15px]">
          You are asking for <strong>{bloodText(count, group, component).replace(group.replace('-', '−'), groupName(group))}</strong>
          {tags.length > 0 && <> (<strong>must be {phenotypes(tags)}</strong>)</>} for {name}, needed by {byWhen(deadline())}.
        </p>
      )}
      <div className="bm-actions">
        <Button type="submit" variant="primary" disabled={sending}>
          {sending ? 'Sending…' : sos ? 'Send emergency request' : 'Send request'}
        </Button>
        <Button variant="quiet" onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  )
}
