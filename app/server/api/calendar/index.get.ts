// "Mein Kalender": the logged-in user's own calendar sync (only the host of each secret address).
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  return useCalendar(event).settings(user.id, publicOrigin(event))
})
