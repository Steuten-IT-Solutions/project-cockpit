import { graphProblem } from '../../lib/graph/microsoft'

// Deletes one of the user's own appointments: DELETE /api/calendar/event?id=…. For a meeting the
// user organizes, Microsoft sends the attendees a cancellation. Blockers and invitations of
// others are refused (see ownEditableEvent). With ?series=1 the whole series of an appointment
// that belongs to one is deleted.
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const { mailbox, client, id, detail } = await ownEditableEvent(event, user.id)
  const series = getQuery(event).series === '1'
  if (series && detail.seriesId === null) refuse('Der Termin gehört zu keiner Serie.')
  try {
    await client.call('DELETE', `/users/${encodeURIComponent(mailbox)}/events/${encodeURIComponent(series ? detail.seriesId! : id)}`)
    return { message: series ? 'Serie gelöscht.' : 'Termin gelöscht.' }
  }
  catch (e) {
    refuse(graphProblem(e))
  }
})
