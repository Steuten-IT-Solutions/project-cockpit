import { type SignaturePart, SignatureRepository } from '../../../../lib/erp/signatures'

const PARTS: SignaturePart[] = ['signed', 'order', 'document', 'terms', 'withdrawal']

// ?part=signed: the signed PDF; the others are the papers to read before signing.
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const part = PARTS.find(p => p === getQuery(event).part)
  const file = part === undefined ? null : await erpAction(() => new SignatureRepository(useErp(event).pool).file(idParam(event), part, signatureServices(event)))
  if (file === null) throw createError({ statusCode: 404, statusMessage: 'Diese Datei gibt es nicht.' })
  return sendFile(event, file.content, file.name, 'application/pdf', true)
})
