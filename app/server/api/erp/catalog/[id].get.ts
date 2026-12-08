export default defineEventHandler(async (event) => {
  await requireUser(event)
  const erp = useErp(event)
  const { master } = erp
  const id = idParam(event)
  const [item, settings, prices, customers, categories] = await Promise.all([master.catalogItem(id), master.settings(), master.prices(id), master.customers(false), master.categories(false)])
  if (item === null) throw createError({ statusCode: 404, statusMessage: 'Den Artikel gibt es nicht.' })
  // customers and categories: the choices for a customer's or a category's price (active ones only).
  return {
    item, smallBusiness: settings?.smallBusiness ?? true, prices, customers: customers.map(c => ({ id: c.id, name: c.name })),
    categories: categories.map(c => ({ id: c.id, name: c.name })), today: erp.today(),
  }
})
