import { supplierFromBody } from '../../../lib/erp/forms'
import { IncomingRepository } from '../../../lib/erp/incoming'

export default defineEventHandler(async (event) => {
  await requireUser(event)
  const erp = useErp(event)
  const supplier = supplierFromBody(await readObject(event))
  if (typeof supplier === 'string') refuse(supplier)
  const id = await new IncomingRepository(erp.pool).addSupplier(supplier, erp.now())
  return { id, message: `${supplier.name} angelegt.` }
})
