import type { CalendarEventOrder } from '#shared/types/calendar'
import { articleProposal } from '#shared/lib/signatures'
import { customerOf } from '../../lib/calendar/customers'
import { SignatureRepository } from '../../lib/erp/signatures'

// What the appointment card shows about the order a private customer confirms before a paid
// appointment: GET /api/calendar/event-order?id=…&series=…&day=…. Only the cockpit's own data; the
// customer comes from the user's own links, so someone else's appointment shows nothing.
export default defineEventHandler(async (event): Promise<CalendarEventOrder> => {
  const user = await requireArea(event, 'sales')
  const { id, series, day } = getQuery(event)
  if (typeof id !== 'string' || id === '' || id.length > 512) refuse('Ungültiger Termin.')
  const seriesId = typeof series === 'string' && series.length <= 512 ? series : ''
  const linked = customerOf(await useCalendarCustomers(event).forEvents(user.id, [id, seriesId]), id, seriesId)
  const erp = useErp(event)
  const customer = linked === null ? null : await erp.master.customer(linked.id)
  if (customer === null || customer.kind !== 'private') return { consumer: false, email: null, agreedRate: null, articles: [], defaultArticleId: null, order: null }
  const signatures = new SignatureRepository(erp.pool)
  const [agreed, order, catalog] = await Promise.all([signatures.agreedRate(customer.id), signatures.forAppointment(id, customer.id), erp.master.catalogWithPrices(false)])
  // The day of the appointment decides which entry of the price list applies.
  const on = typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : erp.today()
  return {
    consumer: true, email: customer.email, agreedRate: agreed, order,
    articles: catalog.map(a => articleProposal(a, customer, on)), defaultArticleId: catalog.find(a => a.isDefault)?.id ?? null,
  }
})
