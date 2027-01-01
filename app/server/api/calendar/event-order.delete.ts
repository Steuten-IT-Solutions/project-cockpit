import { SignatureRepository } from '../../lib/erp/signatures'

// Takes an appointment off its order again: DELETE /api/calendar/event-order?id=…. The last
// appointment stays; an order without one is discarded instead.
export default defineEventHandler(async (event) => {
  const user = await requireArea(event, 'sales')
  const { appointment, customerId } = await orderEvent(event, user.id)
  const order = await new SignatureRepository(useErp(event).pool).forAppointment(appointment.eventId, customerId)
  if (order === null) refuse('Der Termin gehört zu keinem Auftrag.')
  const plan = await planRemoval(event, (await linksOf(event, user.id, appointment.eventId, null)).filter(l => l.signatureId === order.id))
  if (plan.length === 0 || plan.some(p => p.effect === 'discard' || p.effect === 'contract')) refuse('Das ist der einzige Termin des Auftrags.')
  return { message: ['Zuordnung gelöst.', ...await applyRemoval(event, plan)].join(' ') }
})
