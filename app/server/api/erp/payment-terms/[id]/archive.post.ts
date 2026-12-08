// Terms are archived, not deleted: customers may still refer to them (they then get the default).
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const erp = useErp(event)
  const archived = (await readObject(event)).archived === true
  if (!await erp.master.archivePaymentTerm(idParam(event), archived, erp.now())) refuse('Diese Zahlungsbedingung gibt es nicht mehr.')
  return { message: archived ? 'Zahlungsbedingung archiviert.' : 'Zahlungsbedingung wieder aktiv.' }
})
