import { graphProblem } from '../../lib/graph/microsoft'

// Deletes one of the user's own appointments: DELETE /api/calendar/event?id=…. For a meeting the
// user organizes, Microsoft sends the attendees a cancellation. Blockers and invitations of
// others are refused (see ownEditableEvent). With ?series=1 the whole series of an appointment
// that belongs to one is deleted. An order nobody confirmed goes with its last appointment.
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const { mailbox, client, id, detail } = await ownEditableEvent(event, user.id)
  const series = getQuery(event).series === '1'
  if (series && detail.seriesId === null) refuse('Der Termin gehört zu keiner Serie.')
  // Seen before deleting: afterwards the calendar no longer knows which appointment an order meant.
  const plan = await planRemoval(event, await linksOf(event, user.id, id, series ? detail.seriesId : null))
  try {
    await client.call('DELETE', `/users/${encodeURIComponent(mailbox)}/events/${encodeURIComponent(series ? detail.seriesId! : id)}`)
  }
  catch (e) {
    refuse(graphProblem(e))
  }
  // The customer link goes with it (for one appointment of a series the series keeps its customer).
  await useCalendarCustomers(event).remove(user.id, series ? detail.seriesId! : id)
  return { message: [series ? 'Serie gelöscht.' : 'Termin gelöscht.', ...await applyRemoval(event, plan)].join(' ') }
})
