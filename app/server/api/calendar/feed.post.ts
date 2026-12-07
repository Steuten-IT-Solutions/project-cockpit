import { utc } from '../../lib/time'

// "Mein Kalender" → Kalender-Link: makes a new secret calendar address for the user (an old one
// stops working at once) and answers it, to subscribe to in another calendar.
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const calendar = useCalendar(event)
  await calendar.newFeed(user.id, utc())
  return { ...(await calendar.settings(user.id, publicOrigin(event))), message: 'Neuer Kalender-Link erzeugt. Ein alter Link funktioniert nicht mehr.' }
})
