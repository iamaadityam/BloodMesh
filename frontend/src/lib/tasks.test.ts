import { describe, expect, it } from 'vitest'
import { alert, inHours, request, run, transfer } from '../test/network'
import type { OptimizationRunPayload } from '../types/api'
import { coverOf, coverageOf, deadlineOf, homeText, isPast, isSearched, isTooLate, lateUnits, notPlanned, partsOf, waitingFor } from './tasks'

const six = request()
const plan = (over: Partial<OptimizationRunPayload> = {}) => ({ ...run('run-1', []), ...over })

describe('what covers a request', () => {
  it('counts what is proposed and what is missing', () => {
    expect(coverOf(six, [transfer()])).toEqual({ proposed: 4, atMost: false, missing: 2 })
    expect(coverOf(six, [transfer({ quantity: 6 })]).missing).toBe(0)
    expect(coverOf(six, []).missing).toBe(6)
  })

  it('leaves out units that are already approved, because the API has taken them off what is outstanding', () => {
    expect(coverOf(request({ quantity_outstanding: 2 }), [transfer({ status: 'APPROVED' })])).toEqual({ proposed: 0, atMost: false, missing: 2 })
  })

  it('does not guess how a transfer for two requests is divided', () => {
    expect(coverOf(six, [transfer({ request_ids: [201, 202] })])).toEqual({ proposed: 4, atMost: true, missing: null })
    // The API's call for donors knows.
    expect(coverOf(six, [transfer({ request_ids: [201, 202] })], alert())).toEqual({ proposed: 4, atMost: false, missing: 2 })
  })
})

describe('when a request is over', () => {
  it('stays open until it is filled, or for a day after its deadline', () => {
    expect(isPast(six, [])).toBe(false)
    expect(isPast(request({ quantity_fulfilled: 6 }), [])).toBe(true)
    expect(isPast(request({ required_by: inHours(-2) }), [])).toBe(false)
    expect(isPast(request({ required_by: inHours(-25) }), [])).toBe(true)
    // Units are still on their way.
    expect(isPast(request({ required_by: inHours(-25) }), [transfer({ status: 'DISPATCHED' })])).toBe(false)
  })
})

describe('deadlines', () => {
  const planned = transfer({ expected_arrival_at: '2026-12-24T10:09:00', explanation: 'Selected A for B: deadline margin 30 min; expiry margin 5.0 h.' })

  it('come from the requests, or else from the planner’s note', () => {
    expect(deadlineOf(transfer(), [request({ required_by: '2026-12-24T12:00:00' }), request({ id: 9, required_by: '2026-12-24T08:00:00' })])?.toISOString()).toBe('2026-12-24T12:00:00.000Z')
    expect(deadlineOf(planned, [])?.toISOString()).toBe('2026-12-24T10:39:00.000Z')
    expect(deadlineOf(transfer(), [])).toBeNull()
  })

  it('matter until the units have left', () => {
    const soon = [request({ required_by: inHours(0.1) })]
    expect(isTooLate(transfer(), soon)).toBe(true)
    expect(isTooLate(transfer({ status: 'APPROVED' }), soon)).toBe(true)
    expect(isTooLate(transfer({ status: 'DISPATCHED' }), soon)).toBe(false)
    expect(isTooLate(transfer(), [six])).toBe(false)
  })

  it('leave units behind that did not come, never more than were asked for', () => {
    const over = request({ required_by: inHours(-1) })
    expect(lateUnits(six, [transfer()])).toBe(0)
    expect(lateUnits(over, [])).toBe(6)
    // Proposed units are still outstanding, so they count once.
    expect(lateUnits(over, [transfer()])).toBe(6)
    const approved = request({ required_by: inHours(-1), quantity_outstanding: 2 })
    expect(lateUnits(approved, [transfer({ status: 'APPROVED' })])).toBe(6)
    expect(lateUnits(approved, [transfer({ status: 'DISPATCHED' })])).toBe(2)
    const shared = request({ required_by: inHours(-1), quantity_requested: 2, quantity_outstanding: 0 })
    expect(lateUnits(shared, [transfer({ status: 'APPROVED', request_ids: [201, 202] })])).toBe(2)
    // Two units on their way do not count as lost.
    expect(lateUnits(shared, [transfer({ status: 'DISPATCHED', quantity: 2 }), transfer({ id: 11, status: 'APPROVED', request_ids: [201, 202] })])).toBe(0)
  })

  it('of another request in a shared transfer do not make these units late', () => {
    const soon = request({ id: 202, required_by: inHours(0.1) })
    const shared = transfer({ request_ids: [201, 202] })
    expect(isTooLate(shared, [six, soon])).toBe(true)
    expect(lateUnits(six, [shared])).toBe(0)
    expect(lateUnits(soon, [shared])).toBe(4)
  })
})

