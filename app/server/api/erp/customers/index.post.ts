import { customerInput } from '../../../lib/erp/input'

export default defineEventHandler(async (event) => {
  await requireUser(event)
  const erp = useErp(event)
  const customer = await customerInput(erp.master, await readObject(event))
  if (typeof customer === 'string') refuse(customer)
  const id = await erp.master.addCustomer(customer, erp.now())
  return { id, message: `${customer.name} angelegt.` }
})
