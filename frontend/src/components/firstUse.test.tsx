import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import App from '../App'
import { CHECKS, alert, card, choose, day, fillRequest, inHours, loaded, nav, openCard, openMore, openPage, openPlanning, request, run, serve, transfer, viewAs, type Day } from '../test/network'
import type { BloodRequest, OptimizationRunPayload } from '../types/api'

// Leaflet cannot draw routes in jsdom.
vi.mock('./NetworkMap', () => ({ NetworkMap: () => null }))

/** What a person opening the page has to look through: everything that can be pressed or filled in, unless it is folded away. */
const controls = () =>
  [...document.querySelectorAll('button, a[href], input, select, textarea, summary')].filter((el) => {
    if (el.closest('[hidden]') || el.matches('.bm-skip')) return false
    for (let box = el.closest('details:not([open])'); box; box = box.parentElement?.closest('details:not([open])') ?? null) {
      if (el !== box.querySelector(':scope > summary')) return false
    }
    return true
  }).length

const open = async (viewer: 'NETWORK_ADMIN:0' | 'BLOOD_BANK:1' | 'HOSPITAL:2') => {
  render(<App />)
  await loaded('Network today')
  if (viewer === 'NETWORK_ADMIN:0') return
  viewAs(viewer)
  await loaded(viewer === 'BLOOD_BANK:1' ? 'North Blood Bank' : 'City Hospital')
}

beforeEach(() => window.localStorage.clear())
afterEach(() => vi.unstubAllGlobals())

describe('menu', () => {
  it.each([
    ['HOSPITAL:2', ['Home', 'Stock', 'More'], ['Shortage forecast', 'Past transfers', 'Fees and credits', 'Activity log', 'How BloodMesh works']],
    ['BLOOD_BANK:1', ['Home', 'Stock', 'More'], ['Shortage forecast', 'Past transfers', 'Fees and credits', 'Activity log', 'How BloodMesh works']],
    ['NETWORK_ADMIN:0', ['Home', 'Requests', 'Stock', 'Planning', 'More'], ['Past transfers', 'Fees and credits', 'Activity log', 'Network settings', 'How BloodMesh works', 'Reset demo data']],
  ] as const)('gives %s only the pages of its role', async (viewer, main, more) => {
    day({ transfers: [], requests: [], latest: null })
    await open(viewer)
    const names = () => nav().getAllByRole('button').map((b) => b.textContent)
    expect(names()).toEqual(main)
    fireEvent.click(nav().getByRole('button', { name: 'More' }))
    expect(names().slice(main.length)).toEqual(more)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(names()).toEqual(main)
    expect(nav().getByRole('button', { name: 'More' })).toHaveFocus()
  })

  it('takes a viewer home from a page that is not theirs', async () => {
    day()
    await open('NETWORK_ADMIN:0')
    openPlanning('Digital twin')
    expect(screen.getByRole('button', { name: 'Run digital twin' })).toBeInTheDocument()
    viewAs('HOSPITAL:2')
    await loaded('City Hospital')
    expect(screen.queryByRole('button', { name: 'Run digital twin' })).not.toBeInTheDocument()
  })

  it('counts the work that waits for this viewer, and nothing else', async () => {
    day({ transfers: [transfer(), transfer({ id: 11, status: 'APPROVED' }), transfer({ id: 12, status: 'DISPATCHED' })] })
    await open('NETWORK_ADMIN:0')
    expect(nav().getByRole('button', { name: 'Home 1 waiting for you' })).toBeInTheDocument()
    viewAs('BLOOD_BANK:1')
    await loaded('North Blood Bank')
    expect(nav().getByRole('button', { name: 'Home 2 waiting for you' })).toBeInTheDocument()
    viewAs('HOSPITAL:2')
    await loaded('City Hospital')
    expect(nav().getByRole('button', { name: 'Home 1 waiting for you' })).toBeInTheDocument()
  })

  it('shows a blood bank its own requests only if it has any', async () => {
    day({ requests: [request({ institution_id: 1 })] })
    await open('BLOOD_BANK:1')
    openMore('Requests for your site')
    // The API gives a blood bank only what it sends, so the page must not claim that nothing is matched.
    expect(screen.getByText('The network admin finds stock for this request and follows its transfers.')).toBeInTheDocument()
    expect(screen.queryByText(/No stock is matched/)).not.toBeInTheDocument()
  })

  it('says in every view that this is a demo and that staff decide', async () => {
    day()
    await open('NETWORK_ADMIN:0')
    const text = 'Demo with synthetic data. Staff approve every transfer. Clinical decisions stay with care teams.'
    for (const [viewer, title] of [['BLOOD_BANK:1', 'North Blood Bank'], ['HOSPITAL:2', 'City Hospital'], ['NETWORK_ADMIN:0', 'Network today']]) {
      viewAs(viewer)
      await loaded(title)
      expect(screen.getByRole('note')).toHaveTextContent(text)
    }
  })
})

