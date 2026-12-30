import { EuerRepository } from '../../../lib/erp/euer'

// The EÜR of a year (page "Jahresabschluss"): /api/erp/euer?year=2026. Super only (not listed in
// server/lib/access.ts), like the other tax pages.
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const erp = useErp(event)
  const current = Number(erp.today().slice(0, 4))
  const year = Number(getQuery(event).year ?? current)
  if (!Number.isInteger(year) || year < 2000 || year > current + 1) refuse('Ungültiges Jahr.')
  const smallBusiness = (await erp.master.settings())?.smallBusiness ?? true
  return { euer: await new EuerRepository(erp.pool).year(year, smallBusiness), currentYear: current }
})
