export default defineEventHandler(async (event) => {
  await requireUser(event)
  const erp = useErp(event)
  const found = await requireUpdateKey(event)
  const key = await updateKeys(event).replace(found.id, erp.crypto, erp.now())
  return { key, message: `Neuer Schlüssel für ${found.name}. Der alte gilt nicht mehr.` }
})
