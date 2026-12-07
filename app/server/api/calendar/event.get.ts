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
  const calendar = useCalendar(event)
  const { mailbox, blockers } = await calendar.viewContext(user.id)
  if (mailbox === null) refuse('Für deinen Benutzer ist keine E-Mail-Adresse eingetragen.')
  const client = await calendar.client()
  if (client === null) refuse('Microsoft 365 ist im Cockpit noch nicht eingerichtet. Frag einen Super-Benutzer.')
  try {
    return toDetail(await readEvent(client, mailbox, id), blockers)
  }
  catch (e) {
    if (e instanceof GraphError && (e.status === 404 || e.code === 'ErrorItemNotFound')) refuse('Den Termin gibt es nicht mehr.')
    refuse(graphProblem(e))
  }
})
