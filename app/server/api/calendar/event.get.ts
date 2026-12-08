import { GraphError } from '../../lib/graph/client'
import { graphProblem } from '../../lib/graph/microsoft'
import { readEvent, toDetail } from '../../lib/calendar/view'

// One appointment of the logged-in user's own Microsoft 365 calendar, for the appointment card
// on "Mein Kalender": GET /api/calendar/event?id=…. The id is looked up in the user's own
// mailbox only, so nobody can read someone else's appointment with it.
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const id = getQuery(event).id
  if (typeof id !== 'string' || id === '' || id.length > 512) refuse('Ungültiger Termin.')
  const { mailbox, client, blockers, series } = await ownCalendar(event, user.id)
  try {
    const found = await readEvent(client, mailbox, id)
    const customers = seesCustomers(user) ? await useCalendarCustomers(event).forEvents(user.id, [found.id, found.seriesMasterId ?? '']) : new Map()
    return toDetail(found, blockers, series, customers)
  }
  catch (e) {
    if (e instanceof GraphError && (e.status === 404 || e.code === 'ErrorItemNotFound')) refuse('Den Termin gibt es nicht mehr.')
    refuse(graphProblem(e))
  }
})
