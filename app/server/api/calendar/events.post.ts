import { createFields, EventInputError, type EventInput, parseEventInput } from '../../lib/calendar/edit'
import { graphProblem } from '../../lib/graph/microsoft'
import { utc } from '../../lib/time'

// A new appointment in the logged-in user's own Microsoft 365 calendar ("Mein Kalender" → Neuer Termin).
// Always the user's own address from the user administration; nobody can write into another calendar.
// With customerId (users with the sales role) the appointment is linked to that customer.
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
  // Checked before Microsoft gets the appointment, so a wrong customer does not leave one without it.
  const customerId = await chosenCustomer(event, user, body)
  const { mailbox, client } = await ownCalendar(event, user.id)
  let created: { id: string, onlineMeeting?: { joinUrl?: string | null } | null }
  try {
    created = await client.json<{ id: string, onlineMeeting?: { joinUrl?: string | null } | null }>('POST', `/users/${encodeURIComponent(mailbox)}/events`,
      { json: createFields(input, config.timezone) })
  }
  catch (e) {
    refuse(graphProblem(e))
  }
  // For a series Microsoft answers with the series itself, which is where its customer is kept.
  if (typeof customerId === 'number') await useCalendarCustomers(event).set(user.id, created.id, customerId, utc())
  const parts = [input.repeat === null ? 'Termin angelegt.' : 'Serie angelegt.']
  if (input.attendees !== null && input.attendees.length > 0) parts.push('Microsoft verschickt die Einladungen.')
  // Microsoft may create the appointment without a Teams link (e.g. no Teams for the mailbox); say so instead of pretending.
  if (input.teams && !created.onlineMeeting?.joinUrl) parts.push('Einen Teams-Link hat Microsoft nicht erzeugt; füge ihn bei Bedarf in Outlook hinzu.')
  return { id: created.id, message: parts.join(' ') }
})
