import { yearReport } from '../../lib/erp/reports'

// Sums of one year: /api/erp/report?year=2026
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const erp = useErp(event)
  const current = Number(erp.today().slice(0, 4))
  const year = Number(getQuery(event).year ?? current)
  if (!Number.isInteger(year) || year < 2000 || year > current + 1) refuse('Ungültiges Jahr.')
  // A small business counts gross expenses (no input tax deduction); as elsewhere, that is
  // the default before the company settings are saved.
  const smallBusiness = (await erp.master.settings())?.smallBusiness ?? true
  return { report: await yearReport(erp.pool, year, smallBusiness), currentYear: current }
})
