import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import App from '../App'
import { CHECKS, alert, FACILITIES, card, choose, day, fillRequest, inHours, loaded, openCard, request, transfer, viewAs } from '../test/network'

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

describe('blood that arrives too late', () => {
  /** A blood bank gets no requests, only the planner's note: planned an hour ago, with this much time to spare. */
  const note = (spare: number) => ({
    expected_arrival_at: inHours(-0.85),
    explanation: `Selected North Blood Bank for City Hospital: 4 eligible unit(s), estimated ETA 9 min; source stock after this plan remains 2; deadline margin ${spare} min; expiry margin 48.5 h.`,
  })

  it('tells a blood bank when the units are needed, and puts the soonest first', async () => {
    day({ transfers: [transfer({ ...note(600), checks: CHECKS }), transfer({ id: 11, ...note(200), expiry_margin_hours: 90 })] })
    await open('BLOOD_BANK:1')
    const cards = screen.getAllByRole('article').map((a) => a.getAttribute('aria-label'))
    expect(cards).toEqual(['Transfer 11', 'Transfer 10'])
    expect(within(card(11)).getByText(/^Needed by (today|tomorrow) /)).toBeInTheDocument()
    expect(within(card(11)).getByRole('button', { name: 'Approve transfer' })).toBeEnabled()
  })

  it('stops a blood bank from approving or sending it', async () => {
    day({ transfers: [transfer(note(30)), transfer({ id: 11, status: 'APPROVED', ...note(30) })] })
    await open('BLOOD_BANK:1')
    expect(within(card(10)).getByText('This can no longer arrive before the deadline. Reject it.')).toBeInTheDocument()
    expect(within(card(10)).getByRole('button', { name: 'Approve transfer' })).toBeDisabled()
    const send = openCard(11)
    expect(send.getByText('This can no longer arrive before the deadline. Do not send it. Cancel the transfer instead.')).toBeInTheDocument()
    expect(send.getByRole('button', { name: 'Mark as sent' })).toBeDisabled()
    expect(send.getByRole('button', { name: 'Cancel transfer' })).toBeEnabled()
    fireEvent.click(within(card(11)).getAllByRole('button')[0])
    expect(within(card(11)).getByText('Too late')).toBeInTheDocument()
  })

  it('says nothing about a deadline that nobody has given', async () => {
    day({ transfers: [transfer()] })
    await open('BLOOD_BANK:1')
    expect(screen.queryByText(/^Needed by/)).not.toBeInTheDocument()
    expect(within(card(10)).getByRole('button', { name: 'Approve transfer' })).toBeEnabled()
  })

  it('does not let a hospital wait for approved units that can no longer be sent', async () => {
    const sent = day({ requests: [request({ required_by: inHours(-1), quantity_requested: 4, quantity_outstanding: 0 })], transfers: [transfer({ status: 'APPROVED' })] })
    await open('HOSPITAL:2')
    const own = ofRequest(201)
    expect(own.getByText('The deadline has passed. 4 units did not come.')).toBeInTheDocument()
    expect(own.getAllByRole('listitem')[0]).toHaveTextContent('4 units from North Blood Bank: too late to send')
    expect(own.queryByText(/nothing for you to do/)).not.toBeInTheDocument()
    fireEvent.click(own.getByRole('button', { name: 'Ask again' }))
    expect(screen.getByLabelText('Units')).toHaveValue(4)
    expect(sent).toHaveLength(0)
  })

  it('does not offer to order again what a new plan can still bring in time', async () => {
    const shared = transfer({ quantity: 5, request_ids: [201, 202] })
    day({ requests: [request({ required_by: inHours(16) }), request({ id: 202, required_by: inHours(0.1), quantity_requested: 4, quantity_outstanding: 4 })], transfers: [shared] })
    await open('HOSPITAL:2')
    const later = ofRequest(201)
    expect(later.getByText(/^A transfer above is too late for another request, so it cannot go ahead\. The network admin/)).toBeInTheDocument()
    expect(later.queryByText(/can no longer arrive|nothing for you to do/)).not.toBeInTheDocument()
    expect(later.queryByRole('button', { name: 'Ask again' })).not.toBeInTheDocument()
    expect(ofRequest(202).getByText('4 units can no longer arrive before the deadline.')).toBeInTheDocument()
    expect(ofRequest(202).getByRole('button', { name: 'Ask again' })).toBeInTheDocument()
  })

  it('counts late units and units without a source, and does not say that late ones cover anything', async () => {
    day({ requests: [request({ required_by: inHours(0.1) })], transfers: [transfer()], alerts: [alert({ units_needed: 2, units_awaiting_approval: 4 })] })
    await open('HOSPITAL:2')
    const own = ofRequest(201)
    expect(own.getByText('4 units can no longer arrive before the deadline.')).toBeInTheDocument()
    expect(own.getByText('2 units have no source yet.')).toBeInTheDocument()
    expect(own.getByText('Ask donors for 2 units')).toBeInTheDocument()
    expect(own.queryByText(/Proposed transfers cover/)).not.toBeInTheDocument()
    fireEvent.click(own.getByRole('button', { name: 'Ask again' }))
    expect(screen.getByLabelText('Units')).toHaveValue(6)
  })

  it('still waits for units that are on their way after the deadline', async () => {
    day({ requests: [request({ required_by: inHours(-1), quantity_requested: 4, quantity_outstanding: 0 })], transfers: [transfer({ status: 'DISPATCHED' })] })
    await open('HOSPITAL:2')
    expect(ofRequest(201).queryByRole('button', { name: 'Ask again' })).not.toBeInTheDocument()
    expect(ofRequest(201).getAllByRole('listitem')[0]).toHaveTextContent('on the way')
  })

  it('tells the admin about a request that missed its deadline', async () => {
    day({ requests: [request({ required_by: inHours(-1) })], transfers: [] })
    await open('NETWORK_ADMIN:0')
    expect(screen.getByText('1 request missed its deadline, and 6 units did not come.')).toBeInTheDocument()
    expect(screen.queryByText(/Every open request is covered/)).not.toBeInTheDocument()
  })
})

