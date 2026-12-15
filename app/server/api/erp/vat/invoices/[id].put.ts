import { VAT_CASES, type VatCase } from '#shared/lib/vat'
import { VatRepository } from '../../../../lib/erp/vat'

// Sets how an incoming invoice counts for the VAT return; { vatCase: null } returns to the ERP's suggestion.
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const erp = useErp(event)
  const id = idParam(event)
  const value = (await readObject(event)).vatCase
  if (value !== null && !VAT_CASES.includes(value as VatCase)) refuse('Unbekannter Steuerfall.')
  if (!await new VatRepository(erp.pool).setCase(id, value as VatCase | null, erp.now())) refuse('Diese Eingangsrechnung gibt es nicht.')
  return { ok: true }
})
