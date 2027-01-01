import { WITHDRAWAL_FILE_NAME, withdrawalNotice } from '../../../lib/erp/sales'

// The current withdrawal notice, to print or send for an order without a quote.
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const erp = useErp(event)
  const content = await erpAction(() => withdrawalNotice(erp.engine, erp.master))
  return sendFile(event, content, WITHDRAWAL_FILE_NAME, 'application/pdf', true)
})
