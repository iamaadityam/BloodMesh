import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import App from '../App'
import { alert, choose, day, fillRequest, inHours, loaded, nav, openMore, openPage, openPlanning, reject, request, run, transfer, viewAs } from '../test/network'
import type { OptimizationRunPayload } from '../types/api'

// Leaflet cannot draw routes in jsdom.
vi.mock('./NetworkMap', () => ({ NetworkMap: () => null }))

const open = async (viewer: 'NETWORK_ADMIN:0' | 'BLOOD_BANK:1' | 'HOSPITAL:2') => {
  render(<App />)
  await loaded('Network today')
  if (viewer === 'NETWORK_ADMIN:0') return
  viewAs(viewer)
  await loaded(viewer === 'BLOOD_BANK:1' ? 'North Blood Bank' : 'City Hospital')
}
const press = (name: string | RegExp) => {
  const button = screen.getByRole('button', { name })
  button.focus()
  fireEvent.click(button)
}
const ofRequest = (id: number) => within(screen.getByRole('article', { name: `Request ${id}` }))

beforeEach(() => window.localStorage.clear())
afterEach(() => vi.unstubAllGlobals())

describe('what the lists say', () => {
  it('keeps a call for donors within reach while proposed transfers cover it', async () => {
    const sent = day({ transfers: [transfer({ quantity: 6 })], alerts: [alert({ units_needed: 0, units_awaiting_approval: 6 })] })
    await open('NETWORK_ADMIN:0')
    openPage('Requests')
    const own = ofRequest(201)
    expect(own.getByText('Open call for donors')).toBeInTheDocument()
    expect(own.getByText('Proposed transfers cover these units, if they are approved.')).toBeInTheDocument()
    fireEvent.click(own.getByRole('button', { name: 'Cancel donor call' }))
    await waitFor(() => expect(sent.at(-1)?.path).toMatch(/donor-alerts\/3/))
  })

  it.each([
    ['REJECTED', 'The transfer for these units was turned down, so they need another source.'],
    ['EXPIRED', 'These units are not in the current plan.'],
  ] as const)('says why a request has no transfer after one was %s', async (status, text) => {
    day({ transfers: [transfer({ status })] })
    await open('NETWORK_ADMIN:0')
    openPage('Requests')
    expect(ofRequest(201).getByText(text)).toBeInTheDocument()
    expect(ofRequest(201).queryByText(/No plan has looked/)).not.toBeInTheDocument()
  })

  it('counts all units without a source after a transfer of a partial plan was turned down', async () => {
    const latest = { ...run('run-1', []), unmet: [{ request_id: 201, unmet_units: 2 }] } as OptimizationRunPayload
    day({ transfers: [transfer({ status: 'REJECTED' })], latest })
    await open('NETWORK_ADMIN:0')
    openPage('Requests')
    expect(ofRequest(201).getByText('6 units have no source yet. The last plan found no stock for 2 of them.')).toBeInTheDocument()
  })

  it('takes the units without stock from the plan when facilities plan for themselves', async () => {
    const latest = { ...run('run-1', []), strategy: 'INDEPENDENT', unmet: [{ request_id: 201, unmet_units: 1 }] } as OptimizationRunPayload
    day({ transfers: [], latest })
    await open('NETWORK_ADMIN:0')
    openPage('Requests')
    expect(ofRequest(201).getByText('The last plan found no stock for 1 unit.')).toBeInTheDocument()
  })

  it('leaves requests past their deadline out of “without a source”', async () => {
    const latest = { ...run('run-1', []), unmet: [{ request_id: 201, unmet_units: 2 }] } as OptimizationRunPayload
    day({ requests: [request(), request({ id: 202, required_by: inHours(-1) })], transfers: [transfer()], alerts: [alert()], latest })
    await open('NETWORK_ADMIN:0')
    press('See these requests')
    expect(screen.getByRole('checkbox', { name: 'Only without a source (1)' })).toBeChecked()
    expect(screen.queryByRole('article', { name: 'Request 202' })).not.toBeInTheDocument()
  })

  it('shows a request that was just sent, however many are due sooner', async () => {
    day({ requests: Array.from({ length: 12 }, (_, i) => request({ id: 201 + i, required_by: inHours(5 + i) })), transfers: [] })
    await open('NETWORK_ADMIN:0')
    openPage('Requests')
    expect(screen.getAllByRole('article')).toHaveLength(10)
    press('New request')
    choose('Facility', '2')
    fillRequest(/^Routine/)
    press('Send request')
    await screen.findByText(/^Request sent\./)
    await waitFor(() => expect(within(screen.getByRole('article', { name: 'Request 300' })).getByRole('heading')).toHaveFocus())
    expect(screen.getAllByRole('article')).toHaveLength(13)
  })

  it('sends a blood bank home from the admin’s list of requests', async () => {
    day()
    await open('NETWORK_ADMIN:0')
    openPage('Requests')
    viewAs('BLOOD_BANK:1')
    await loaded('North Blood Bank')
    expect(nav().getByRole('button', { name: /^Home/ })).toHaveAttribute('aria-current', 'page')
  })

  it('tells a hospital whom to ask for a recall, because it cannot edit batches', async () => {
    day()
    await open('HOSPITAL:2')
    openMore('How BloodMesh works')
    expect(screen.getByText(/ask the network admin to set it to Quarantined/)).toBeInTheDocument()
    expect(screen.queryByText(/on the stock page/)).not.toBeInTheDocument()
  })
})

