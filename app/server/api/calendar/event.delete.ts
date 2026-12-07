import { graphProblem } from '../../lib/graph/microsoft'

// Deletes one of the user's own appointments: DELETE /api/calendar/event?id=…. For a meeting the
// user organizes, Microsoft sends the attendees a cancellation. Blockers and invitations of
// others are refused (see ownEditableEvent).
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const { mailbox, client, id } = await ownEditableEvent(event, user.id)
  try {
    await client.call('DELETE', `/users/${encodeURIComponent(mailbox)}/events/${encodeURIComponent(id)}`)
    return { message: 'Termin gelöscht.' }
  }
  catch (e) {
    refuse(graphProblem(e))
  }
})
