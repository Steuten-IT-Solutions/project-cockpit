import { customerInput } from '../../../lib/erp/input'

export default defineEventHandler(async (event) => {
  await requireUser(event)
  const erp = useErp(event)
  const customer = await customerInput(erp.master, await readObject(event))
  if (typeof customer === 'string') refuse(customer)
  const id = await erp.master.addCustomer(customer, erp.now())
  // The stored customer too, so a customer select can offer it without reloading its page.
  return { id, customer: await erp.master.customer(id), message: `${customer.name} angelegt.` }
})
