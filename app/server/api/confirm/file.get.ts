import { type SignaturePart, SignatureRepository } from '../../lib/erp/signatures'

const PARTS: SignaturePart[] = ['signed', 'order', 'terms', 'withdrawal']

// The papers behind the customer's link, and the confirmed PDF afterwards.
export default defineEventHandler(async (event) => {
  const { token, part: name } = getQuery(event)
  const s = await signatureOfLink(event, token)
  const part = PARTS.find(p => p === name)
  const file = s === null || part === undefined ? null : await erpAction(() => new SignatureRepository(useErp(event).pool).file(s.id, part, signatureServices(event)))
  if (file === null) throw createError({ statusCode: 404, statusMessage: 'Diese Datei gibt es nicht.' })
  return sendFile(event, file.content, file.name, 'application/pdf', true)
})
