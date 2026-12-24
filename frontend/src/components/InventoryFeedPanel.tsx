import { useState } from 'react'
import { UploadCloud, XCircle } from 'lucide-react'
import { facilityType } from '../lib/labels'
import type { InstitutionSummary, InventoryFeedResult, Role } from '../types/api'
import { Button } from './ui/Button'
import { Field, Select } from './ui/Field'

const day = (offset: number) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10)
const SAMPLE = [
  'external_ref,component,blood_group,quantity,collected_at,expires_at,screening_status',
  `LIS-0001,RBC,O+,6,${day(-30)}T09:00:00,${day(9)}T12:00:00,CLEARED`,
  `LIS-0002,RBC,A-,3,${day(-38)}T09:00:00,${day(2)}T08:00:00,CLEARED`,
  `LIS-0003,PLATELETS,B+,2,${day(-1)}T07:00:00,${day(3)}T18:00:00,TESTING`,
].join('\n')

/** Reasons the feed endpoint in backend/app/main.py gives for skipping a row, in words staff can act on. */
const rowError = (reason: string) => {
  const [error, saved] = reason.split('; screening status saved')
  return saved === undefined ? refusal(error) : `${refusal(error)} Its new release status was saved.`
}

const refusal = (error: string) => {
  if (/validation error/i.test(error)) return 'A value is missing or not recognised. Check the codes, quantity and dates.'
  if (error === 'expiry before collection') return 'The expiry must be after the collection time.'
  if (error === 'batch listed twice in this file') return 'This batch is in the file more than once. Its quantity and dates come from the first row.'
  if (error === 'collection in the future') return 'The collection time is in the future.'
  if (error === 'quantity below units reserved for approved transfers') {
    return 'The quantity is lower than the units already reserved for approved transfers.'
  }
  if (error === 'component or blood group differs from units in an approved transfer') {
    return 'Units of this batch are in an approved transfer, so its component and blood group cannot change.'
  }
  return error
}

/** Pilot connector: push a facility's stock snapshot (CSV from its LIS/BBMS) into the network. */
export function InventoryFeedPanel({
  role,
  actorInstitutionId,
  institutions,
  onSubmit,
}: {
  role: Role
  actorInstitutionId: number
  institutions: InstitutionSummary[]
  onSubmit: (institutionId: number, csv: string) => Promise<InventoryFeedResult>
}) {
  const isAdmin = role === 'NETWORK_ADMIN'
  const [institutionId, setInstitutionId] = useState<number>(
    isAdmin ? (institutions.find((i) => i.type === 'BLOOD_BANK')?.id ?? 0) : actorInstitutionId,
  )
  const [csv, setCsv] = useState(SAMPLE)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<InventoryFeedResult | null>(null)

  const submit = async () => {
    setBusy(true)
    try {
      setResult(await onSubmit(isAdmin ? institutionId : actorInstitutionId, csv))
    } catch {
      setResult(null)
    } finally {
      setBusy(false)
    }
  }

  return (
    <details className="bm-disclosure border-b border-rule">
      <summary>
        <h2 className="inline">Sync stock from another system</h2>
      </summary>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 pt-1 pb-5">
        <p className="max-w-[78ch] text-ink-2">
          Paste a stock file (CSV) exported from a lab or blood bank system. Rows are matched on external_ref, so
          sending the same file again updates those batches and does not add them twice.
        </p>
        {isAdmin && (
          <Field label="Facility" htmlFor="feed-facility" className="max-w-md">
            <Select
              id="feed-facility"
              value={institutionId}
              onValue={(v) => setInstitutionId(Number(v))}
              options={institutions.map((i) => ({ value: i.id, label: `${i.name} (${facilityType(i.type)})` }))}
            />
          </Field>
        )}
        <Field
          label="Stock file (CSV)"
          htmlFor="feed-csv"
          hint="These are sample rows. Replace them with your own and keep the first line, which names the columns. Times without an offset such as +05:30 are read as UTC. A new batch without a screening status is saved as still in testing."
        >
          <textarea
            id="feed-csv"
            aria-describedby="feed-csv-hint"
            value={csv}
            onChange={(e) => setCsv(e.target.value)}
            rows={5}
            spellCheck={false}
            className="bm-textarea bm-code whitespace-pre"
          />
        </Field>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <Button
            variant="primary"
            icon={<UploadCloud size={16} aria-hidden="true" />}
            disabled={busy || !csv.trim()}
            onClick={() => void submit()}
          >
            {busy ? 'Syncing…' : 'Sync stock'}
          </Button>
          <span role="status" className="bm-num text-ink-2">
            {result && `${result.created} added, ${result.updated} updated, ${result.rejected.length} rejected`}
          </span>
        </div>
        {result && result.rejected.length > 0 && (
          <div className="text-critical">
            <h3 className="font-semibold">Rows that were not saved</h3>
            <ul>
              {result.rejected.map((r) => (
                <li key={r.row}>
                  <XCircle size={14} aria-hidden="true" />
                  <span>
                    Row {r.row}
                    {r.external_ref ? ` (${r.external_ref})` : ''}: {rowError(r.error)}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </details>
  )
}
