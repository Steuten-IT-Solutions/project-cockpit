import { contractName } from '#shared/lib/signatures'
import { linkAppointment } from '../../lib/erp/orderAppointments'
import { SignatureRepository } from '../../lib/erp/signatures'

// A further appointment for an order the customer already has: PUT /api/calendar/event-order?id=…
// with { orderId }. Nothing is sent: for the same work one order is enough. For the order the
// appointment already belongs to, it takes over the appointment's new time, as long as nobody confirmed.
export default defineEventHandler(async (event) => {
  const user = await requireArea(event, 'sales')
  const { orderId } = await readObject(event)
  const { appointment, customerId } = await orderEvent(event, user.id)
  const erp = useErp(event)
  const signatures = new SignatureRepository(erp.pool)
  const order = typeof orderId === 'number' ? await signatures.find(orderId, erp.master) : null
  if (order === null || order.kind !== 'job' || order.customerId !== customerId) refuse('Diesen Auftrag gibt es für den Kunden nicht.')
  const existing = await signatures.forAppointment(appointment.eventId, customerId)
  if (existing?.id === order.id) {
    if (await appointmentState(event, order) === 'ok') return { message: 'Der Auftrag nennt schon den richtigen Termin.' }
    await renewAppointment(event, order)
    return { message: 'Der Auftrag nennt jetzt den neuen Termin. Sende dem Kunden einen neuen Link.' }
  }
  if (order.withdrawnAt !== null) refuse('Der Kunde hat diesen Auftrag widerrufen.')
  if (existing !== null && existing.withdrawnAt === null) refuse('Der Termin gehört schon zu einem Auftrag. Öffne den Termin neu.')
  await linkAppointment(erp.pool, order.id, appointment, erp.now())
  return { message: `Der Termin gehört jetzt zu ${contractName(order)}.` }
})
