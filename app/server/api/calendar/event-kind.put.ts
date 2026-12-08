import { parseKind, withKind } from '#shared/lib/calendar'
import { changeCategories } from '../../lib/calendar/feed'
import { readEvent, toDetail } from '../../lib/calendar/view'
import { GraphError } from '../../lib/graph/client'
import { graphProblem } from '../../lib/graph/microsoft'

// Sets the kind ("Art": Teams, Telefon, Vor Ort, Sonstiges) of an appointment in the user's own
// calendar right from the card: PUT /api/calendar/event-kind?id=… with { kind } (null: none).
// The kind is an Outlook category, which every attendee keeps for themselves, so this works for
// invitations of others too; not for blockers (the sync owns them). For an appointment of a
// series the whole series gets the kind.
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const id = getQuery(event).id
  if (typeof id !== 'string' || id === '' || id.length > 512) refuse('Ungültiger Termin.')
  const kind = parseKind((await readObject(event)).kind)
  if (kind === undefined || kind === false) refuse('Bitte wähle eine Art: Teams, Telefon, Vor Ort oder Sonstiges.')
  const { mailbox, client, blockers } = await ownCalendar(event, user.id)
  try {
    // Looked up in the user's own mailbox: nobody can change someone else's appointment.
    const detail = toDetail(await readEvent(client, mailbox, id), blockers)
    if (detail.blockerOf !== null) refuse('Blocker trägt der Kalender-Abgleich ein; ihnen gibst du keine Art.')
    await changeCategories(client, mailbox, detail.seriesId ?? id, detail.seriesId !== null, categories => withKind(categories, kind))
    return { message: kind === null ? 'Art entfernt.' : detail.seriesId ? 'Art für die ganze Serie gespeichert.' : 'Art gespeichert.' }
  }
  catch (e) {
    if (e instanceof GraphError && (e.status === 404 || e.code === 'ErrorItemNotFound')) refuse('Den Termin gibt es nicht mehr.')
    // refuse() throws an H3 error; let it through unchanged.
    if (!(e instanceof GraphError)) throw e
    refuse(graphProblem(e))
  }
})
