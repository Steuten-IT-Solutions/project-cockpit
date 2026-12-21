import { assetDetail, AssetRepository } from '../../../lib/erp/assets'
import { one } from '../../../lib/erp/sql'

// One fixed asset with its whole depreciation schedule.
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const erp = useErp(event)
  const asset = await new AssetRepository(erp.pool).get(idParam(event))
  if (asset === null) throw createError({ statusCode: 404, statusMessage: 'Dieses Anlagegut gibt es nicht.' })
  const invoice = asset.incomingInvoiceId === null
    ? null
    : await one<{ id: number, supplierName: string, number: string, netCents: number, grossCents: number }>(erp.pool, `SELECT i.id, s.name AS supplierName, i.number,
      i.net_cents AS netCents, i.gross_cents AS grossCents FROM incoming_invoices i JOIN suppliers s ON s.id = i.supplier_id WHERE i.id = ?`, [asset.incomingInvoiceId])
  return { ...assetDetail(asset), invoice, smallBusiness: (await erp.master.settings())?.smallBusiness ?? true }
})
