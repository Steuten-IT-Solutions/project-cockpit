import { signatureFromBody, SignatureRepository } from '../../../lib/erp/signatures'

// Prepares a signature: for an issued quote or order (documentId), an order without one, or the terms.
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const erp = useErp(event)
  const input = signatureFromBody(await readObject(event))
  if (typeof input === 'string') refuse(input)
  return { id: await erpAction(() => new SignatureRepository(erp.pool).prepare(input, signatureServices(event), user.id)) }
})