describe('asking for the right blood', () => {
  it('keeps a special need when it asks again', async () => {
    const sent = day({ requests: [request({ required_by: inHours(-2), required_phenotype_tags: ['KELL_NEG'] })], transfers: [] })
    await open('HOSPITAL:2')
    press('Ask again')
    expect(screen.getByText('Must be Kell negative, as in the first request.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('radio', { name: /^Urgent/ }))
    expect(screen.getByText(/^You are asking for/)).toHaveTextContent('6 units of A positive (A+) red cells (must be Kell negative) for City Hospital')
    press('Send request')
    await waitFor(() => expect(sent.at(-1)).toMatchObject({ path: '/api/requests', body: { required_phenotype_tags: ['KELL_NEG'] } }))
  })

  it('does not carry the special need into the next, new request', async () => {
    const sent = day({ requests: [request({ required_by: inHours(-2), required_phenotype_tags: ['KELL_NEG'] })], transfers: [] })
    await open('HOSPITAL:2')
    press('Ask again')
    press('Cancel')
    press('Request blood')
    expect(screen.queryByText(/Kell negative/)).not.toBeInTheDocument()
    fillRequest(/^Urgent/)
    press('Send request')
    await waitFor(() => expect(sent.at(-1)).toMatchObject({ body: { required_phenotype_tags: [] } }))
  })

  it('names a substitution only on the request that gets another group', async () => {
    const shared = transfer({ blood_group: 'O-', substitution: true, request_ids: [201, 202] })
    day({ requests: [request({ blood_group: 'A-' }), request({ id: 202, blood_group: 'O-', required_by: inHours(30) })], transfers: [shared] })
    await open('HOSPITAL:2')
    expect(ofRequest(201).getAllByRole('listitem')[0]).toHaveTextContent('Not an exact match: A− was requested, O− is sent.')
    expect(ofRequest(202).getAllByRole('listitem')[0]).toHaveTextContent('Exact blood group match.')
  })

  it.each([
    [{ operating_status: 'UNAVAILABLE' }, 'is closed'],
    [{ licence_valid: false }, 'has no valid licence'],
  ])('says that no plan can send blood to a hospital with %o', async (over, reason) => {
    day({ facilities: FACILITIES.map((f) => (f.id === 2 ? { ...f, ...over } : f)), transfers: [] })
    await open('NETWORK_ADMIN:0')
    // The request of the closed hospital is not one that a new plan could help.
    expect(screen.queryByText(/Find a new plan to look for stock/)).not.toBeInTheDocument()
    viewAs('HOSPITAL:2')
    await loaded('City Hospital')
    expect(ofRequest(201).getByText(`No plan can send blood to this facility, because it ${reason}.`)).toBeInTheDocument()
    expect(screen.queryByText(/next plan/)).not.toBeInTheDocument()
    const notice = `City Hospital ${reason}, so BloodMesh cannot send blood there. For blood, contact a supplier directly.`
    expect(screen.getByText(notice)).toBeInTheDocument()
    press('Request blood')
    expect(screen.getByText(notice)).toBeInTheDocument()
    fillRequest(/^Urgent/)
    press('Send request')
    expect(await screen.findByText(`Request saved. No plan can send blood there, because the facility ${reason}.`)).toBeInTheDocument()
  })

  it('points to the time or the urgency when that is what is wrong', async () => {
    const sent = day()
    await open('HOSPITAL:2')
    press('Request blood')
    fillRequest(/^Urgent/)
    choose('Needed within (hours)', '200')
    press('Send request')
    expect(screen.getByText('Enter a time from 1 to 168 hours.')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByLabelText('Needed within (hours)')).toHaveFocus())
    expect(screen.getByLabelText('Needed within (hours)').closest('details')).toHaveAttribute('open')
    expect(screen.getByRole('radio', { name: /^Emergency/ })).not.toHaveAttribute('aria-invalid')
    expect(sent).toHaveLength(0)
  })

  it('asks for the urgency when only a time was entered', async () => {
    day()
    await open('HOSPITAL:2')
    press('Request blood')
    choose('What do you need?', 'RBC')
    choose('Blood group', 'A+')
    choose('Units', '4')
    choose('Needed within (hours)', '12')
    press('Send request')
    expect(screen.getByText('Choose the urgency.')).toBeInTheDocument()
    await waitFor(() => expect(within(screen.getByRole('group', { name: 'Urgency' })).getAllByRole('button')[0]).toHaveFocus())
  })
})
