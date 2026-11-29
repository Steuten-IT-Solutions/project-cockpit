import { isEmail } from '#shared/lib/erp'

// Saves the Entra app's ids and switches fetching and sending through Graph on or off.
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export default defineEventHandler(async (event) => {
  await requireUser(event)
  const erp = useErp(event)
  const body = await readObject(event)
  const id = (key: string, label: string) => {
    const v = typeof body[key] === 'string' ? (body[key] as string).trim() : ''
    if (v !== '' && !GUID.test(v)) refuse(`${label} hat die Form 00000000-0000-0000-0000-000000000000.`)
    return v === '' ? null : v.toLowerCase()
  }
  const tenantId = id('tenantId', 'Die Mandanten-ID (Verzeichnis-ID)')
  const clientId = id('clientId', 'Die Anwendungs-ID (Client-ID)')
  const appObjectId = id('appObjectId', 'Die Objekt-ID der App-Registrierung')
  const mailbox = typeof body.mailbox === 'string' && body.mailbox.trim() !== '' ? body.mailbox.trim().slice(0, 190) : null
  if (mailbox !== null && !isEmail(mailbox)) refuse('Das Postfach ist eine E-Mail-Adresse, z. B. eingangsrechnung@steuten-it-solutions.de.')
  const fetchEnabled = body.fetchEnabled === true
  const sendEnabled = body.sendEnabled === true
  if (fetchEnabled || sendEnabled) {
    // Switching on needs a certificate Microsoft has accepted ("Verbindung testen").
    const settings = await erp.graph.settings()
    if (tenantId === null || clientId === null) refuse('Bitte trage zuerst Mandanten-ID und Anwendungs-ID ein.')
    if (!settings.certificates.some(c => c.status === 'active')) refuse('Bitte lade zuerst das Zertifikat bei Microsoft hoch und teste die Verbindung.')
    if (fetchEnabled && mailbox === null) refuse('Bitte trage das Postfach für Eingangsrechnungen ein.')
  }
  await erp.graph.save({ tenantId, clientId, appObjectId, mailbox, fetchEnabled, sendEnabled }, erp.now())
  const parts = [fetchEnabled ? 'Belegabruf über Microsoft 365' : 'Belegabruf über IMAP', sendEnabled ? 'Versand über Microsoft 365' : 'Versand über den Server']
  return { message: `Gespeichert. ${parts.join(', ')}.` }
})
