export default defineEventHandler(async (event) => {
  await requireUser(event)
  const erp = useErp(event)
  if (!await erp.master.deletePrice(idParam(event), idParam(event, 'priceId'))) refuse('Diesen Preis gibt es nicht mehr.')
  return { message: 'Preis gelöscht.' }
})
