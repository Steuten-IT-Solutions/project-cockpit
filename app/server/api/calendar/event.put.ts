import { EventInputError, parseEventInput, toGraph } from '../../lib/calendar/edit'
import { graphProblem } from '../../lib/graph/microsoft'

// Changes one of the user's own appointments: PUT /api/calendar/event?id=…. Blockers and other
// people's invitations are refused (see ownEditableEvent). The text is only replaced when the
// form sends it, so an untouched text keeps its formatting.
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
  const { mailbox, client, id } = await ownEditableEvent(event, user.id)
  try {
    await client.call('PATCH', `/users/${encodeURIComponent(mailbox)}/events/${encodeURIComponent(id)}`, { json: fields })
    return { message: 'Termin gespeichert.' }
  }
  catch (e) {
    refuse(graphProblem(e))
  }
})
