import { SignatureRepository, withdrawalUrl } from '../../../../lib/erp/signatures'

// Before signing: the papers. Afterwards: the signed copy, with the withdrawal page if the contract
// was confirmed by link.
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const erp = useErp(event)
  const to = bodyString(await readObject(event), 'to').trim()
  const purpose = await erpAction(() => new SignatureRepository(erp.pool).sendMail(idParam(event), to, erp.mail, signatureServices(event), { url: withdrawalUrl(publicOrigin(event)), until: null }))
  return { message: purpose === 'papers' ? `Unterlagen an ${to} gesendet.` : `Unterschriebene Kopie an ${to} gesendet.` }
})
