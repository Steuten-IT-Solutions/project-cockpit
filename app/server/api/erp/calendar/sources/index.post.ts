// Adds a calendar to read by its secret iCal address.
export default defineEventHandler(async (event) => {
  const { pool, crypto, config, now } = useErp(event)
  const body = await readObject(event)
  const { name, url } = sourceInput(body, true)
  await calendarSync(pool, crypto, config).addSource(name, url!, now())
  return { message: `Kalender „${name}“ hinzugefügt. Die Blocker erscheinen beim nächsten Abgleich.` }
})
