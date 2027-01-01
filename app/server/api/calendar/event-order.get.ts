import type { CalendarEventOrder } from '#shared/types/calendar'
import { customerOf } from '../../lib/calendar/customers'
import { SignatureRepository } from '../../lib/erp/signatures'

// What the appointment card shows about the order a private customer confirms before a paid
// appointment: GET /api/calendar/event-order?id=…&series=…. Only the cockpit's own data; the
// customer comes from the user's own links, so someone else's appointment shows nothing.
export default defineEventHandler(async (event): Promise<CalendarEventOrder> => {
  const user = await requireArea(event, 'sales')
  const { id, series } = getQuery(event)
  if (typeof id !== 'string' || id === '' || id.length > 512) refuse('Ungültiger Termin.')
  const seriesId = typeof series === 'string' && series.length <= 512 ? series : ''
  const linked = customerOf(await useCalendarCustomers(event).forEvents(user.id, [id, seriesId]), id, seriesId)
  const erp = useErp(event)
  const customer = linked === null ? null : await erp.master.customer(linked.id)
  if (customer === null || customer.kind !== 'private') return { consumer: false, email: null, price: null, order: null }
  const signatures = new SignatureRepository(erp.pool)
  const [price, order] = await Promise.all([signatures.agreedRate(customer.id), signatures.forAppointment(id, customer.id)])
  return { consumer: true, email: customer.email, price, order }
})
