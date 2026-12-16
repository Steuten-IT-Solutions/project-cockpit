import { AssetRepository } from '../../../lib/erp/assets'

// Removes a fixed asset entered by mistake. Its invoice then counts as an expense again.
// (An asset that left the business is not deleted but gets a disposal date.)
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const erp = useErp(event)
  if (!await new AssetRepository(erp.pool).remove(idParam(event))) refuse('Dieses Anlagegut gibt es nicht mehr.')
  return { ok: true }
})
