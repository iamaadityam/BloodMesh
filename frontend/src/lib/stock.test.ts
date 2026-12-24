import { describe, expect, it } from 'vitest'
import type { InventoryBatch } from '../types/api'
import { readyByGroup, unitsByGroup } from './stock'

const batch = (over: Partial<InventoryBatch>) =>
  ({ id: 1, blood_group: 'O-', component: 'RBC', quantity_available: 5, hours_to_expiry: 100, screening_status: 'CLEARED', ...over }) as InventoryBatch
const ofONegative = (list: ReturnType<typeof unitsByGroup>) => list.find((u) => u.blood_group === 'O-' && u.component === 'RBC')?.units

describe('stock that is ready', () => {
  it('leaves out units that are not cleared or have expired', () => {
    const batches = [batch({}), batch({ id: 2, screening_status: 'QUARANTINED' }), batch({ id: 3, screening_status: 'TESTING' }), batch({ id: 4, hours_to_expiry: 0 })]
    expect(ofONegative(readyByGroup(batches))).toBe(5)
    expect(ofONegative(unitsByGroup(batches))).toBe(15)
  })
})
