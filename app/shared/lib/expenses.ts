import { addDays, addMonths, type PendingEuro, splitCents } from './erp'

// Costs derived from incoming invoices (the "Kosten" page). Nothing here is entered by
// hand any more: every cost is an incoming invoice, and recurring costs are recognized
// from the dates of a supplier's invoices. German UI text.

/** One incoming invoice as the cost view needs it; discarded ones are left out before. */
export interface ExpenseRow {
  id: number
  supplierId: number
  supplierName: string
  number: string
  kind: string // 'invoice' or 'credit'
  status: string // 'open' or 'paid'
  issueDate: string
  netCents: number
  grossCents: number
  /** What was actually debited, if it differed from the invoice (bank fees, exchange). */
  paidCents: number | null
  /** The gross amount in its own currency while the euro amount is unknown (cents above are 0). */
  pending?: { currency: string, cents: number } | null
  category: string
  /** Projects with their share in basis points; empty for an invoice without a project. */
  projects: { projectId: number, name: string, shareBp: number }[]
}

/**
 * What an invoice costs, in cents, negative for credit notes. A small business (§ 19 UStG)
 * cannot deduct input tax, so its cost is the gross amount; otherwise the net amount. A
 * debit that differed from the invoice adds the difference (e.g. a card fee abroad).
 */
export function expenseCents(row: Pick<ExpenseRow, 'kind' | 'netCents' | 'grossCents' | 'paidCents'>, smallBusiness: boolean): number {
  const base = smallBusiness ? row.grossCents : row.netCents
  const difference = row.paidCents === null ? 0 : row.paidCents - row.grossCents
  return (row.kind === 'credit' ? -1 : 1) * (base + difference)
}

/** A total split by shares, exact to the cent; negative totals are split like positive ones. */
export function splitSigned(cents: number, sharesBp: number[]): number[] {
  return cents < 0 ? splitCents(-cents, sharesBp).map(c => -c) : splitCents(cents, sharesBp)
}

export interface Ranked { key: string, label: string, cents: number }

export interface ExpenseSummary {
  total: number
  /** Index 0 is January. */
  months: number[]
  byCategory: Ranked[]
  bySupplier: Ranked[]
  /** key '' collects invoices without a project. */
  byProject: Ranked[]
  /** Invoices missing from all sums, because their euro amount is not known yet. */
  pending: PendingEuro[]
}

/** The rows without a euro amount yet; credit notes negative. */
export function pendingRows(rows: ExpenseRow[]): PendingEuro[] {
  return rows.flatMap(r => r.pending
    ? [{ id: r.id, supplierName: r.supplierName, number: r.number, issueDate: r.issueDate, currency: r.pending.currency, cents: (r.kind === 'credit' ? -1 : 1) * r.pending.cents }]
    : [])
}

function ranked(map: Map<string, Ranked>): Ranked[] {
  return [...map.values()].filter(r => r.cents !== 0).sort((a, b) => b.cents - a.cents || a.label.localeCompare(b.label, 'de'))
}

function add(map: Map<string, Ranked>, key: string, label: string, cents: number) {
  const known = map.get(key) ?? { key, label, cents: 0 }
  known.cents += cents
  map.set(key, known)
}

/** Sums of the rows by invoice date month, category, supplier and project. */
export function expenseSummary(rows: ExpenseRow[], smallBusiness: boolean, categories: Record<string, string>): ExpenseSummary {
  const months = Array.from({ length: 12 }, () => 0)
  const byCategory = new Map<string, Ranked>()
  const bySupplier = new Map<string, Ranked>()
  const byProject = new Map<string, Ranked>()
  let total = 0
  for (const row of rows) {
    const cents = expenseCents(row, smallBusiness)
    total += cents
    months[Number(row.issueDate.slice(5, 7)) - 1]! += cents
    add(byCategory, row.category, categories[row.category] ?? row.category, cents)
    add(bySupplier, String(row.supplierId), row.supplierName, cents)
    if (row.projects.length === 0) {
      add(byProject, '', 'ohne Projekt', cents)
    }
    else {
      splitSigned(cents, row.projects.map(p => p.shareBp)).forEach((part, i) => {
        const p = row.projects[i]!
        add(byProject, String(p.projectId), p.name, part)
      })
    }
  }
  return { total, months, byCategory: ranked(byCategory), bySupplier: ranked(bySupplier), byProject: ranked(byProject), pending: pendingRows(rows) }
}

