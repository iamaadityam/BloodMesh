import type { NetworkSettings } from '../types/api'
import { Badge } from './ui/Badge'
import { Segments } from './ui/Field'
import { Panel } from './ui/Panel'

const STORAGE_NOTE: Record<string, string> = {
  firestore: 'Saved in Firebase Firestore.',
  memory: 'Kept in memory, so they reset when the server restarts.',
}

export function NetworkSettingsView({
  settings,
  onUpdate,
}: {
  settings: NetworkSettings | null
  onUpdate: (p: Partial<Omit<NetworkSettings, 'storage_backend'>>) => Promise<void>
}) {
  return (
    <Panel
      title="Shared settings"
      note={
        settings
          ? STORAGE_NOTE[settings.storage_backend] ?? `Saved in ${settings.storage_backend}.`
          : 'The current settings have not loaded yet.'
      }
      ruled
    >
      <div className="grid divide-y divide-rule [&>*:first-child]:pt-0 [&>*:last-child]:pb-0">
        <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-2 py-4">
          <div className="min-w-0">
            <h3 className="flex items-center gap-2">
              Shadow mode {settings?.shadow_mode && <Badge tone="info">On</Badge>}
            </h3>
            <p className="max-w-[68ch] text-ink-2">When it is on, plans are recorded for comparison but no transfer can be approved.</p>
          </div>
          <label className="bm-check">
            <input
              type="checkbox"
              checked={settings?.shadow_mode ?? false}
              disabled={!settings}
              onChange={(e) => void onUpdate({ shadow_mode: e.target.checked })}
            />
            Use shadow mode
          </label>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-2 py-4">
          <div className="min-w-0">
            <h3>Traffic</h3>
            <p className="max-w-[68ch] text-ink-2">
              Lengthens the travel times used in new plans, method comparisons and digital twin runs.
            </p>
          </div>
          <Segments
            label="Traffic"
            value={settings?.traffic_multiplier ?? null}
            onValue={(m) => void onUpdate({ traffic_multiplier: m })}
            options={[
              { value: 1, label: 'Normal' },
              { value: 1.5, label: '1.5 × normal' },
              { value: 2, label: '2 × normal' },
            ]}
          />
        </div>
      </div>
    </Panel>
  )
}
