// ELSTER settings and the transmissions of a year for the page "Umsatzsteuer": /api/erp/vat/elster?year=2026.
// Super only (not listed in server/lib/access.ts). The certificate itself is never sent to the browser.
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const { erp, repo, service } = useElster(event)
  const year = Number(getQuery(event).year ?? erp.today().slice(0, 4))
  if (!Number.isInteger(year) || year < 2000 || year > 2100) refuse('Ungültiges Jahr.')
  return {
    settings: await repo.settings(),
    missing: await service.missing(false),
    missingTest: await service.missing(true),
    transmissions: await repo.transmissions(year),
  }
})
