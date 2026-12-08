// The customer categories (Kundenkategorien) with how many customers each has.
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const { master } = useErp(event)
  const [categories, customers] = await Promise.all([master.categories(), master.customers()])
  return { categories: categories.map(c => ({ ...c, customers: customers.filter(x => x.categoryId === c.id && !x.archived).length })) }
})
