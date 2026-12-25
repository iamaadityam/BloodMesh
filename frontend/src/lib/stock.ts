import type { InventoryBatch, UnitsByGroup } from '../types/api'
import { BLOOD_GROUPS, COMPONENTS } from './labels'

/** Units in each group that are not expired or reserved, whatever their screening status. */
export function unitsByGroup(batches: InventoryBatch[]): UnitsByGroup[] {
  return BLOOD_GROUPS.flatMap((blood_group) =>
    COMPONENTS.map((component) => ({
      blood_group,
      component,
      units: batches
        .filter((b) => b.blood_group === blood_group && b.component === component && b.hours_to_expiry > 0)
        .reduce((sum, b) => sum + b.quantity_available, 0),
    })),
  )
}

/** Units in each group that can be used now: cleared, in date and not reserved for a transfer. */
export const readyByGroup = (batches: InventoryBatch[]) => unitsByGroup(batches.filter((b) => b.screening_status === 'CLEARED'))
