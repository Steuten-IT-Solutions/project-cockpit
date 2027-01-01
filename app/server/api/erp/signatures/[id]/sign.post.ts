import { SignatureRepository } from '../../../../lib/erp/signatures'

// The customer signed. Whoever agreed to e-mail gets the signed copy right away (§ 312f BGB); if
// that fails, the signature still counts and the page offers to send it again.
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const erp = useErp(event)
  const repository = new SignatureRepository(erp.pool)
  const services = signatureServices(event)
  const id = idParam(event)
  const body = await readObject(event)
  const signed = await erpAction(() => repository.sign(id, body, services))
  if (signed.delivery !== 'email' || signed.papersSentTo === null) return { message: 'Unterschrieben und gespeichert.' }
  try {
    await repository.sendMail(id, signed.papersSentTo, erp.mail, services)
    return { message: `Unterschrieben. Die Kopie ging an ${signed.papersSentTo}.` }
  }
  catch (e) {
    console.error('[cockpit erp] signed copy:', (e as Error).message)
    return { message: 'Unterschrieben und gespeichert. Die Kopie konnte nicht gesendet werden.' }
  }
})