describe('how much there is to look through', () => {
  const busy: Day = {
    requests: Array.from({ length: 12 }, (_, i) => request({ id: 201 + i, required_by: inHours(5 + i) })),
    transfers: Array.from({ length: 26 }, (_, i) => transfer({ id: 10 + i, request_ids: [201 + (i % 12)], checks: CHECKS })),
    alerts: [alert(), alert({ id: 4, request_id: 202 })],
  }

  it.each([
    ['HOSPITAL:2', [['Home', 32], ['Stock', 10], ['Request blood', 15]]],
    ['BLOOD_BANK:1', [['Home', 18], ['Stock', 20]]],
    ['NETWORK_ADMIN:0', [['Home', 20], ['Requests', 32], ['Stock', 22]]],
  ] as const)('keeps the pages of %s short on a busy day', async (viewer, pages) => {
    day(busy)
    await open(viewer)
    for (const [name, most] of pages) {
      if (name === 'Request blood') {
        openPage('Home')
        fireEvent.click(screen.getByRole('button', { name }))
      } else openPage(name)
      expect(controls(), name).toBeLessThanOrEqual(most)
    }
  })

  it('starts a long plan with a few transfers, and shows the rest when asked', async () => {
    day(busy)
    await open('NETWORK_ADMIN:0')
    openPlanning()
    const rows = () => within(screen.getByRole('list', { name: 'Transfers in this plan' })).getAllByRole('listitem')
    expect(rows()).toHaveLength(8)
    expect(controls()).toBeLessThanOrEqual(32)
    fireEvent.click(screen.getByRole('button', { name: 'Show all 26' }))
    expect(rows()).toHaveLength(26)
    await waitFor(() => expect(rows()[8].querySelector('button')).toHaveFocus())
  })

  it('opens one transfer at a time', async () => {
    day(busy)
    await open('BLOOD_BANK:1')
    expect(screen.getAllByRole('button', { name: 'Approve transfer' })).toHaveLength(1)
    openCard(12)
    expect(screen.getAllByRole('button', { name: 'Approve transfer' })).toHaveLength(1)
    expect(within(card(12)).getByRole('button', { name: 'Approve transfer' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Show all 26' })).toBeInTheDocument()
  })
})

describe('introduction', () => {
  it('marks the viewer’s own steps, and stays hidden for a role that has hidden it', async () => {
    day()
    await open('HOSPITAL:2')
    const intro = within(screen.getByRole('region', { name: 'How it works' }))
    expect(intro.getAllByRole('listitem').filter((li) => li.textContent?.endsWith('(you)')).map((li) => li.textContent)).toEqual([
      'A hospital asks for blood. (you)',
      'The hospital checks it and confirms receipt. (you)',
    ])
    fireEvent.click(intro.getByRole('button', { name: 'Hide' }))
    expect(screen.queryByRole('region', { name: 'How it works' })).not.toBeInTheDocument()
    viewAs('BLOOD_BANK:1')
    await loaded('North Blood Bank')
    expect(screen.getByRole('region', { name: 'How it works' })).toBeInTheDocument()
    viewAs('HOSPITAL:2')
    await loaded('City Hospital')
    expect(screen.queryByRole('region', { name: 'How it works' })).not.toBeInTheDocument()
    openMore('How BloodMesh works')
    expect(screen.getByText('A hospital asks for blood. (you)')).toBeInTheDocument()
  })
})

describe('asking for blood', () => {
  const form = async () => {
    const sent = day({ requests: [], transfers: [], latest: null })
    await open('HOSPITAL:2')
    fireEvent.click(screen.getByRole('button', { name: 'Request blood' }))
    return sent
  }

  it('chooses nothing in advance, and says what is missing', async () => {
    const sent = await form()
    for (const label of ['What do you need?', 'Blood group', 'Units']) expect(screen.getByLabelText(label)).toHaveDisplayValue(label === 'Units' ? '' : 'Choose')
    for (const soon of screen.getAllByRole('radio')) expect(soon).not.toBeChecked()

    fireEvent.click(screen.getByRole('button', { name: 'Send request' }))
    for (const text of ['Choose what you need.', 'Choose a blood group.', 'Enter a number from 1 to 50.', 'Choose how soon you need it.']) expect(screen.getByText(text)).toBeInTheDocument()
    await waitFor(() => expect(screen.getByLabelText('What do you need?')).toHaveFocus())
    expect(sent).toHaveLength(0)
  })

  it.each([
    [/^Emergency/, 'Send emergency request', { urgency: 'CRITICAL', is_sos: true }, 8],
    [/^Urgent/, 'Send request', { urgency: 'URGENT', is_sos: false }, 24],
    [/^Routine/, 'Send request', { urgency: 'ROUTINE', is_sos: false }, 72],
  ])('sends what was chosen (%s)', async (soon, button, expected, hours) => {
    const sent = await form()
    fillRequest(soon)
    expect(screen.getByText(/^You are asking for/)).toHaveTextContent(/4 units of A positive.* red cells for City Hospital, needed by/)
    // Everyone's unapproved proposals are at stake, so an emergency says so before it is sent.
    expect(screen.queryAllByText(/replaces proposed transfers across the network/)).toHaveLength(expected.is_sos ? 1 : 0)
    fireEvent.click(screen.getByRole('button', { name: button }))
    await waitFor(() => expect(sent).toHaveLength(1))
    expect(sent[0].body).toMatchObject({ institution_id: 2, component: 'RBC', blood_group: 'A+', quantity: 4, ...expected })
    const left = (new Date(String(sent[0].body.required_by)).getTime() - Date.now()) / 3_600_000
    expect(left).toBeGreaterThan(hours - 0.1)
    expect(left).toBeLessThanOrEqual(hours)
    await loaded('City Hospital')
  })

  it('takes another time and urgency under the presets', async () => {
    const sent = await form()
    fillRequest(/^Routine/)
    choose('Needed within (hours)', '30')
    fireEvent.click(screen.getByRole('button', { name: 'Critical' }))
    for (const soon of screen.getAllByRole('radio')) expect(soon).not.toBeChecked()
    fireEvent.click(screen.getByRole('button', { name: 'Send request' }))
    await waitFor(() => expect(sent).toHaveLength(1))
    expect(sent[0].body).toMatchObject({ urgency: 'CRITICAL', is_sos: false })
  })

  it('says what happens next, and points to the new request', async () => {
    let requests: BloodRequest[] = []
    serve((path, method, _viewer, body) => {
      if (path !== '/api/requests') return undefined
      if (method === 'GET') return requests
      requests = [request({ id: 300, ...(body as object), quantity_requested: 4, quantity_outstanding: 4 })]
      return requests[0]
    })
    await open('HOSPITAL:2')
    fireEvent.click(screen.getByRole('button', { name: 'Request blood' }))
    fillRequest(/^Urgent/)
    fireEvent.click(screen.getByRole('button', { name: 'Send request' }))
    expect(await screen.findByText('Request sent. Next: the network admin looks for matching stock.')).toBeInTheDocument()
    await waitFor(() => expect(within(screen.getByRole('article', { name: 'Request 300' })).getByRole('heading')).toHaveFocus())
  })

  it('fills in a request again whose deadline has passed, except for the time', async () => {
    day({ requests: [request({ required_by: inHours(-2) })], transfers: [] })
    await open('HOSPITAL:2')
    expect(screen.getByText('The deadline has passed. 6 units did not come.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Ask again' }))
    expect(screen.getByLabelText('What do you need?')).toHaveValue('RBC')
    expect(screen.getByLabelText('Blood group')).toHaveValue('A+')
    expect(screen.getByLabelText('Units')).toHaveValue(6)
    for (const soon of screen.getAllByRole('radio')) expect(soon).not.toBeChecked()
  })
})

describe('what staff see beside a decision', () => {
  const facts = (id: number) => {
    const text = card(id).textContent
    expect(text).toMatch(/Exact blood group match|Not an exact blood group match/)
    expect(text).toMatch(/left before expiry on arrival/)
    expect(text).toMatch(/by road/)
    expect(text).toMatch(/All 3 safety checks passed|safety checks failed/)
  }

  it('shows the safety facts beside approving, sending and receiving, and names the next step', async () => {
    const sent = day()
    await open('BLOOD_BANK:1')
    facts(10)
    fireEvent.click(within(card(10)).getByRole('radio', { name: 'No fee, City Hospital owes you 4 units back' }))
    fireEvent.click(within(card(10)).getByRole('button', { name: 'Approve transfer' }))
    expect(await screen.findByText('Approved: 4 units of A+ red cells to City Hospital. Next: mark it as sent when it leaves.')).toBeInTheDocument()
    expect(sent.at(-1)).toMatchObject({ path: '/api/transfers/10/approve', body: { settlement: 'CREDIT' } })

    const send = openCard(10)
    facts(10)
    expect(send.getByText(/^Take the units from batch #101\. Mark them as sent only when the cold chain, the packaging and the documents are in order\.$/)).toBeInTheDocument()
    fireEvent.click(send.getByRole('button', { name: 'Mark as sent' }))
    expect(await screen.findByText(/^Marked as sent: .* Next: the hospital confirms receipt\.$/)).toBeInTheDocument()

    viewAs('HOSPITAL:2')
    await loaded('City Hospital')
    facts(10)
    expect(within(card(10)).getByText(/^Confirm only when the units are here and you have checked the bags, their temperature and the documents\. If something is wrong, do not confirm\./)).toBeInTheDocument()
    fireEvent.click(within(card(10)).getByRole('button', { name: 'Confirm receipt' }))
    expect(await screen.findByText(/^Received: .* The units are now in your stock\.$/)).toBeInTheDocument()
  })

  it('charges the fee unless something else is chosen, and shows the amount', async () => {
    const sent = day()
    await open('NETWORK_ADMIN:0')
    expect(within(card(10)).getByText('You are deciding for North Blood Bank.')).toBeInTheDocument()
    expect(within(card(10)).getByRole('radio', { name: 'Charge the handling fee, ₹480' })).toBeChecked()
    fireEvent.click(within(card(10)).getByRole('button', { name: 'Approve transfer' }))
    await waitFor(() => expect(sent.at(-1)).toMatchObject({ body: { settlement: 'FEE' } }))
  })

  it('names a failed check and a substitution on the closed card as well', async () => {
    const checks = [{ name: 'deadline', passed: false }, ...CHECKS.slice(0, 2)]
    day({ transfers: [transfer({ expiry_margin_hours: 90 }), transfer({ id: 11, substitution: true, checks, expiry_margin_hours: 95 })] })
    await open('BLOOD_BANK:1')
    expect(within(card(11)).queryByRole('button', { name: 'Approve transfer' })).not.toBeInTheDocument()
    expect(within(card(11)).getByText('Safety check failed')).toBeInTheDocument()
    expect(within(card(11)).getByText('Not an exact match')).toBeInTheDocument()
    const opened = openCard(11)
    expect(opened.getByText('1 of 3 safety checks failed')).toBeInTheDocument()
    expect(opened.getAllByText('Would arrive after the deadline').length).toBeGreaterThan(0)
  })

  it('does not offer to approve what would arrive too late, or while approvals are paused', async () => {
    day({ requests: [request({ required_by: inHours(0.1) })] })
    await open('NETWORK_ADMIN:0')
    expect(within(card(10)).getByText(/^This can no longer arrive before the deadline/)).toBeInTheDocument()
    expect(within(card(10)).getByRole('button', { name: 'Approve transfer' })).toBeDisabled()
  })

  it('lets staff reject but not approve while approvals are paused', async () => {
    day({ shadow: true })
    await open('BLOOD_BANK:1')
    expect(screen.getByText(/^The network admin has paused approvals\./)).toBeInTheDocument()
    expect(within(card(10)).queryByRole('button', { name: 'Approve transfer' })).not.toBeInTheDocument()
    expect(within(card(10)).getByRole('button', { name: 'Reject' })).toBeInTheDocument()
  })

  it('asks before it rejects or cancels, and keeps everything on “Keep it”', async () => {
    const sent = day({ transfers: [transfer(), transfer({ id: 11, status: 'APPROVED' })] })
    await open('BLOOD_BANK:1')
    fireEvent.click(within(card(10)).getByRole('button', { name: 'Reject' }))
    const question = 'Reject this transfer? This cannot be undone. The request stays open and needs another source.'
    expect(within(card(10)).getByText(question)).toHaveFocus()
    fireEvent.click(within(card(10)).getByRole('button', { name: 'Keep it' }))
    await waitFor(() => expect(within(card(10)).getByRole('button', { name: 'Reject' })).toHaveFocus())
    fireEvent.click(within(card(11)).getByRole('button', { name: 'Cancel transfer' }))
    expect(sent).toHaveLength(0)
    fireEvent.click(within(card(11)).getByRole('button', { name: 'Yes, cancel it' }))
    await waitFor(() => expect(sent.at(-1)?.path).toBe('/api/transfers/11/cancel'))
  })
})

describe('what is still missing', () => {
  it('tells the admin which requests no plan has looked at, before anything is approved', async () => {
    day({ requests: [request(), request({ id: 202, institution_id: 3, quantity_outstanding: 3, required_by: inHours(5) })] })
    await open('NETWORK_ADMIN:0')
    expect(screen.getByText('1 open request has no proposed transfer.')).toBeInTheDocument()
    expect(screen.getByText(/3 units of A\+ red cells for Lake Hospital, needed by .*Find a new plan to look for stock\./)).toBeInTheDocument()
    // Deciding on this plan can wait, so no card opens by itself.
    expect(screen.queryByRole('button', { name: 'Approve transfer' })).not.toBeInTheDocument()
  })

  it('leads from the units without a source to those requests, and to the donors who can give', async () => {
    const latest = { ...run('run-1', [transfer()]), unmet: [{ request_id: 201, unmet_units: 2 }] } as OptimizationRunPayload
    day({ requests: [request(), request({ id: 202, required_by: inHours(5) })], transfers: [transfer(), transfer({ id: 11, request_ids: [202], quantity: 6 })], alerts: [alert()], latest })
    await open('NETWORK_ADMIN:0')
    expect(screen.getByText('2 units have no source yet')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'See these requests' }))
    await loaded('Requests')
    expect(screen.getByRole('checkbox', { name: 'Only without a source (1)' })).toBeChecked()
    expect(screen.queryByRole('article', { name: 'Request 202' })).not.toBeInTheDocument()
    const missing = within(screen.getByRole('article', { name: 'Request 201' }))
    expect(missing.getByText('2 units have no source yet.')).toBeInTheDocument()
    expect(missing.getByText('A+, A−, O+, O−')).toBeInTheDocument()
    expect(missing.getByRole('button', { name: 'Donors found' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('checkbox', { name: /^Only without a source/ }))
    expect(screen.getByRole('article', { name: 'Request 202' })).toBeInTheDocument()
  })

  it('does not say that nothing is left to do while units have no source', async () => {
    day({ requests: [request()], transfers: [transfer()] })
    await open('HOSPITAL:2')
    const own = within(screen.getByRole('article', { name: 'Request 201' }))
    expect(own.getByText('2 units have no source yet.')).toBeInTheDocument()
    expect(own.queryByText(/nothing for you to do/)).not.toBeInTheDocument()
  })

  it('says who has to act next, also when a hospital supplies the units', async () => {
    day({
      requests: [request({ quantity_requested: 10, quantity_outstanding: 8 })],
      transfers: [transfer(), transfer({ id: 11, source_id: 3 }), transfer({ id: 12, quantity: 2, status: 'APPROVED' })],
    })
    await open('HOSPITAL:2')
    const own = within(screen.getByRole('article', { name: 'Request 201' }))
    const lines = own.getAllByRole('listitem').map((li) => li.textContent)
    expect(lines.some((l) => l?.startsWith('4 units from North Blood Bank: waiting for them to approve'))).toBe(true)
    expect(lines.some((l) => l?.startsWith('4 units from Lake Hospital: waiting for the network admin to approve'))).toBe(true)
    expect(lines.some((l) => l?.startsWith('2 units from North Blood Bank: approved, they are preparing it'))).toBe(true)
    expect(own.getByText('There is nothing for you to do until the units arrive.')).toBeInTheDocument()
  })
})

describe('at a glance', () => {
  const glance = () => within(screen.getByRole('complementary', { name: 'At a glance' }))

  it.each([['HOSPITAL:2'], ['BLOOD_BANK:1'], ['NETWORK_ADMIN:0']] as const)('marks the header of %s as a demo, once', async (viewer) => {
    day()
    await open(viewer)
    expect(document.querySelector('.bm-masthead')).toHaveTextContent('Demo data')
    expect(screen.getAllByText('Demo data')).toHaveLength(1)
    openPage('Stock')
    expect(screen.getAllByText('Demo data')).toHaveLength(1)
  })

  it('says how far the requests are', async () => {
    day()
    await open('NETWORK_ADMIN:0')
    expect(glance().getByRole('img', { name: '6 units: 0 received, 0 approved or on the way, 4 waiting for approval, 2 no source yet' })).toBeInTheDocument()
  })

  it('does not report a gap before the first plan', async () => {
    day({ transfers: [], latest: null })
    await open('NETWORK_ADMIN:0')
    expect(glance().getByText('Not planned yet')).toBeInTheDocument()
    expect(glance().queryByText('No source yet')).not.toBeInTheDocument()
    openPage('Requests')
    const own = within(screen.getByRole('article', { name: 'Request 201' }))
    expect(own.getByText('No plan has looked for these units yet.')).toBeInTheDocument()
    expect(own.queryByText(/without a source/)).not.toBeInTheDocument()
  })

  it('shows a request’s units by where they stand', async () => {
    day({ requests: [request({ quantity_requested: 10, quantity_fulfilled: 1, quantity_outstanding: 7 })], transfers: [transfer(), transfer({ id: 12, quantity: 2, status: 'APPROVED' })] })
    await open('HOSPITAL:2')
    const own = within(screen.getByRole('article', { name: 'Request 201' }))
    expect(own.getByText('1 of 10 units received')).toBeInTheDocument()
    for (const part of ['2 approved or on the way', '4 waiting for approval', '3 without a source']) expect(own.getByText(part)).toBeInTheDocument()
  })

  it('does not tell a hospital that its new request has no source before anyone has looked', async () => {
    day({ transfers: [] })
    await open('HOSPITAL:2')
    expect(glance().getByText('Not planned yet')).toBeInTheDocument()
    expect(glance().queryByText('No source yet')).not.toBeInTheDocument()
    const own = within(screen.getByRole('article', { name: 'Request 201' }))
    expect(own.getByText(/^No stock is matched yet\./)).toBeInTheDocument()
    expect(own.queryByText(/without a source/)).not.toBeInTheDocument()
  })

  it('counts a request that missed its deadline, like the list beside it', async () => {
    day({ requests: [request(), request({ id: 202, required_by: inHours(-1) })] })
    await open('HOSPITAL:2')
    expect(screen.getByText(/^2 open requests\./)).toBeInTheDocument()
    expect(glance().getByText('Missing or too late').closest('div')).toHaveTextContent('8')
    expect(glance().getByRole('img', { name: /^12 units:/ })).toBeInTheDocument()
  })

  it('points to a new plan when what is proposed can no longer arrive in time', async () => {
    day({ requests: [request({ required_by: inHours(0.1) })] })
    await open('NETWORK_ADMIN:0')
    expect(screen.getByText('1 proposed transfer can no longer arrive in time.')).toBeInTheDocument()
    expect(within(card(10)).queryByRole('radio')).not.toBeInTheDocument()
  })
})
