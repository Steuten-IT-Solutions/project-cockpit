import { utc } from '../../lib/time'

// "Mein Kalender" → Kalender-Link abschalten: the address stops working at once.
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  await useCalendar(event).removeFeed(user.id, utc())
  return { message: 'Kalender-Link abgeschaltet.' }
})
