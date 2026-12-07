import { createFields, EventInputError, type EventInput, parseEventInput } from '../../lib/calendar/edit'
import { graphProblem } from '../../lib/graph/microsoft'

// A new appointment in the logged-in user's own Microsoft 365 calendar ("Mein Kalender" → Neuer Termin).
// Always the user's own address from the user administration; nobody can write into another calendar.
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
  const { mailbox, client } = await ownCalendar(event, user.id)
  try {
    const created = await client.json<{ id: string, onlineMeeting?: { joinUrl?: string | null } | null }>('POST', `/users/${encodeURIComponent(mailbox)}/events`,
      { json: createFields(input, config.timezone) })
    const parts = [input.repeat === null ? 'Termin angelegt.' : 'Serie angelegt.']
    if (input.attendees !== null && input.attendees.length > 0) parts.push('Microsoft verschickt die Einladungen.')
    // Microsoft may create the appointment without a Teams link (e.g. no Teams for the mailbox); say so instead of pretending.
    if (input.teams && !created.onlineMeeting?.joinUrl) parts.push('Einen Teams-Link hat Microsoft nicht erzeugt; füge ihn bei Bedarf in Outlook hinzu.')
    return { id: created.id, message: parts.join(' ') }
  }
  catch (e) {
    refuse(graphProblem(e))
  }
})
