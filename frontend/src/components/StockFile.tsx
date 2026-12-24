import { useState } from 'react'
import { XCircle } from 'lucide-react'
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

/** Reads a stock file (CSV) from a lab or blood bank system. Pasting its rows works too. */
export function StockFile({
  role,
  actorInstitutionId,
  institutions,
  onSubmit,
  onClose,
}: {
  role: Role
  actorInstitutionId: number
  institutions: InstitutionSummary[]
  onSubmit: (institutionId: number, csv: string) => Promise<InventoryFeedResult>
  onClose: () => void
}) {
  const isAdmin = role === 'NETWORK_ADMIN'
  const [institutionId, setInstitutionId] = useState(isAdmin ? '' : String(actorInstitutionId))
  const [csv, setCsv] = useState('')
  const [busy, setBusy] = useState(false)
  const [unreadable, setUnreadable] = useState(false)
  const [result, setResult] = useState<InventoryFeedResult | null>(null)
  const rows = csv.split('\n').filter((line) => line.trim()).length - 1

  const read = async (file: File | undefined) => {
    if (!file) return
    setResult(null)
    try {
      setCsv(await file.text())
      setUnreadable(false)
    } catch {
      setUnreadable(true)
    }
  }

  const submit = async () => {
    setBusy(true)
    try {
      setResult(await onSubmit(Number(institutionId), csv))
    } catch {
      setResult(null)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section aria-label="Stock file" className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <div className="bm-form-row">
        {isAdmin && (
          <Field label="Facility" htmlFor="feed-facility">
            <Select
              id="feed-facility"
              value={institutionId}
              onValue={setInstitutionId}
              options={[{ value: '', label: 'Choose' }, ...institutions.map((i) => ({ value: i.id, label: `${i.name} (${facilityType(i.type).toLowerCase()})` }))]}
            />
          </Field>
        )}
        <Field label="Choose a CSV file" htmlFor="feed-file" error={unreadable && 'This file could not be read. Choose it again, or paste its rows.'}>
          <input
            id="feed-file"
            type="file"
            accept=".csv,text/csv"
            // Browsers do not report the same file twice, so a corrected file would go unnoticed. The rows go
            // with the file name, or a cancelled choice would leave them ready to be saved.
            onClick={(e) => {
              if (!e.currentTarget.files?.length) return
              e.currentTarget.value = ''
              setCsv('')
              setResult(null)
            }}
            onChange={(e) => void read(e.target.files?.[0])}
            className="bm-file"
          />
        </Field>
      </div>
      <details className="bm-disclosure">
        <summary>Paste the rows instead</summary>
        <div className="grid gap-2 pb-3">
          <textarea
            aria-label="Rows of the stock file"
            value={csv}
            onChange={(e) => {
              setCsv(e.target.value)
              setResult(null)
            }}
            rows={5}
            spellCheck={false}
            className="bm-textarea bm-code whitespace-pre"
          />
          <div><Button variant="quiet" onClick={() => setCsv(SAMPLE)}>Fill in sample rows</Button></div>
        </div>
      </details>
      <details className="bm-disclosure">
        <summary>What should the file contain?</summary>
        <div className="grid max-w-[78ch] gap-2 pb-3 text-ink-2">
          <p>
            The first line names the columns: <code className="bm-code">{SAMPLE.split('\n')[0].replace(/,/g, ', ')}</code>
          </p>
          <p>
            Rows are matched on external_ref, so sending the same file again updates those batches and does not add them twice.
            Times without an offset such as +05:30 are read as UTC. A new batch without a screening status is saved as still in
            testing.
          </p>
        </div>
      </details>
      <div className="bm-actions">
        <Button variant="primary" disabled={busy || rows < 1 || !institutionId} onClick={() => void submit()}>
          {busy ? 'Updating…' : 'Update stock'}
        </Button>
        <Button variant="quiet" onClick={onClose}>{result ? 'Close' : 'Cancel'}</Button>
        <span role="status" className="bm-num text-ink-2">
          {result
            ? `${result.created} added, ${result.updated} updated, ${result.rejected.length} rejected`
            : rows > 0 && `${rows} ${rows === 1 ? 'row' : 'rows'} ready`}
        </span>
      </div>
      {result && result.rejected.length > 0 && (
        <div className="text-critical">
          <h3 className="font-semibold">Rows that were not saved</h3>
          <ul className="mt-1 grid gap-1">
            {result.rejected.map((r) => (
              <li key={r.row} className="flex items-start gap-2">
                <XCircle size={14} aria-hidden="true" className="mt-[3px] flex-none" />
                <span>
                  Row {r.row}
                  {r.external_ref ? ` (${r.external_ref})` : ''}: {rowError(r.error)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}
