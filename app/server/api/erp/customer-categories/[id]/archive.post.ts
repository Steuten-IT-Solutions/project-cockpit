// Categories are archived, not deleted: customers and price-list entries may still refer to them.
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const erp = useErp(event)
  const archived = (await readObject(event)).archived === true
  if (!await erp.master.archiveCategory(idParam(event), archived, erp.now())) refuse('Diese Kundenkategorie gibt es nicht mehr.')
  return { message: archived ? 'Kundenkategorie archiviert.' : 'Kundenkategorie wieder aktiv.' }
})
