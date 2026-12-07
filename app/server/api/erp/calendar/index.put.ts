import { isEmail } from '#shared/lib/erp'

// Saves the Microsoft 365 mailbox that gets the blockers and switches the sync on or off.
// Switching off removes the blockers at the next run (the job cleans up what it made).
export default defineEventHandler(async (event) => {
  const { pool, crypto, config, graph, now } = useErp(event)
  const body = await readObject(event)
  const mailbox = bodyString(body, 'mailbox').trim().slice(0, 190) || null
  if (mailbox !== null && !isEmail(mailbox)) refuse('Das Postfach ist eine E-Mail-Adresse, z. B. christian.steuten@steuten-it-solutions.de.')
  const enabled = body.enabled === true
  if (enabled) {
    if (mailbox === null) refuse('Bitte trage das Postfach ein, in dessen Kalender die Blocker sollen.')
    const settings = await graph.settings()
    if (!settings.certificates.some(c => c.status === 'active')) refuse('Bitte richte zuerst Microsoft 365 ein (Zertifikat hochladen und Verbindung testen).')
  }
  await calendarSync(pool, crypto, config).saveSettings(mailbox, enabled, now())
  return { message: enabled ? 'Gespeichert. Der Abgleich läuft alle 15 Minuten.' : 'Gespeichert. Der Abgleich ist aus; vorhandene Blocker werden beim nächsten Lauf entfernt.' }
})
