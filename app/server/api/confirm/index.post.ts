import { contractName } from '#shared/lib/signatures'
import { appointmentFacts, confirmedLink, SignatureRepository } from '../../lib/erp/signatures'

// The customer confirms. The confirmed PDF goes to them right away (§ 312f, § 312i BGB) and a note
// to the company, because a consumer's work may only start as they chose.
export default defineEventHandler(async (event) => {
  const erp = useErp(event)
  const repository = new SignatureRepository(erp.pool)
  const services = signatureServices(event)
  const body = await readObject(event)
  const token = bodyString(body, 'token')
  const asked = await signatureOfLink(event, token)
  // The appointment may have been moved or deleted since the page was opened.
  if (asked !== null && await appointmentState(event, asked) !== 'ok') refuse('Der Termin hat sich geändert, deshalb können Sie diesen Auftrag nicht mehr bestätigen. Bitte antworten Sie auf unsere E-Mail.')
  const s = await erpAction(() => repository.confirm(token, body, services))
  const { appointment, appointmentEarly } = appointmentFacts(s, s.signedAt!, services.timezone)
  let copy = true
  try {
    await repository.sendMail(s.id, s.linkSentTo!, erp.mail, services, confirmedLink(publicOrigin(event), token, s.signedAt!, services.timezone))
  }
  catch (e) {
    copy = false
    console.error('[cockpit erp] confirmed copy:', (e as Error).message)
  }
  await noteToCompany(event, await erp.master.settings(), {
    subject: `Bestätigt: ${contractName(s)}, ${s.customerName.replace(/\s+/g, ' ')}`,
    text: [`${s.signerName} hat per Link bestätigt: ${contractName(s)} (${s.customerName}).`,
      s.withdrawal ? (s.earlyStart ? 'Du darfst sofort beginnen.' : 'Der Kunde hat keinen sofortigen Beginn verlangt. Beginne erst nach Ablauf der Widerrufsfrist von 14 Tagen.') : null,
      appointment === null ? null : `Termin: ${appointment}.${appointmentEarly && !s.earlyStart ? ' Zu diesem Termin kann die Widerrufsfrist noch laufen. Verschiebe ihn oder kläre das mit dem Kunden.' : ''}`,
      copy ? null : 'Die Kopie an den Kunden konnte nicht gesendet werden. Bitte sende sie im ERP unter „Unterschriften“.'].filter(l => l !== null).join('\n\n'),
  }, s.linkSentTo!)
  return { copy }
})
