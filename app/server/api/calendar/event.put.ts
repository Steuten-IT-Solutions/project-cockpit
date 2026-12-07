import { type EventInput, EventInputError, parseEventInput, toGraph } from '../../lib/calendar/edit'
import { setFeedExcluded } from '../../lib/calendar/feed'
import { graphProblem } from '../../lib/graph/microsoft'

// Changes one of the user's own appointments: PUT /api/calendar/event?id=…. Blockers and other
// people's invitations are refused (see ownEditableEvent). The text is only replaced when the
// form sends it, so an untouched text keeps its formatting.
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const body = await readObject(event)
  const { config } = useCockpit(event)
  let input: EventInput
  try {
    input = parseEventInput(body)
  }
  catch (e) {
    if (e instanceof EventInputError) refuse(e.message)
    throw e
  }
  const { mailbox, client, id, detail } = await ownEditableEvent(event, user.id)
  const events = `/users/${encodeURIComponent(mailbox)}/events`
  try {
    await client.call('PATCH', `${events}/${encodeURIComponent(id)}`, { json: toGraph(input, config.timezone) })
    if (input.feedExcluded !== null && input.feedExcluded !== detail.feedExcluded) {
      await setFeedExcluded(client, mailbox, detail.seriesId ?? id, detail.seriesId !== null, input.feedExcluded)
    }
    return { message: 'Termin gespeichert.' }
  }
  catch (e) {
    refuse(graphProblem(e))
  }
})
