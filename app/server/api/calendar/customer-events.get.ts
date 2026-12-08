import { graphProblem } from '../../lib/graph/microsoft'
import { readLinked, toEvents } from '../../lib/calendar/view'

/** How far ahead the customer page looks. */
const DAYS_AHEAD = 365
/** Most appointments listed. */
const MAX_EVENTS = 50

// The upcoming appointments of one customer in the logged-in user's own Microsoft 365 calendar,
// for the customer page: GET /api/calendar/customer-events?customerId=3. Only the user's own
// links (calendar_event_customers) are read, and only in the user's own mailbox. Customers belong
// to the sales area, so this needs that role. Links of appointments deleted in Outlook are removed.
export default defineEventHandler(async (event) => {
  const user = await requireArea(event, 'sales')
  const customerId = Number(getQuery(event).customerId)
  if (!Number.isInteger(customerId) || customerId < 1) refuse('Ungültiger Kunde.')
  const links = useCalendarCustomers(event)
  const ids = await links.forCustomer(user.id, customerId)
  const calendar = useCalendar(event)
  const { mailbox, blockers } = await calendar.viewContext(user.id)
  // Without own calendar or Microsoft 365 there is nothing to show; the page says why.
  if (mailbox === null) return { events: [], problem: 'Für deinen Benutzer ist keine E-Mail-Adresse eingetragen, daher gibt es keinen Kalender.' }
  if (ids.length === 0) return { events: [], problem: null }
  const client = await calendar.client()
  if (client === null) return { events: [], problem: 'Microsoft 365 ist im Cockpit noch nicht eingerichtet.' }
  const now = Date.now()
  const from = `${new Date(now).toISOString().slice(0, 19)}Z`
  const to = `${new Date(now + DAYS_AHEAD * 86400_000).toISOString().slice(0, 19)}Z`
  let found
  try {
    found = await readLinked(client, mailbox, ids, from, to)
  }
  catch (e) {
    return { events: [], problem: graphProblem(e) }
  }
  for (const id of found.gone) await links.remove(user.id, id)
  const customers = await links.forEvents(user.id, found.events.flatMap(e => [e.id, e.seriesMasterId ?? '']))
  // Only appointments that are (still) this customer's: an appointment of a series may have its own link to another customer.
  const events = toEvents(found.events, blockers, customers).filter(e => e.customer?.id === customerId)
  return { events: events.slice(0, MAX_EVENTS), problem: null }
})
