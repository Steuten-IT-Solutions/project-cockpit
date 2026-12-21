import { euro } from '#shared/lib/erp'
import { periodLabel } from '#shared/lib/vat'
import { VatError, VatRepository, vatPaymentFromInput } from '../../../../lib/erp/vat'

// Records that the tax of a month was transferred to the tax office (the ERP does not pay itself).
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const erp = useErp(event)
  const input = vatPaymentFromInput(await readObject(event), erp.today())
  if (typeof input === 'string') refuse(input)
  try {
    await new VatRepository(erp.pool).addPayment(input, user.id, erp.now())
    return { message: `Zahlung von ${euro(input.amountCents)} für ${periodLabel(input.period)} vermerkt.` }
  }
  catch (e) {
    if (e instanceof VatError) refuse(e.message)
    throw e
  }
})
