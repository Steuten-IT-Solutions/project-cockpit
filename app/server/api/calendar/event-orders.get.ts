import type { CalendarOrderEffect } from '#shared/types/calendar'

// What deleting an appointment does to its orders, asked before "Wirklich löschen?":
// GET /api/calendar/event-orders?id=… (&series=<id of the series> for the whole series).
export default defineEventHandler(async (event): Promise<{ orders: CalendarOrderEffect[] }> => {
  const user = await requireArea(event, 'sales')
  const { id, series } = getQuery(event)
  if (typeof id !== 'string' || id === '' || id.length > 512) refuse('Ungültiger Termin.')
  const plan = await planRemoval(event, await linksOf(event, user.id, id, typeof series === 'string' && series !== '' && series.length <= 512 ? series : null))
  return { orders: plan.filter(p => p.effect !== 'none').map(({ id, name, customerName, effect }) => ({ id, name, customerName, effect })) }
})
