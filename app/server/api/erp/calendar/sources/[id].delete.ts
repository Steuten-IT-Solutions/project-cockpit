// Forgets a calendar. Its blockers are removed from Microsoft 365 by the next sync.
export default defineEventHandler(async (event) => {
  const id = idParam(event)
  const { pool, crypto, config } = useErp(event)
  if (!(await calendarSync(pool, crypto, config).deleteSource(id))) {
    throw createError({ statusCode: 404, statusMessage: 'Nicht gefunden' })
  }
  return { message: 'Kalender entfernt. Seine Blocker verschwinden beim nächsten Abgleich.' }
})
