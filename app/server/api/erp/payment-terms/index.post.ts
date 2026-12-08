import { paymentTermFromBody } from '../../../lib/erp/forms'

export default defineEventHandler(async (event) => {
  await requireUser(event)
  const erp = useErp(event)
  const term = paymentTermFromBody(await readObject(event))
  if (typeof term === 'string') refuse(term)
  const id = await erp.master.savePaymentTerm(null, term, erp.now())
  return { id, message: `${term.name} angelegt.` }
})
