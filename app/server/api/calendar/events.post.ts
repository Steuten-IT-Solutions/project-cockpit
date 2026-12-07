import { EventInputError, parseEventInput, toGraph } from '../../lib/calendar/edit'
import { graphProblem } from '../../lib/graph/microsoft'

// A new appointment in the logged-in user's own Microsoft 365 calendar ("Mein Kalender" → Neuer Termin).
// Always the user's own address from the user administration; nobody can write into another calendar.
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const body = await readObject(event)
  const { config } = useCockpit(event)
  let fields: Record<string, unknown>
  try {
    fields = toGraph(parseEventInput(body), config.timezone)
  }
  catch (e) {
    if (e instanceof EventInputError) refuse(e.message)
    throw e
  }
  const { mailbox, client } = await ownCalendar(event, user.id)
  try {
    const created = await client.json<{ id: string }>('POST', `/users/${encodeURIComponent(mailbox)}/events`, { json: fields })
    return { id: created.id, message: 'Termin angelegt.' }
  }
  catch (e) {
    refuse(graphProblem(e))
  }
})
