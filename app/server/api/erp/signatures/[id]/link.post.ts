import { LINK_DAYS, SignatureRepository } from '../../../../lib/erp/signatures'

// Mails the papers with the link to confirm them instead of signing on site.
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const erp = useErp(event)
  const to = bodyString(await readObject(event), 'to').trim()
  await erpAction(() => new SignatureRepository(erp.pool).sendLink(idParam(event), to, publicOrigin(event), erp.mail, signatureServices(event)))
  return { message: `Link an ${to} gesendet. Er gilt ${LINK_DAYS} Tage.` }
})
