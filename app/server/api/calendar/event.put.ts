import { withKind } from '#shared/lib/calendar'
import { type EventInput, EventInputError, parseEventInput, toGraph, withFeedExcluded } from '../../lib/calendar/edit'
import { changeCategories } from '../../lib/calendar/feed'
import { graphProblem } from '../../lib/graph/microsoft'
import { linkId } from '../../lib/calendar/customers'
import { utc } from '../../lib/time'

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
  const customerId = await chosenCustomer(event, user, body)
  const { mailbox, client, id, detail } = await ownEditableEvent(event, user.id)
  const events = `/users/${encodeURIComponent(mailbox)}/events`
  try {
    const fields = toGraph(input, config.timezone)
    // Made a "Teams" appointment: ask Microsoft for a Teams meeting, as when creating one.
    if ((input.kind === undefined ? detail.kind : input.kind) === 'Teams' && detail.joinUrl === null) Object.assign(fields, { isOnlineMeeting: true, onlineMeetingProvider: 'teamsForBusiness' })
    await client.call('PATCH', `${events}/${encodeURIComponent(id)}`, { json: fields })
    // "Nicht im Kalender-Link" and the kind are Outlook categories; for an appointment of a series both apply to the whole series.
    const feedChanged = input.feedExcluded !== null && input.feedExcluded !== detail.feedExcluded
    const kindChanged = input.kind !== undefined && input.kind !== detail.kind
    if (feedChanged || kindChanged) {
      await changeCategories(client, mailbox, detail.seriesId ?? id, detail.seriesId !== null, (categories) => {
        let next = feedChanged ? withFeedExcluded(categories, input.feedExcluded!) : categories
        if (kindChanged) next = withKind(next, input.kind!)
        return next
      })
    }
  }
  catch (e) {
    refuse(graphProblem(e))
  }
  if (customerId !== undefined) {
    // For an appointment of a series the customer belongs to the whole series (like "Nicht im Kalender-Link").
    const links = useCalendarCustomers(event)
    await links.set(user.id, linkId(id, detail.seriesId), customerId, utc())
    if (customerId === null) await links.remove(user.id, id)
  }
  return { message: 'Termin gespeichert.' }
})
