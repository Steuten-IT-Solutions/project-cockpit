// The customers that can be linked to an appointment on "Mein Kalender" (active ones, by name).
// Customers belong to the sales area, so only users with that role (or super) get them.
export default defineEventHandler(async (event) => {
  await requireArea(event, 'sales')
  return { customers: await useCalendarCustomers(event).choices() }
})
