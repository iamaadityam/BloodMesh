import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import App from '../App'
import { loaded, openPage, openPlanning, planResult, refuse, request, run, scoped, sendSos, serve, transfer, viewAs } from '../test/network'
import type { TransferItem } from '../types/api'

// Leaflet cannot draw routes in jsdom.
vi.mock('./NetworkMap', () => ({ NetworkMap: () => null }))

/** An emergency request, which the API calls SOS, is saved and planned in one call. */
describe('an emergency request', () => {
  const sos = (over = {}) => request({ id: 77, quantity_requested: 20, quantity_outstanding: 20, is_sos: true, ...over })
  /** The API answers a hospital's SOS with its own part of the new plan only. */
  const ownPart = (transfers: TransferItem[], unmet = 0) => ({ id: 'run-sos', transfers, unmet: unmet ? [{ request_id: 77, quantity: unmet }] : [] })

  beforeEach(() => window.localStorage.clear())
  afterEach(() => vi.unstubAllGlobals())

  it('shows a hospital its own transfers after an SOS, and no network totals', async () => {
    const old = transfer({ id: 9, run_id: 'run-old', quantity: 1 })
    const mine = transfer({ id: 11, run_id: 'run-sos', request_ids: [77] })
    const theirs = transfer({ id: 12, run_id: 'run-sos', destination_id: 3, request_ids: [202] })
    let transfers = [old]
    let requests = [request()]
    serve((path, method, viewer) => {
      if (path === '/api/requests' && method === 'POST') {
        transfers = [{ ...old, status: 'EXPIRED' }, mine, theirs]
        requests = [...requests, sos()]
        return { request: sos(), run: ownPart([mine], 16) }
      }
      if (path === '/api/requests') return requests
      if (path === '/api/transfers') return scoped(transfers, viewer)
      if (path === '/api/optimization/latest') return run('run-old', [old])
    })

    render(<App />)
    expect(await screen.findByRole('article', { name: 'Transfer 9' })).toBeInTheDocument()

    viewAs('HOSPITAL:2')
    await sendSos()

    expect(await screen.findByText(/The new plan matches 4 of its 20 units, once the transfers are approved/)).toBeInTheDocument()
    const mineCard = within(await screen.findByRole('article', { name: 'Request 77' }))
    expect(mineCard.getAllByRole('listitem')[0]).toHaveTextContent('4 units from North Blood Bank')
    expect(mineCard.getByText('16 units have no source yet.')).toBeInTheDocument()
    // The new plan replaced the proposal for the older request.
    expect(within(screen.getByRole('article', { name: 'Request 201' })).queryByText(/North Blood Bank/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Lake Hospital/, { selector: 'main *' })).not.toBeInTheDocument()
    expect(screen.queryByText(/units matched|of 6 units matched/)).not.toBeInTheDocument()
  })

  it('shows the new transfers of an SOS even if the page cannot be refreshed after it', async () => {
    const mine = transfer({ id: 11, run_id: 'run-sos', request_ids: [77] })
    let sent = false
    serve((path, method) => {
      if (path === '/api/transfers' && !sent) return [transfer({ id: 9, run_id: 'run-old' })]
      if (path === '/api/requests' && method === 'POST') {
        sent = true
        return { request: sos(), run: ownPart([mine]) }
      }
      if (path === '/api/requests' && !sent) return [request()]
      if (path === '/api/optimization/latest') return run('run-old', [])
      return sent ? new Error('offline') : undefined
    })
    render(<App />)
    await loaded('Network today')
    viewAs('HOSPITAL:2')
    expect(within(await screen.findByRole('article', { name: 'Request 201' })).getAllByRole('listitem')[0]).toHaveTextContent('4 units from North Blood Bank')
    await sendSos()
    expect(await screen.findByText(/could not be refreshed: offline/)).toBeInTheDocument()
    expect(within(screen.getByRole('article', { name: 'Request 77' })).getAllByRole('listitem')[0]).toHaveTextContent('4 units from North Blood Bank')
    // The new plan replaced the earlier proposal.
    expect(within(screen.getByRole('article', { name: 'Request 201' })).queryByText(/from North Blood Bank/)).not.toBeInTheDocument()
    expect(screen.getByText(/^Not connected/)).toBeInTheDocument()
  })

  it('names the facility when an SOS finishes after the viewer has changed', async () => {
    let finish: (reply: unknown) => void = () => {}
    serve((path, method) => {
      if (path === '/api/requests' && method === 'POST') return new Promise((resolve) => (finish = resolve))
      if (path === '/api/optimization/latest') return run('run-old', [])
    })
    render(<App />)
    await loaded('Network today')
    viewAs('HOSPITAL:2')
    await sendSos()
    viewAs('HOSPITAL:3')
    openPage('Home')
    await loaded('Lake Hospital')
    finish({ request: sos(), run: ownPart([transfer({ id: 11, run_id: 'run-sos' })]) })

    expect(await screen.findByText('Emergency request #77 for City Hospital was sent.')).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1, name: 'Lake Hospital' })).toBeInTheDocument()
    expect(screen.queryByText(/Emergency request sent\./)).not.toBeInTheDocument()
    expect(screen.queryByRole('article', { name: 'Request 77' })).not.toBeInTheDocument()
  })

  it('says that an SOS request got nothing, whatever the plan does for older requests', async () => {
    serve((path, method) => {
      if (path === '/api/requests' && method === 'POST')
        return { request: sos(), run: ownPart([transfer({ id: 11, run_id: 'run-sos' })], 20) }
      if (path === '/api/optimization/latest') return run('run-old', [])
    })
    render(<App />)
    await loaded('Network today')
    viewAs('HOSPITAL:2')
    await sendSos()
    expect(await screen.findByText(/^Emergency request sent\. The new plan found no stock for it\. Ask donors/)).toBeInTheDocument()
  })

  it.each([
    ['HOSPITAL:2', 'Ask the network admin to find a new plan'],
    ['NETWORK_ADMIN:0', 'Find a new plan on the home page to include it'],
  ])('says that an SOS request is saved when the API could not plan it (%s)', async (viewer, advice) => {
    serve((path, method) => {
      if (path === '/api/requests' && method === 'POST') return { request: sos(), run: null }
      if (path === '/api/optimization/latest') return run('run-old', [])
    })
    render(<App />)
    await loaded('Network today')
    viewAs(viewer)
    if (viewer === 'NETWORK_ADMIN:0') openPage('Requests')
    await sendSos()
    const message = await screen.findByText(/^Emergency request #77 for City Hospital is saved, but no transfer is planned for it\. Do not send it again/)
    expect(message).toHaveTextContent(advice)
  })

  it('says that an SOS request is planned when another plan already covers it', async () => {
    serve((path, method) => {
      if (path === '/api/requests' && method === 'POST') return { request: sos(), run: null }
      if (path === '/api/transfers') return [transfer({ request_ids: [77] })]
      if (path === '/api/optimization/latest') return run('run-old', [])
    })
    render(<App />)
    await loaded('Network today')
    viewAs('HOSPITAL:2')
    await sendSos()
    expect(await screen.findByText('Emergency request #77 for City Hospital is saved, and a plan includes units for it.')).toBeInTheDocument()
    expect(screen.queryByText(/no transfer is planned/)).not.toBeInTheDocument()
  })

  it('shows the admin neither the old plan nor a hospital’s part of the new one', async () => {
    let sent = false
    serve((path, method) => {
      if (path === '/api/requests' && method === 'POST') {
        sent = true
        return { request: sos(), run: ownPart([transfer({ id: 11, run_id: 'run-sos' })], 20) }
      }
      if (path === '/api/optimization/latest') return sent ? new Error('offline') : run('run-old', [])
    })
    render(<App />)
    await loaded('Network today')
    viewAs('HOSPITAL:2')
    await sendSos()
    await screen.findByText(/found no stock for it/)
    viewAs('NETWORK_ADMIN:0')
    expect(await screen.findByText(/^The newest plan could not be loaded/)).toBeInTheDocument()
    openPlanning()
    expect(screen.getByText('Not available')).toBeInTheDocument()
    expect(screen.queryByText(/units matched/)).not.toBeInTheDocument()
    expect(screen.queryByRole('article', { name: 'Transfer 11' })).not.toBeInTheDocument()
  })

  it('loads the whole plan for the admin after a hospital’s SOS replaced it', async () => {
    let latest = run('run-old', [])
    serve((path, method) => {
      if (path === '/api/requests' && method === 'POST') {
        latest = { ...run('run-sos', []), totals: { ...latest.totals, requested: 26 } }
        return { request: sos(), run: ownPart([], 20) }
      }
      if (path === '/api/optimization/latest') return latest
    })
    render(<App />)
    await loaded('Network today')
    viewAs('HOSPITAL:2')
    await sendSos()
    await screen.findByText(/found no stock for it/)
    viewAs('NETWORK_ADMIN:0')
    await loaded('Network today')
    openPlanning()
    expect(await planResult(26)).toBeInTheDocument()
  })

  describe('an SOS request whose answer is a failure', () => {
    /** The API saves the request first. `after` is what the call then answers, and `moves` the transfers it left. */
    const sosThatFails = async (after: () => unknown, { saves = true, moves = [] as TransferItem[], lists = true } = {}) => {
      const stored: unknown[] = []
      let failed = false
      serve((path, method, _viewer, body) => {
        if (path === '/api/optimization/latest') return run('run-old', [])
        if (path === '/api/transfers') return failed ? moves : []
        if (path !== '/api/requests') return undefined
        if (method !== 'POST') return failed && !lists ? new Error('offline') : stored
        failed = true
        // A colleague's request for the same units, which this page has not loaded.
        const four = { quantity_requested: 4, quantity_outstanding: 4 }
        stored.push(sos({ id: 76, ...four }))
        if (saves) stored.push(sos({ ...four, required_by: String(body.required_by).replace('Z', '000') }))
        return after()
      })
      render(<App />)
      await loaded('Network today')
      viewAs('HOSPITAL:2')
      await sendSos()
    }

    it('is reported as saved, so that it is not sent twice', async () => {
      await sosThatFails(() => refuse('The record changed; refresh and retry'))
      expect(await screen.findByText(/Emergency request #77 for City Hospital is saved, but no transfer is planned for it\. Do not send it again/)).toBeInTheDocument()
      expect(screen.queryByText(/refresh and retry|try again/)).not.toBeInTheDocument()
      expect(screen.getByRole('heading', { level: 1, name: 'City Hospital' })).toBeInTheDocument()
    })

    it('is reported as planned when only the answer was lost', async () => {
      await sosThatFails(() => new Error('Failed to fetch'), { moves: [transfer({ request_ids: [77] })] })
      expect(await screen.findByText(/Emergency request #77 for City Hospital is saved, and a plan includes units for it/)).toBeInTheDocument()
    })

    it('is not mistaken for a colleague’s request for the same units, and keeps the form filled in', async () => {
      await sosThatFails(() => new Error('Bad gateway'), { saves: false })
      expect(await screen.findByText('Bad gateway')).toBeInTheDocument()
      expect(screen.queryByText(/Emergency request #/)).not.toBeInTheDocument()
      expect(screen.getByLabelText('Units')).toHaveValue(4)
    })

    it('is reported as uncertain when the request list cannot be read either', async () => {
      await sosThatFails(() => new Error('Failed to fetch'), { lists: false })
      expect(await screen.findByText(/may or may not be saved\. Check your open requests/)).toBeInTheDocument()
    })

    it('leaves the page alone that the user has gone to meanwhile', async () => {
      let answer: () => void = () => {}
      await sosThatFails(() => new Promise((resolve) => (answer = () => resolve(refuse('changed')))))
      openPage('Stock')
      answer()
      expect(await screen.findByText(/Emergency request #77 for City Hospital is saved/)).toBeInTheDocument()
      expect(screen.getByRole('heading', { level: 1, name: 'Stock' })).toBeInTheDocument()
    })
  })
})
