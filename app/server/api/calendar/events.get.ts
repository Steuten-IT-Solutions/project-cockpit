import { graphProblem } from '../../lib/graph/microsoft'
import { MAX_DAYS, midnightUtc, readCalendar, toDays, toEvents } from '../../lib/calendar/view'

// The logged-in user's own Microsoft 365 calendar for the view on "Mein Kalender":
// GET /api/calendar/events?from=2026-12-07&days=7. Always the calendar of the user's own
// address from the user administration; nobody can ask for someone else's.
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const query = getQuery(event)
  const from = typeof query.from === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(query.from) && !Number.isNaN(Date.parse(query.from)) ? query.from : null
  const days = Number(query.days ?? 7)
  if (from === null || !Number.isInteger(days) || days < 1 || days > MAX_DAYS) refuse('Ungültiger Zeitraum.')
  const { config } = useCockpit(event)
  const calendar = useCalendar(event)
  const { mailbox, blockers } = await calendar.viewContext(user.id)
  if (mailbox === null) refuse('Für deinen Benutzer ist keine E-Mail-Adresse eingetragen. Ein Super-Benutzer kann sie in der Benutzerverwaltung ergänzen.')
  const client = await calendar.client()
  if (client === null) refuse('Microsoft 365 ist im Cockpit noch nicht eingerichtet. Frag einen Super-Benutzer.')
  const end = new Date(Date.parse(`${from}T12:00:00Z`) + days * 86400_000).toISOString().slice(0, 10)
  try {
    const list = await readCalendar(client, mailbox, midnightUtc(from, config.timezone), midnightUtc(end, config.timezone))
    // Which customer each appointment is for; only for users who may see customers.
    const customers = seesCustomers(user) ? await useCalendarCustomers(event).forEvents(user.id, list.flatMap(e => [e.id, e.seriesMasterId ?? ''])) : new Map()
    return { mailbox, days: toDays(toEvents(list, blockers, customers), from, days, config.timezone) }
  }
  catch (e) {
    refuse(graphProblem(e))
  }
})