describe('requests that the newest plan leaves out', () => {
  it('are open, in time, and in neither its transfers nor its list of unmet units', () => {
    expect(notPlanned([six], [], plan())).toEqual([six])
    expect(notPlanned([six], [transfer()], plan())).toEqual([])
    expect(notPlanned([six], [], plan({ unmet: [{ request_id: 201, unmet_units: 6 }] as OptimizationRunPayload['unmet'] }))).toEqual([])
    expect(notPlanned([request({ required_by: inHours(-1) })], [], plan())).toEqual([])
    expect(notPlanned([request({ quantity_outstanding: 0 })], [], plan())).toEqual([])
  })

  it('come back when every proposal for them was turned down', () => {
    expect(notPlanned([six], [transfer({ status: 'REJECTED' })], plan())).toEqual([six])
  })

  it('cannot be named without a plan, or when facilities plan for themselves', () => {
    expect(notPlanned([six], [], null)).toEqual([])
    expect(notPlanned([six], [], undefined)).toEqual([])
    expect(notPlanned([six], [], plan({ strategy: 'INDEPENDENT' }))).toEqual([])
  })
})

describe('the sentence under the heading', () => {
  it('tells the admin what is needed and what is missing', () => {
    expect(homeText('NETWORK_ADMIN', [], [], plan())).toBe('Every open request is covered.')
    expect(homeText('NETWORK_ADMIN', [six], [], null)).toBe('1 request needs 6 units. No plan has looked for them yet.')
    expect(homeText('NETWORK_ADMIN', [six], [transfer()], plan())).toBe('6 units are still needed. 4 are in proposed transfers, 2 have no source yet.')
    expect(homeText('NETWORK_ADMIN', [six], [transfer({ quantity: 6 })], plan())).toBe('6 units are still needed. All of them are in proposed transfers.')
    expect(homeText('NETWORK_ADMIN', [six], [], plan())).toBe('6 units are still needed. None of them have a source yet.')
    expect(homeText('NETWORK_ADMIN', [six], [transfer()], plan({ strategy: 'INDEPENDENT' }))).toBe('6 units are still needed. 4 are in proposed transfers.')
  })

  it('does not hide requests that missed their deadline', () => {
    const over = request({ id: 7, required_by: inHours(-1) })
    expect(homeText('NETWORK_ADMIN', [over], [], plan())).toBe('1 request missed its deadline, and 6 units did not come.')
    expect(homeText('NETWORK_ADMIN', [six, over, { ...over, id: 8 }], [transfer({ quantity: 6 })], plan())).toBe(
      '6 units are still needed. All of them are in proposed transfers. 2 requests missed their deadline, and 12 units did not come.',
    )
  })

  it('keeps proposed units that would come too late apart from units without a source', () => {
    const soon = request({ required_by: inHours(0.1) })
    expect(homeText('NETWORK_ADMIN', [soon], [transfer()], plan())).toBe('6 units are still needed. 2 have no source yet, 4 are proposed but would come too late.')
    const other = request({ id: 202 })
    expect(homeText('NETWORK_ADMIN', [soon, other], [transfer(), transfer({ id: 11, request_ids: [202], quantity: 6 })], plan())).toBe('12 units are still needed. 6 are in proposed transfers, 2 have no source yet, 4 are proposed but would come too late.')
  })

  it('does not call a request covered when its approved units can no longer arrive in time', () => {
    const soon = request({ required_by: inHours(0.1), quantity_requested: 4, quantity_outstanding: 0 })
    expect(homeText('NETWORK_ADMIN', [soon], [transfer({ status: 'APPROVED' })], plan())).toBe('4 approved units can no longer arrive in time.')
  })

  it('tells facilities what waits for them', () => {
    const sent = transfer({ status: 'DISPATCHED' })
    const approved = transfer({ status: 'APPROVED' })
    expect(homeText('BLOOD_BANK', [], [], undefined)).toBe('No transfer is waiting for you.')
    expect(homeText('BLOOD_BANK', [], [transfer(), approved], undefined)).toBe('1 transfer needs your approval and 1 is ready to send.')
    const over = [request({ required_by: inHours(-1) })]
    expect(homeText('BLOOD_BANK', over, [approved], undefined)).toBe('1 transfer can no longer arrive in time. Reject or cancel it.')
    expect(homeText('BLOOD_BANK', over, [transfer(), approved, transfer({ id: 12, request_ids: [900] })], undefined)).toBe(
      '1 transfer needs your approval. 2 transfers can no longer arrive in time. Reject or cancel them.',
    )
    expect(homeText('HOSPITAL', [], [], undefined)).toBe('You have no open requests.')
    expect(homeText('HOSPITAL', [request({ quantity_outstanding: 2 })], [sent], undefined)).toBe('1 open request. 4 units on the way. 2 units have no source yet.')
    expect(waitingFor('HOSPITAL', [transfer(), approved, sent])).toBe(1)
    expect(waitingFor('BLOOD_BANK', [transfer(), approved, sent])).toBe(2)
    expect(waitingFor('NETWORK_ADMIN', [transfer(), approved, sent])).toBe(1)
  })
})