describe('the keyboard position', () => {
  const many = Array.from({ length: 12 }, (_, i) => transfer({ id: 10 + i, request_ids: [201 + i] }))
  const requests = many.map((_, i) => request({ id: 201 + i, quantity_requested: 4, quantity_outstanding: 4 }))

  it('goes to the first transfer or request that “Show all” added, and a rejection keeps the list long', async () => {
    day({ requests, transfers: many })
    await open('NETWORK_ADMIN:0')
    const cards = () => screen.getAllByRole('article', { name: /^Transfer/ })
    expect(cards()).toHaveLength(4)
    press('Show all 12')
    await waitFor(() => expect(within(cards()[4]).getAllByRole('button')[0]).toHaveFocus())
    reject(15)
    await waitFor(() => expect(cards()).toHaveLength(11))
    await waitFor(() => expect(within(cards()[5]).getAllByRole('button')[0]).toHaveFocus())

    openPage('Requests')
    press('Show 2 more')
    await waitFor(() => expect(within(screen.getAllByRole('article', { name: /^Request/ })[10]).getByRole('heading', { level: 3 })).toHaveFocus())
  })

  it('is not lost after the first plan, or after closing a call for donors', async () => {
    day({ transfers: [], latest: null, planned: [transfer({ id: 50, run_id: 'run-2' })], alerts: [alert()] })
    await open('NETWORK_ADMIN:0')
    press('Find transfers')
    await screen.findByRole('article', { name: 'Transfer 50' })
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveFocus())
    openPage('Requests')
    const close = ofRequest(201).getByRole('button', { name: 'Donors found' })
    close.focus()
    fireEvent.click(close)
    await waitFor(() => expect(ofRequest(201).queryByRole('button', { name: 'Donors found' })).not.toBeInTheDocument())
    await waitFor(() => expect(ofRequest(201).getByRole('heading', { level: 3 })).toHaveFocus())
  })

  it('goes to the map that was opened', async () => {
    day()
    await open('BLOOD_BANK:1')
    press('Show on map')
    await waitFor(() => expect(screen.getByRole('group', { name: 'Map of this transfer' })).toHaveFocus())
  })

  it('goes to the file when stock is added from one', async () => {
    day()
    await open('BLOOD_BANK:1')
    openPage('Stock')
    press('Add stock')
    press(/from a file/)
    const file = screen.getByLabelText<HTMLInputElement>('Choose a CSV file')
    await waitFor(() => expect(file).toHaveFocus())
    // A corrected file with the same name counts as a new choice only if the old one is gone.
    const cleared = vi.spyOn(file, 'value', 'set')
    // jsdom cannot read files.
    const stock = Object.assign(new File([], 'stock.csv'), { text: async () => 'external_ref\nA-1\nA-2' })
    fireEvent.change(file, { target: { files: [stock] } })
    expect(await screen.findByText('2 rows ready')).toBeInTheDocument()
    fireEvent.click(file)
    expect(cleared).toHaveBeenCalledWith('')
    // Its rows go too, in case no other file is chosen.
    expect(screen.queryByText('2 rows ready')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Update stock' })).toBeDisabled()
  })
})

describe('the plan while nothing has been decided', () => {
  it('names the facility the admin confirms for', async () => {
    day({ transfers: [transfer({ status: 'DISPATCHED' })] })
    await open('NETWORK_ADMIN:0')
    openPlanning()
    expect(await screen.findByText('You are confirming for City Hospital.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Confirm receipt' })).toBeInTheDocument()
  })
})
