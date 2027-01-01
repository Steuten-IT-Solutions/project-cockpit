import { contractName } from '#shared/lib/signatures'
import { SignatureRepository } from '../../lib/erp/signatures'

// The customer confirms. The confirmed PDF goes to them right away (§ 312f, § 312i BGB) and a note
// to the company, because a consumer's work may only start as they chose.
export default defineEventHandler(async (event) => {
  const erp = useErp(event)
  const repository = new SignatureRepository(erp.pool)
  const services = signatureServices(event)
  const body = await readObject(event)
  const s = await erpAction(() => repository.confirm(bodyString(body, 'token'), body, services))
  let copy = true
  try {
    await repository.sendMail(s.id, s.linkSentTo!, erp.mail, services)
  }
  catch (e) {
    copy = false
    console.error('[cockpit erp] confirmed copy:', (e as Error).message)
  }
  await noteToCompany(event, await erp.master.settings(), {
    subject: `Bestätigt: ${contractName(s)}, ${s.customerName.replace(/\s+/g, ' ')}`,
    text: [`${s.signerName} hat per Link bestätigt: ${contractName(s)} (${s.customerName}).`,
      s.withdrawal ? (s.earlyStart ? 'Du darfst sofort beginnen.' : 'Der Kunde hat keinen sofortigen Beginn verlangt. Beginne erst nach Ablauf der Widerrufsfrist von 14 Tagen.') : null,
      copy ? null : 'Die Kopie an den Kunden konnte nicht gesendet werden. Bitte sende sie im ERP unter „Unterschriften“.'].filter(l => l !== null).join('\n\n'),
  }, s.linkSentTo!)
  return { copy }
})
