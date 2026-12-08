import { customerFromBody } from '../../../lib/erp/forms'

// Changes apply to drafts and new invoices; finalized invoices keep the frozen address.
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const erp = useErp(event)
  const id = idParam(event)
  const current = await erp.master.customer(id)
  if (current === null) refuse('Der Kunde existiert nicht mehr.')
  const [projects, terms] = await Promise.all([erp.master.projects(), erp.master.paymentTerms(false)])
  // An archived term the customer already has may stay.
  const termIds = [...terms.map(t => t.id), ...(current.paymentTermId === null ? [] : [current.paymentTermId])]
  const customer = customerFromBody(await readObject(event), projects.map(p => p.id), termIds)
  if (typeof customer === 'string') refuse(customer)
  await erp.master.updateCustomer(id, customer)
  return { message: `${customer.name} gespeichert.` }
})
