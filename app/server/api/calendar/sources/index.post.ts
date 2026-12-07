import { utc } from '../../../lib/time'

// Adds one of the user's own calendars by its secret iCal address.
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const { name, url } = sourceInput(await readObject(event), true)
  await useCalendar(event).addSource(user.id, name, url!, utc())
  return { message: `Kalender „${name}“ hinzugefügt. Die Blocker erscheinen beim nächsten Abgleich.` }
})
