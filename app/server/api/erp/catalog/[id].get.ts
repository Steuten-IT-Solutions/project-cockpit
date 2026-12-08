export default defineEventHandler(async (event) => {
  await requireUser(event)
  const erp = useErp(event)
  const { master } = erp
  const id = idParam(event)
  const [item, settings, prices, customers] = await Promise.all([master.catalogItem(id), master.settings(), master.prices(id), master.customers(false)])
  if (item === null) throw createError({ statusCode: 404, statusMessage: 'Den Artikel gibt es nicht.' })
  // customers: the choices for a customer's own price (active ones only).
  return { item, smallBusiness: settings?.smallBusiness ?? true, prices, customers: customers.map(c => ({ id: c.id, name: c.name })), today: erp.today() }
})
