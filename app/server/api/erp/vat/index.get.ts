import { VatRepository } from '../../../lib/erp/vat'

// The VAT return of a year (page "Umsatzsteuer"): /api/erp/vat?year=2026. Super only (not listed
// in server/lib/access.ts), because it is the company's tax.
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const erp = useErp(event)
  const current = Number(erp.today().slice(0, 4))
  const year = Number(getQuery(event).year ?? current)
  if (!Number.isInteger(year) || year < 2000 || year > current + 1) refuse('Ungültiges Jahr.')
  const settings = await erp.master.settings()
  const vat = new VatRepository(erp.pool)
  // Official rates of finished months that are still missing come from the ECB (server/lib/erp/ecbRates.ts).
  await vat.fillRates(year, erp.today(), erp.now())
  return {
    vat: await vat.year(year),
    currentYear: current,
    today: erp.today(),
    smallBusiness: settings?.smallBusiness ?? true,
    taxNumber: settings?.taxNumber ?? null,
  }
})