describe('where the units of a request stand', () => {
  const kinds = (parts: ReturnType<typeof partsOf>) => Object.fromEntries(parts.map((p) => [p.kind, p.units]))
  const mixed = request({ quantity_requested: 13, quantity_fulfilled: 2, quantity_outstanding: 9 })

  it('counts each unit once', () => {
    const parts = partsOf(mixed, [transfer({ quantity: 4 }), transfer({ id: 11, quantity: 2, status: 'APPROVED' })], undefined, true)
    expect(kinds(parts)).toEqual({ received: 2, confirmed: 2, proposed: 4, open: 5 })
    expect(parts.map((p) => p.label)).toEqual([undefined, '2 approved or on the way', '4 waiting for approval', '5 without a source'])
  })

  it('does not say that units have no source before anyone has looked', () => {
    expect(kinds(partsOf(six, [], undefined, false))).toEqual({ rest: 6 })
    expect(partsOf(six, [], undefined, false)[0].label).toBeUndefined()
    expect(kinds(partsOf(six, [], undefined, true))).toEqual({ open: 6 })
  })

  it('does not count units as coming when they would arrive too late', () => {
    const soon = request({ quantity_outstanding: 2, required_by: inHours(0.1) })
    const parts = partsOf(soon, [transfer({ status: 'APPROVED' })], undefined, true)
    expect(kinds(parts)).toEqual({ open: 6 })
    expect(parts[0].label).toBe('6 missing or too late')
  })

  it('never adds up to more than was asked for', () => {
    const shared = partsOf(six, [transfer({ quantity: 9, request_ids: [201, 202] })], undefined, true)
    expect(kinds(shared)).toEqual({ proposed: 6 })
    expect(shared[0].label).toBe('up to 6 waiting for approval')
    const over = request({ quantity_fulfilled: 8, quantity_outstanding: 0 })
    expect(kinds(partsOf(over, [], undefined, true))).toEqual({ received: 6 })
  })

  it('adds up across the open requests', () => {
    const done = request({ id: 7, quantity_fulfilled: 6, quantity_outstanding: 0 })
    const cover = coverageOf([mixed, done], [transfer({ quantity: 4 }), transfer({ id: 11, quantity: 2, status: 'APPROVED' })])
    expect(cover).toEqual({ requests: 1, asked: 13, received: 2, confirmed: 2, proposed: 4, late: 0, open: 5, unplanned: 0 })
  })

  it('does not leave out requests that missed their deadline', () => {
    const over = request({ id: 8, required_by: inHours(-1) })
    const cover = coverageOf([six, over], [transfer(), transfer({ id: 11, request_ids: [8] })])
    expect(cover).toEqual({ requests: 2, asked: 12, received: 0, confirmed: 0, proposed: 4, late: 6, open: 2, unplanned: 0 })
  })

  it('says the same about one request as its own card', () => {
    const soon = { required_by: inHours(0.1) }
    const cases = [
      { r: mixed, moves: [transfer(), transfer({ id: 11, quantity: 2, status: 'APPROVED' })] },
      { r: request({ ...soon, quantity_outstanding: 2 }), moves: [transfer({ status: 'APPROVED' })] },
      { r: request(soon), moves: [transfer()] },
      { r: request({ quantity_outstanding: 2 }), moves: [transfer({ status: 'DISPATCHED' })] },
      { r: request({ required_by: inHours(-2), quantity_outstanding: 2 }), moves: [transfer({ status: 'DISPATCHED' })] },
      { r: six, moves: [] },
    ]
    for (const { r, moves } of cases) {
      const own = kinds(partsOf(r, moves, undefined, isSearched(r, moves, [], undefined)))
      const all = coverageOf([r], moves)
      expect([own.received ?? 0, own.confirmed ?? 0, own.proposed ?? 0, own.open ?? 0, own.rest ?? 0]).toEqual([all.received, all.confirmed, all.proposed, all.late + all.open, all.unplanned])
      expect(all.received + all.confirmed + all.proposed + all.late + all.open + all.unplanned).toBe(r.quantity_requested)
    }
  })

  it('counts a transfer for two requests once', () => {
    const other = request({ id: 202 })
    expect(coverageOf([six, other], [transfer({ quantity: 8, request_ids: [201, 202] })])).toMatchObject({ asked: 12, proposed: 8, open: 4 })
  })
})

