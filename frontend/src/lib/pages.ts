import type { Role } from '../types/api'

export type Page =
  | 'home'
  | 'request'
  | 'requests'
  | 'stock'
  | 'planning'
  | 'forecast'
  | 'past'
  | 'fees'
  | 'activity'
  | 'settings'
  | 'guide'

/** Tabs of the planning page, in the order in which the network admin tells the story. */
export type PlanningTab = 'plan' | 'forecast' | 'disruption' | 'twin' | 'compare'

export interface PageLink {
  id: Page
  label: string
}

const PAST: PageLink = { id: 'past', label: 'Past transfers' }
const FEES: PageLink = { id: 'fees', label: 'Fees and credits' }
const ACTIVITY: PageLink = { id: 'activity', label: 'Activity log' }
const FORECAST: PageLink = { id: 'forecast', label: 'Shortage forecast' }
const GUIDE: PageLink = { id: 'guide', label: 'How BloodMesh works' }

/** What each role does every day. Everything else it may open is one click further, under More. */
const MAIN: Record<Role, PageLink[]> = {
  HOSPITAL: [
    { id: 'home', label: 'Home' },
    { id: 'stock', label: 'Stock' },
  ],
  BLOOD_BANK: [
    { id: 'home', label: 'Home' },
    { id: 'stock', label: 'Stock' },
  ],
  NETWORK_ADMIN: [
    { id: 'home', label: 'Home' },
    { id: 'requests', label: 'Requests' },
    { id: 'stock', label: 'Stock' },
    { id: 'planning', label: 'Planning' },
  ],
}

const MORE: Record<Role, PageLink[]> = {
  HOSPITAL: [FORECAST, PAST, FEES, ACTIVITY, GUIDE],
  BLOOD_BANK: [FORECAST, PAST, FEES, ACTIVITY, GUIDE],
  NETWORK_ADMIN: [PAST, FEES, ACTIVITY, { id: 'settings', label: 'Network settings' }, GUIDE],
}

/** The API lets only the network admin create a request for a blood bank, so most never have one. */
export const menuFor = (role: Role, hasRequests: boolean) => ({
  main: MAIN[role],
  more: role === 'BLOOD_BANK' && hasRequests ? [{ id: 'requests' as const, label: 'Requests for your site' }, ...MORE[role]] : MORE[role],
})

/** Whether a page is in this role's menu, or opens from a page that is. */
export const canOpen = (role: Role, page: Page) =>
  (page === 'request' && role !== 'BLOOD_BANK') || [...menuFor(role, true).main, ...menuFor(role, true).more].some((p) => p.id === page)

/** The menu entry that stays marked while a page is open. */
export const menuEntry = (role: Role, page: Page): Page => (page !== 'request' ? page : role === 'HOSPITAL' ? 'home' : 'requests')

export const PAGE_COPY: Record<Exclude<Page, 'home'>, { title: string; text: string }> = {
  request: { title: 'Request blood', text: 'Answer four questions, then send.' },
  requests: { title: 'Requests', text: 'What is needed, where it comes from, and what is still missing.' },
  stock: { title: 'Stock', text: 'What is on the shelf, when it expires, and whether it is cleared for use.' },
  planning: { title: 'Planning', text: 'Match requests with stock, look ahead, and test plans before you need them.' },
  forecast: { title: 'Shortage forecast', text: 'What may run short or expire in the next days.' },
  past: { title: 'Past transfers', text: 'Transfers that were received, rejected, cancelled or replaced by a newer plan.' },
  fees: { title: 'Fees and credits', text: 'What facilities owe each other for approved transfers.' },
  activity: { title: 'Activity log', text: 'Who did what, newest first.' },
  settings: { title: 'Network settings', text: 'These apply to everyone who uses the network.' },
  guide: { title: 'How BloodMesh works', text: 'The four steps, and the words you will see.' },
}
