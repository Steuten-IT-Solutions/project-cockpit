import type { H3Event } from 'h3'
import { CalendarSync, normalizeUrl } from '../lib/calendar/sync'
import { MicrosoftGraph } from '../lib/graph/microsoft'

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
