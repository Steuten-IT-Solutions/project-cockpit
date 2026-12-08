import { GraphError } from '../../lib/graph/client'
import { graphProblem } from '../../lib/graph/microsoft'
import { linkId } from '../../lib/calendar/customers'
import { readEvent, toDetail } from '../../lib/calendar/view'
import { utc } from '../../lib/time'

// Links an appointment of the user's own calendar to a customer, or removes the link:
// PUT /api/calendar/event-customer?id=… with { customerId } (null removes it). Unlike changing
// the appointment, this works for invitations of others too (e.g. a meeting the customer sent),
// because the link stays in the cockpit and Microsoft 365 is not touched. Not for blockers: they
// stand for appointments in another calendar. For an appointment of a series the whole series
// gets the customer.
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const id = getQuery(event).id
  if (typeof id !== 'string' || id === '' || id.length > 512) refuse('Ungültiger Termin.')
  const customerId = await chosenCustomer(event, user, await readObject(event))
  if (customerId === undefined) refuse('Bitte wähle einen Kunden.')
  const { mailbox, client, blockers } = await ownCalendar(event, user.id)
  let detail
  try {
    // Looked up in the user's own mailbox: nobody can link someone else's appointment.
    detail = toDetail(await readEvent(client, mailbox, id), blockers)
  }
  catch (e) {
    if (e instanceof GraphError && (e.status === 404 || e.code === 'ErrorItemNotFound')) refuse('Den Termin gibt es nicht mehr.')
    refuse(graphProblem(e))
  }
  if (detail.blockerOf !== null) refuse('Ein Blocker steht für einen Termin in deinem anderen Kalender; ihm kannst du keinen Kunden zuordnen.')
  const links = useCalendarCustomers(event)
  await links.set(user.id, linkId(id, detail.seriesId), customerId, utc())
  if (customerId === null) await links.remove(user.id, id)
  return { message: customerId === null ? 'Kunde entfernt.' : detail.seriesId ? 'Kunde für die ganze Serie gespeichert.' : 'Kunde gespeichert.' }
})
