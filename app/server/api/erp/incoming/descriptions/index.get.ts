import { IncomingRepository } from '../../../../lib/erp/incoming'

// Suggestions for "Was wurde gekauft" on invoices that do not say it yet, read from their stored
// documents. At most 60 at a time, because every document is read again on the server.
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const erp = useErp(event)
  return await new IncomingRepository(erp.pool).suggestDescriptions(erp.engine, 60)
})
