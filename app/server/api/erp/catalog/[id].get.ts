export default defineEventHandler(async (event) => {
  await requireUser(event)
  const { master } = useErp(event)
  const [item, settings] = await Promise.all([master.catalogItem(idParam(event)), master.settings()])
  if (item === null) throw createError({ statusCode: 404, statusMessage: 'Den Artikel gibt es nicht.' })
  return { item, smallBusiness: settings?.smallBusiness ?? true }
})
