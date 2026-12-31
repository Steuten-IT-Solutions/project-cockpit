// POST although it changes nothing: the key then needs the CSRF token and never lands in a history or cache.
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const { id } = await requireUpdateKey(event)
  return { key: await updateKeys(event).reveal(id, useErp(event).crypto) }
})