describe('whether anyone has looked for the units', () => {
  const unmet = [{ request_id: 201, unmet_units: 6 }] as OptimizationRunPayload['unmet']

  it('shows in a transfer, a call for donors or the plan', () => {
    expect(isSearched(six, [], [], undefined)).toBe(false)
    expect(isSearched(six, [], [], plan())).toBe(false)
    expect(isSearched(six, [transfer({ request_ids: [900] })], [alert({ request_id: 900 })], plan())).toBe(false)
    expect(isSearched(six, [transfer({ status: 'REJECTED' })], [], undefined)).toBe(true)
    expect(isSearched(six, [], [alert()], undefined)).toBe(true)
    expect(isSearched(six, [], [], plan({ unmet }))).toBe(true)
  })

  it('is not known when facilities plan for themselves', () => {
    const separate = plan({ strategy: 'INDEPENDENT' })
    expect(isSearched(six, [transfer({ status: 'EXPIRED' })], [], separate)).toBe(false)
    expect(coverageOf([six], [transfer()], [], separate)).toMatchObject({ proposed: 4, open: 0, unplanned: 2 })
  })

  it('keeps a new request apart from one without a source', () => {
    const fresh = request({ id: 9, quantity_requested: 2, quantity_outstanding: 2 })
    expect(coverageOf([six, fresh], [transfer()], [], plan())).toMatchObject({ proposed: 4, open: 2, unplanned: 2 })
    expect(homeText('NETWORK_ADMIN', [six, fresh], [transfer()], plan())).toBe('8 units are still needed. 4 are in proposed transfers, 2 have no source yet, 2 are not planned yet.')
    expect(homeText('HOSPITAL', [fresh], [], undefined)).toBe('1 open request. 2 units are not planned yet.')
  })
})
