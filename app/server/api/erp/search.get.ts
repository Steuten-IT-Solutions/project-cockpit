import { searchRecords } from '../../lib/erp/overview'

// GET /api/erp/search?q=… – the records of the global search (customers, invoices, quotes,
// incoming invoices and so on). Pages and settings are searched in the browser.
export default defineEventHandler(async (event) => {
  const roles = await userRoles(event)
  const q = String(getQuery(event).q ?? '').slice(0, 200)
  return { hits: await searchRecords(useErp(event), roles, q) }
})
