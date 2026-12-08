import { customerFromBody } from '../../../lib/erp/forms'

// Changes apply to drafts and new invoices; finalized invoices keep the frozen address.
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const erp = useErp(event)
  const id = idParam(event)
  const current = await erp.master.customer(id)
  if (current === null) refuse('Der Kunde existiert nicht mehr.')
  const [projects, terms, categories] = await Promise.all([erp.master.projects(), erp.master.paymentTerms(false), erp.master.categories(false)])
  // An archived term or category the customer already has may stay.
  const termIds = [...terms.map(t => t.id), ...(current.paymentTermId === null ? [] : [current.paymentTermId])]
  const categoryIds = [...categories.map(c => c.id), ...(current.categoryId === null ? [] : [current.categoryId])]
  const customer = customerFromBody(await readObject(event), projects.map(p => p.id), termIds, categoryIds)
  if (typeof customer === 'string') refuse(customer)
  await erp.master.updateCustomer(id, customer)
  return { message: `${customer.name} gespeichert.` }
})
