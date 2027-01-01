import { isEmail } from '#shared/lib/erp'
import { customerOf } from '../../lib/calendar/customers'
import { readEvent, toDetail } from '../../lib/calendar/view'
import { LINK_DAYS, signatureFromBody, SignatureRepository } from '../../lib/erp/signatures'
import { GraphError } from '../../lib/graph/client'
import { graphProblem } from '../../lib/graph/microsoft'
import { utc } from '../../lib/time'

// Makes the order for an appointment with a private customer and mails the link to confirm it:
// POST /api/calendar/event-order?id=… with { subject, price, to }. With { onsite: true } nothing is
// mailed: the customer signs on the user's device (pages/erp/sign.vue, with the returned id). A consumer needs the papers and
// the withdrawal notice before each new contract (Art. 246a EGBGB); companies do not. When the
// appointment is comes from the user's own mailbox, not from the browser.
export default defineEventHandler(async (event) => {
  const user = await requireArea(event, 'sales')
  const id = getQuery(event).id
  if (typeof id !== 'string' || id === '' || id.length > 512) refuse('Ungültiger Termin.')
  const body = await readObject(event)
  const { mailbox, client, blockers } = await ownCalendar(event, user.id)
  let detail
  try {
    detail = toDetail(await readEvent(client, mailbox, id), blockers)
  }
  catch (e) {
    if (e instanceof GraphError && (e.status === 404 || e.code === 'ErrorItemNotFound')) refuse('Den Termin gibt es nicht mehr.')
    refuse(graphProblem(e))
  }
  if (detail.end <= utc()) refuse('Der Termin ist schon vorbei.')
  const linked = customerOf(await useCalendarCustomers(event).forEvents(user.id, [id, detail.seriesId ?? '']), id, detail.seriesId)
  if (linked === null) refuse('Ordne dem Termin zuerst einen Kunden zu.')
  const erp = useErp(event)
  if ((await erp.master.customer(linked.id))?.kind !== 'private') refuse('Nur Privatkunden bestätigen einen Auftrag je Termin.')
  const input = signatureFromBody({ kind: 'job', customerId: linked.id, subject: body.subject, price: body.price })
  if (typeof input === 'string') refuse(input)
  const signatures = new SignatureRepository(erp.pool)
  const existing = await signatures.forAppointment(id, linked.id)
  if (existing !== null && existing.withdrawnAt === null) refuse('Für diesen Termin gibt es schon einen Auftrag. Öffne den Termin neu.')
  const services = signatureServices(event)
  const prepare = () => signatures.prepare({ ...input, appointment: { eventId: id, start: detail.start, allDay: detail.allDay } }, services, user.id)
  if (body.onsite === true) return { id: await erpAction(prepare) }
  const to = bodyString(body, 'to').trim()
  // Checked before preparing, which uses up a number.
  if (!isEmail(to)) refuse('Bitte gib eine gültige E-Mail-Adresse ein.')
  await erpAction(async () => {
    const order = await prepare()
    try {
      await signatures.sendLink(order, to, publicOrigin(event), erp.mail, services)
    }
    catch (e) {
      // Nothing reached the customer, so nothing stays behind: the form can simply be sent again.
      await signatures.remove(order)
      throw e
    }
  })
  return { message: `Auftrag an ${to} gesendet. Der Link gilt ${LINK_DAYS} Tage.` }
})
