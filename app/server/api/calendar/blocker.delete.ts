import { graphProblem } from '../../lib/graph/microsoft'

// Removes one of the user's blockers by hand ("Blocker entfernen" on the appointment card), e.g. for
// a meeting at work the user does not attend: DELETE /api/calendar/blocker?id=<event id>, with
// &series=1 for every appointment of its series. The cockpit remembers it, so the sync does not
// make it again; "Wieder anzeigen" on the Abgleich tab undoes it.
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const query = getQuery(event)
  const id = query.id
  if (typeof id !== 'string' || id === '' || id.length > 512) refuse('Ungültiger Termin.')
  const series = query.series === '1'
  const calendar = useCalendar(event)
  let outcome
  try {
    outcome = await calendar.hide(user.id, id, series)
  }
  catch (e) {
    refuse(graphProblem(e))
  }
  if (outcome === 'unknown') refuse('Das ist keiner deiner Blocker (mehr).')
  if (outcome === 'no-series') refuse('Dieser Blocker gehört zu keiner Serie.')
  if (!series) return { message: 'Blocker entfernt. Der Abgleich legt ihn nicht wieder an.' }
  // The other blockers of the series go right away; if a sync is running, the next one does it.
  await calendar.run(user.id).catch(() => null)
  return { message: 'Blocker der ganzen Serie entfernt. Der Abgleich legt sie nicht wieder an.' }
})
