import { SignatureRepository } from '../../lib/erp/signatures'

// GET /api/confirm?token=… – what the customer is asked to confirm. No login: the link itself (32
// random bytes, stored only as SHA-256) is the proof. Opening it changes nothing, so the link
// checkers of mail programs cannot confirm anything.
export default defineEventHandler(async (event) => {
  const s = await signatureOfLink(event, getQuery(event).token)
  if (s === null) throw createError({ statusCode: 404, statusMessage: 'Dieser Link gilt nicht mehr. Bitte fordern Sie einen neuen an.' })
  return { confirmation: await new SignatureRepository(useErp(event).pool).view(s, signatureServices(event), await appointmentState(event, s)) }
})
