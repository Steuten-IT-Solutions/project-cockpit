import { descriptionsFromBody } from '../../../../lib/erp/forms'
import { IncomingRepository } from '../../../../lib/erp/incoming'

// Fills in "Was wurde gekauft" for several invoices: { invoices: [{ id, description }] }.
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const erp = useErp(event)
  const list = descriptionsFromBody((await readObject(event)).invoices)
  if (typeof list === 'string') refuse(list)
  const count = await new IncomingRepository(erp.pool).describe(list)
  return { message: count === 1 ? 'Bei einer Rechnung eingetragen.' : `Bei ${count} Rechnungen eingetragen.` }
})
