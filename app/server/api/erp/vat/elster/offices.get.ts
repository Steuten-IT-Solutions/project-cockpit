// All tax offices ERiC knows, for the selection on the page "Umsatzsteuer". The list only changes
// with a new ERiC version, so it is kept in memory after the first call.
import type { TaxOffice } from '../../../../lib/erp/eric'

let cached: TaxOffice[] | undefined

export default defineEventHandler(async (event) => {
  await requireUser(event)
  try {
    cached ??= await useEric(event).offices()
  }
  catch (e) {
    refuse((e as Error).message)
  }
  return { offices: cached }
})