export const RECURRING_INTERVALS: Record<number, string> = { 1: 'monatlich', 3: 'vierteljährlich', 6: 'halbjährlich', 12: 'jährlich' }

/** Days an expected invoice may be late before the cockpit says it is missing. */
const GRACE_DAYS: Record<number, number> = { 1: 7, 3: 14, 6: 21, 12: 30 }

/** At most this many of the latest invoices decide the interval and the amount. */
const LOOK_BACK = 4

export interface RecurringCost {
  supplierId: number
  supplierName: string
  intervalMonths: number
  /** Average cost of the latest invoices, per interval. */
  amountCents: number
  /** The same per month (a yearly 120 € is 10 € a month). */
  monthlyCents: number
  lastDate: string
  nextDate: string
  /** The next invoice should be there by now (with some days of grace). */
  missing: boolean
  category: string
  projects: ExpenseRow['projects']
}

/** Whole days from a to b, both 'YYYY-MM-DD'. */
function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000)
}

/**
 * The interval in months that the gap between two invoice dates fits, or null. The
 * tolerance is generous (a monthly invoice can come 25 to 37 days later), because
 * suppliers do not always invoice on the same day.
 */
export function intervalOf(from: string, to: string): number | null {
  const gap = daysBetween(from, to)
  for (const months of [1, 3, 6, 12]) {
    const expected = months * 30.44
    if (Math.abs(gap - expected) <= Math.max(6, expected * 0.15)) return months
  }
  return null
}

/**
 * Suppliers that invoice regularly. A supplier counts as recurring when its latest
 * invoices (at least two, credit notes not counted) came at the same interval: monthly,
 * quarterly, half-yearly or yearly. Several invoices of one supplier at irregular times
 * (e.g. prepaid credits bought when needed) are no recurring cost. A supplier whose
 * invoice has been missing for a whole further interval is taken as ended and left out.
 */
export function recurringCosts(rows: ExpenseRow[], smallBusiness: boolean, today: string): RecurringCost[] {
  const bySupplier = new Map<number, ExpenseRow[]>()
  for (const row of rows) {
    if (row.kind !== 'invoice') continue
    bySupplier.set(row.supplierId, [...(bySupplier.get(row.supplierId) ?? []), row])
  }
  const out: RecurringCost[] = []
  for (const list of bySupplier.values()) {
    const latest = list.sort((a, b) => a.issueDate.localeCompare(b.issueDate) || a.id - b.id).slice(-LOOK_BACK)
    if (latest.length < 2) continue
    const intervals = latest.slice(1).map((row, i) => intervalOf(latest[i]!.issueDate, row.issueDate))
    const months = intervals[intervals.length - 1]
    if (months === null || months === undefined || intervals.some(m => m !== months)) continue
    const last = latest[latest.length - 1]!
    const nextDate = addMonths(last.issueDate, months)
    const grace = GRACE_DAYS[months]!
    if (today > addDays(addMonths(nextDate, months), grace)) continue
    // An invoice without a euro amount yet counts for the dates, but not for the average.
    const known = latest.filter(row => !row.pending)
    const amountCents = known.length === 0 ? 0 : Math.round(known.reduce((sum, row) => sum + expenseCents(row, smallBusiness), 0) / known.length)
    out.push({
      supplierId: last.supplierId,
      supplierName: last.supplierName,
      intervalMonths: months,
      amountCents,
      monthlyCents: Math.round(amountCents / months),
      lastDate: last.issueDate,
      nextDate,
      missing: today > addDays(nextDate, grace),
      category: last.category,
      projects: last.projects,
    })
  }
  return out.sort((a, b) => b.monthlyCents - a.monthlyCents || a.supplierName.localeCompare(b.supplierName, 'de'))
}

/** The share of a recurring cost that falls on one project, per month. */
export function projectMonthlyCents(cost: RecurringCost, projectId: number): number {
  const index = cost.projects.findIndex(p => p.projectId === projectId)
  if (index < 0) return 0
  return splitSigned(cost.monthlyCents, cost.projects.map(p => p.shareBp))[index]!
}
