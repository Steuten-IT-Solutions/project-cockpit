import { erpOverview } from '../../lib/erp/overview'

// The ERP's start page: what needs attention. Everyone logged in may ask; each part is filled
// only for the roles that open it (server/lib/erp/overview.ts).
export default defineEventHandler(async (event) => {
  const roles = await userRoles(event)
  return erpOverview(useErp(event), roles)
})
