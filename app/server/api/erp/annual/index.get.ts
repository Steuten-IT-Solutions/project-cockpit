// The yearly returns of a year (page "Jahresabschluss"): /api/erp/annual?year=2026. Super only.
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const { erp, service } = useAnnual(event)
  const year = Number(getQuery(event).year ?? erp.today().slice(0, 4))
  if (!Number.isInteger(year) || year < 2000 || year > 2100) refuse('Ungültiges Jahr.')
  return await service.state(year, erp.today())
})
