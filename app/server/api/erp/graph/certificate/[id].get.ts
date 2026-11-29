import { certificateDer } from '../../../../lib/graph/certificate'

// The public certificate as a .cer file (DER), as the Entra portal takes it.
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const id = Number(getRouterParam(event, 'id'))
  const pem = Number.isInteger(id) ? await useErp(event).graph.certificatePem(id) : null
  if (pem === null) throw createError({ statusCode: 404, statusMessage: 'Zertifikat nicht gefunden.' })
  setResponseHeader(event, 'Content-Type', 'application/pkix-cert')
  setResponseHeader(event, 'Content-Disposition', `attachment; filename="cockpit-${id}.cer"`)
  return certificateDer(pem)
})
