import { SignatureRepository } from '../../../lib/erp/signatures'

export default defineEventHandler(async (event) => {
  await requireUser(event)
  const erp = useErp(event)
  const signature = await new SignatureRepository(erp.pool).find(idParam(event), erp.master)
  if (signature === null) throw createError({ statusCode: 404, statusMessage: 'Diese Unterschrift gibt es nicht.' })
  return { signature }
})
