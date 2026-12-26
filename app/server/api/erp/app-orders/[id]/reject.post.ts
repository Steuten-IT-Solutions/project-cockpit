import { AppOrderRepository } from '../../../../lib/erp/appOrders'

export default defineEventHandler(async (event) => {
  await requireUser(event)
  const erp = useErp(event)
  if (!await new AppOrderRepository(erp.pool).reject(idParam(event), erp.now())) refuse('Die Bestellung ist nicht mehr offen.')
  return { message: 'Abgelehnt. Der Verein bekommt davon keine E-Mail.' }
})
