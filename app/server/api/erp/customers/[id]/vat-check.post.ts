import { addressDiffers, checkCustomerVatId, VatIdCheckError } from '../../../../lib/erp/vatIdCheck'

// "Jetzt prüfen" on the customer's page: asks the BZSt about the customer's EU VAT id and
// stores the answer (lib/erp/vatIdCheck.ts). Finalizing an invoice runs the same check.
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const erp = useErp(event)
  const customer = await erp.master.customer(idParam(event))
  if (customer === null) refuse('Der Kunde existiert nicht mehr.')
  const settings = await erp.master.settings()
  try {
    const check = await checkCustomerVatId(erp.pool, customer, settings?.vatId ?? null,
      { userId: user.id, now: erp.now(), url: useRuntimeConfig(event).erp.vatCheckUrl })
    if (check.outcome !== 'valid') refuse(check.message)
    return { check, message: addressDiffers(check) ? 'USt-IdNr. gültig, aber Name oder Adresse weichen vom Register ab.' : 'USt-IdNr. ist gültig.' }
  }
  catch (e) {
    if (e instanceof VatIdCheckError) refuse(e.message)
    throw e
  }
})
