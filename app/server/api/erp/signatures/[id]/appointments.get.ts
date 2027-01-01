import type { OrderAppointment } from '#shared/types/erp'
import { OrderAppointments } from '../../../../lib/erp/orderAppointments'
import { SignatureRepository } from '../../../../lib/erp/signatures'

// The appointments of an order with their time in the calendar now (they can be moved or deleted in Outlook).
export default defineEventHandler(async (event): Promise<{ appointments: OrderAppointment[] }> => {
  await requireUser(event)
  const { pool } = useErp(event)
  const id = idParam(event)
  const named = await new SignatureRepository(pool).namedKey(id)
  const found = await lookUp(event, await new OrderAppointments(pool).ofOrder(id))
  return { appointments: found.map(f => ({ key: f.link.eventKey, start: f.start, allDay: f.allDay, state: f.state, named: f.link.eventKey === named })) }
})
