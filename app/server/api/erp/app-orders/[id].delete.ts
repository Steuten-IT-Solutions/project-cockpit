import { AppOrderRepository } from '../../../lib/erp/appOrders'

export default defineEventHandler(async (event) => {
  await requireUser(event)
  if (!await new AppOrderRepository(useErp(event).pool).delete(idParam(event))) refuse('Nur abgelehnte Bestellungen lassen sich löschen.')
  return { message: 'Bestellung gelöscht.' }
})
