import { AppOrderRepository } from '../../../../lib/erp/appOrders'

/** Creates customer, invoice draft and maintenance contract of an order (server/lib/erp/appOrders.ts). */
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const erp = useErp(event)
  const id = idParam(event)
  const body = await readObject(event)
  const wanted = (value: unknown) => (Number.isInteger(value) && Number(value) > 0 ? Number(value) : null)
  const customerId = wanted(body.customerId)
  // "New customer" is an explicit null; anything else that is no id is a mistake, not a new customer.
  if (customerId === null && body.customerId !== null) refuse('Bitte einen Kunden wählen.')
  const setupArticleId = wanted(body.setupArticleId)
  const maintenanceArticleId = wanted(body.maintenanceArticleId)
  if (setupArticleId === null || maintenanceArticleId === null) refuse('Bitte die Artikel für Einführung und Wartung wählen.')
  const created = await erpAction(() => new AppOrderRepository(erp.pool).accept(id, { customerId, setupArticleId, maintenanceArticleId }, erp.today(), erp.now()))
  return { ...created, message: 'Angenommen: Rechnungsentwurf und Wartungsabo sind angelegt.' }
})
