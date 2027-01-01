import { isEmail } from '#shared/lib/erp'
import { LINK_DAYS, SignatureRepository } from '../../../../lib/erp/signatures'

// Mails the papers with the link to confirm them instead of signing on site.
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const erp = useErp(event)
  const to = bodyString(await readObject(event), 'to').trim()
  const repository = new SignatureRepository(erp.pool)
  const s = await repository.find(idParam(event), erp.master)
  // The customer must read the appointment as it is now.
  if (s !== null && isEmail(to)) await renewAppointment(event, s)
  await erpAction(() => repository.sendLink(idParam(event), to, publicOrigin(event), erp.mail, signatureServices(event)))
  return { message: `Link an ${to} gesendet. Er gilt ${LINK_DAYS} Tage.` }
})
