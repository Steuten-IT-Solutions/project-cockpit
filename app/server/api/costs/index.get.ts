import { addMonths, INCOMING_CATEGORIES } from '#shared/lib/erp'
import { expenseSummary, recurringCosts } from '#shared/lib/expenses'
import { expenseRows } from '../../lib/erp/expenses'
import { BillingRepository } from '../../lib/repositories/billing'

// The costs page: the costs of a year from the incoming invoices, the recurring costs
// recognized from them, and the month's Vercel charges (not invoiced yet).
// /api/costs?year=2026
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const { db, config } = useCockpit(event)
  const erp = useErp(event)
  const today = erp.today()
  const currentYear = Number(today.slice(0, 4))
  const year = Number(getQuery(event).year ?? currentYear)
  if (!Number.isInteger(year) || year < 2000 || year > currentYear + 1) refuse('Ungültiges Jahr.')
  // Recurring costs look at the last two years and a bit (a yearly invoice needs two).
  const recurringFrom = addMonths(today, -26)
  const yearFrom = `${year}-01-01`
  const billing = new BillingRepository(db)
  const [rows, settings, state, charges] = await Promise.all([
    expenseRows(erp.pool, yearFrom < recurringFrom ? yearFrom : recurringFrom),
    erp.master.settings(),
    billing.state(),
    billing.charges(),
  ])
  // Without saved company settings the cockpit assumes a small business, as elsewhere.
  const smallBusiness = settings?.smallBusiness ?? true
  const recurring = recurringCosts(rows.filter(r => r.issueDate >= recurringFrom), smallBusiness, today)
  return {
    year,
    currentYear,
    today,
    smallBusiness,
    summary: expenseSummary(rows.filter(r => r.issueDate.startsWith(`${year}-`)), smallBusiness, INCOMING_CATEGORIES),
    recurring,
    vercelConfigured: config.vercel !== null && config.vercel.billing,
    billing: state,
    charges,
  }
})
