// Saves tax office, Hersteller-ID and Wirtschafts-Identifikationsnummer. If the company's tax number
// is set, ERiC checks that it fits the tax office (check digit), so a typo shows before sending.
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const { erp, repo } = useElster(event)
  const body = await readObject(event)
  const text = (key: string) => (typeof body[key] === 'string' && body[key].trim() !== '' ? body[key].trim().toUpperCase().replace(/\s+/gu, '') : null)
  const taxOffice = text('taxOffice')
  const manufacturerId = text('manufacturerId')
  const economicId = text('economicId')?.replace(/-\d{5}$/u, '') ?? null
  if (taxOffice !== null && !/^\d{4}$/u.test(taxOffice)) refuse('Bitte das Finanzamt aus der Liste wählen.')
  if (manufacturerId !== null && !/^\d{5}$/u.test(manufacturerId)) refuse('Die Hersteller-ID hat fünf Ziffern.')
  if (economicId !== null && !/^DE\d{9}$/u.test(economicId)) refuse('Die Wirtschafts-Identifikationsnummer beginnt mit DE und hat danach neun Ziffern (ohne das Unterscheidungsmerkmal -00001).')
  await repo.save({ taxOffice, manufacturerId, economicId }, erp.now())
  const taxNumber = (await erp.master.settings())?.taxNumber ?? null
  if (taxOffice !== null && taxNumber !== null) {
    try {
      const converted = await useEric(event).elsterTaxNumber(taxNumber, taxOffice)
      if (converted === null) return { message: `Gespeichert. Aber: ERiC hält die Steuernummer ${taxNumber} für dieses Finanzamt für ungültig. Prüfe Steuernummer und Finanzamt.` }
    }
    catch (e) {
      return { message: `Gespeichert. Die Steuernummer konnte nicht geprüft werden: ${(e as Error).message}` }
    }
  }
  return { message: 'ELSTER-Einstellungen gespeichert.' }
})
