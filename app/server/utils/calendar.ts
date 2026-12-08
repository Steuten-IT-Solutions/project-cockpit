import type { H3Event } from 'h3'
import { canAccess, parseRoles } from '#shared/lib/access'
import type { CalendarEventDetail } from '#shared/types/calendar'
import { CalendarCustomers, parseCustomerId } from '../lib/calendar/customers'
import { CalendarSync, normalizeUrl } from '../lib/calendar/sync'
import { type GraphClient, GraphError } from '../lib/graph/client'
import { graphProblem, MicrosoftGraph } from '../lib/graph/microsoft'
import { readEvent, toDetail } from '../lib/calendar/view'

/** The calendar sync (server/lib/calendar): blockers in Microsoft 365 for each user's other calendars. */
export function useCalendar(event: H3Event): CalendarSync {
  const { pool, crypto, config } = useCockpit(event)
  const graph = new MicrosoftGraph(pool, crypto, { login: config.mail.graphLogin, api: config.mail.graphApi })
  return new CalendarSync(pool, crypto, graph, config.timezone)
}

/** Name and secret address of a calendar from a form; the address may be left empty when editing. */
export function sourceInput(body: Record<string, unknown>, urlRequired: boolean): { name: string, url: string | null } {
  const name = bodyString(body, 'name').trim().slice(0, 60)
  if (name === '') refuse('Bitte gib dem Kalender einen Namen, z. B. „Privat“ oder „acadon“. Er steht im Blocker.')
  const raw = bodyString(body, 'url').trim()
  if (raw === '' && !urlRequired) return { name, url: null }
  const url = normalizeUrl(raw)
  if (url === null) refuse('Die Adresse muss mit https:// (oder webcal://) beginnen, z. B. die „Geheime Adresse im iCal-Format“ von Google.')
  return { name, url }
}

/** The user's own Microsoft 365 calendar to write to; refuses (422) without address or Microsoft 365. */
export async function ownCalendar(event: H3Event, userId: number): Promise<{ mailbox: string, client: GraphClient, blockers: Map<string, string>, series: Set<string> }> {
  const calendar = useCalendar(event)
  const { mailbox, blockers, series } = await calendar.viewContext(userId)
  if (mailbox === null) refuse('Für deinen Benutzer ist keine E-Mail-Adresse eingetragen. Ein Super-Benutzer kann sie in der Benutzerverwaltung ergänzen.')
  const client = await calendar.client()
  if (client === null) refuse('Microsoft 365 ist im Cockpit noch nicht eingerichtet. Frag einen Super-Benutzer.')
  return { mailbox, client, blockers, series }
}

/**
 * The appointment named by ?id= in the user's own calendar, if the user may change it: it is
 * looked up in the own mailbox (so no other calendar is reachable) and must be the user's own,
 * not a blocker of the sync and not someone else's invitation.
 */
export async function ownEditableEvent(event: H3Event, userId: number): Promise<{ mailbox: string, client: GraphClient, id: string, detail: CalendarEventDetail }> {
  const id = getQuery(event).id
  if (typeof id !== 'string' || id === '' || id.length > 512) refuse('Ungültiger Termin.')
  const { mailbox, client, blockers } = await ownCalendar(event, userId)
  let detail
  try {
    detail = toDetail(await readEvent(client, mailbox, id), blockers)
  }
  catch (e) {
    if (e instanceof GraphError && (e.status === 404 || e.code === 'ErrorItemNotFound')) refuse('Den Termin gibt es nicht mehr.')
    refuse(graphProblem(e))
  }
  if (detail.blockerOf !== null) refuse('Blocker trägt der Kalender-Abgleich ein. Ändere den Termin in deinem anderen Kalender, dann zieht der Abgleich nach.')
  if (!detail.editable) refuse('Das ist eine Einladung von jemand anderem. Darauf antwortest du in Outlook.')
  return { mailbox, client, id, detail }
}

/** Links between appointments and customers (server/lib/calendar/customers.ts). */
export function useCalendarCustomers(event: H3Event): CalendarCustomers {
  return new CalendarCustomers(useCockpit(event).pool)
}

/**
 * Customers are part of the sales area: only users with that role (or super) see which customer
 * an appointment is for and may choose one. Everyone else's calendar works as before.
 */
export function seesCustomers(user: { roles: string }): boolean {
  return canAccess(parseRoles(user.roles), 'sales')
}

/**
 * The customer chosen in a request body (field customerId), checked before anything is written:
 * undefined when it was not sent (leave the link as it is), null to remove the link.
 * Refuses (422) for users without the sales role and for unknown or archived customers.
 */
export async function chosenCustomer(event: H3Event, user: { roles: string }, body: Record<string, unknown>): Promise<number | null | undefined> {
  const id = parseCustomerId(body.customerId)
  if (id === undefined) return undefined
  if (!seesCustomers(user)) refuse('Kunden zuordnen darf nur, wer die Rolle Verkauf hat.')
  if (id === null) return null
  if (Number.isNaN(id) || await useCalendarCustomers(event).active(id) === null) refuse('Diesen Kunden gibt es nicht oder er ist archiviert.')
  return id
}
