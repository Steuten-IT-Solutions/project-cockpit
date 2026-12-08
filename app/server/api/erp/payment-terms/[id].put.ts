import { paymentTermFromBody } from '../../../lib/erp/forms'

// Changes apply to new invoices; drafts and issued invoices keep the values they copied.
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const erp = useErp(event)
  const id = idParam(event)
  if (await erp.master.paymentTerm(id) === null) refuse('Diese Zahlungsbedingung gibt es nicht mehr.')
  const term = paymentTermFromBody(await readObject(event))
  if (typeof term === 'string') refuse(term)
  await erp.master.savePaymentTerm(id, term, erp.now())
  return { message: `${term.name} gespeichert.` }
})
