import { tripTotals } from '#shared/lib/trips'
import { TripRepository } from '../../../lib/erp/trips'

// The page "Fahrten": /api/erp/trips?year=2026. Super only (not listed in server/lib/access.ts),
// like the other pages that feed the EÜR.
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const erp = useErp(event)
  const currentYear = Number(erp.today().slice(0, 4))
  const year = Number(getQuery(event).year ?? currentYear)
  if (!Number.isInteger(year) || year < 2000 || year > currentYear + 1) refuse('Ungültiges Jahr.')
  const [trips, customers] = await Promise.all([new TripRepository(erp.pool).year(year), erp.master.customers(false)])
  return {
    year, currentYear, today: erp.today(), trips, totals: tripTotals(trips),
    customers: customers.map(c => ({ id: c.id, name: c.name, address: [c.street, `${c.postcode ?? ''} ${c.city ?? ''}`.trim()].filter(v => v).join(', ') })),
  }
})
