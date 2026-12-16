import { AssetRepository, yearDepreciation } from '../../../lib/erp/assets'
import { rows } from '../../../lib/erp/sql'

// The fixed assets of a year (page "Anlagen"): /api/erp/assets?year=2026. Super only (not
// listed in server/lib/access.ts), like the other tax pages.
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const erp = useErp(event)
  const current = Number(erp.today().slice(0, 4))
  const year = Number(getQuery(event).year ?? current)
  if (!Number.isInteger(year) || year < 2000 || year > current + 1) refuse('Ungültiges Jahr.')
  const smallBusiness = (await erp.master.settings())?.smallBusiness ?? true
  const repository = new AssetRepository(erp.pool)
  const depreciation = await yearDepreciation(erp.pool, year)
  // Supplier and number of the linked invoices, for the list.
  const ids = depreciation.assets.map(a => a.asset.incomingInvoiceId).filter((id): id is number => id !== null)
  const invoices = ids.length === 0
    ? []
    : await rows<{ id: number, supplierName: string, number: string }>(erp.pool, `SELECT i.id, s.name AS supplierName, i.number FROM incoming_invoices i
      JOIN suppliers s ON s.id = i.supplier_id WHERE i.id IN (?)`, [ids])
  return {
    depreciation,
    invoices: Object.fromEntries(invoices.map(i => [i.id, { supplierName: i.supplierName, number: i.number }])),
    candidates: await repository.candidates(year, smallBusiness),
    currentYear: current,
    today: erp.today(),
    smallBusiness,
  }
})
