export default defineEventHandler(async (event) => {
  await requireUser(event)
  const { master } = useErp(event)
  const [catalog, settings] = await Promise.all([master.catalogWithPrices(), master.settings()])
  return { catalog, smallBusiness: settings?.smallBusiness ?? true }
})
