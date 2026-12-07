// The calendar sync as shown in ERP → Einstellungen → Kalender (only the host of each secret address).
export default defineEventHandler(async (event) => {
  const { pool, crypto, config } = useErp(event)
  return calendarSync(pool, crypto, config).settings()
})
