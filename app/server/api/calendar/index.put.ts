import { utc } from '../../lib/time'

// Switches the user's own calendar sync on or off. The blockers always go into the calendar of
// the user's own e-mail address, which only a super user can change (user administration), so
// nobody can write into someone else's calendar. Switching off removes them at the next run.
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const body = await readObject(event)
  const enabled = body.enabled === true
  if (enabled) {
    if (user.email === null || user.email === '') refuse('Für deinen Benutzer ist keine E-Mail-Adresse eingetragen. Ein Super-Benutzer kann sie in der Benutzerverwaltung ergänzen.')
    const graph = await useErp(event).graph.settings()
    if (!graph.certificates.some(c => c.status === 'active')) refuse('Microsoft 365 ist im Cockpit noch nicht eingerichtet. Frag einen Super-Benutzer.')
  }
  await useCalendar(event).setEnabled(user.id, enabled, utc())
  return { message: enabled ? 'Gespeichert. Der Abgleich läuft alle 15 Minuten.' : 'Gespeichert. Der Abgleich ist aus; deine Blocker werden beim nächsten Lauf entfernt.' }
})
