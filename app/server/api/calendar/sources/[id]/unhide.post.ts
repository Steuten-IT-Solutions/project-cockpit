// "Wieder anzeigen" on the Abgleich tab: forgets the blockers the user removed by hand for one of
// their calendars; the next sync makes them again. Another user's calendar changes nothing.
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const count = await useCalendar(event).unhide(user.id, idParam(event))
  return { message: count === 0 ? 'Es war nichts ausgeblendet.' : 'Ausgeblendete Termine werden beim nächsten Abgleich wieder eingetragen.' }
})
