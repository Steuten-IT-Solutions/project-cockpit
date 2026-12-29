import { euroPending, originalGross } from '#shared/lib/erp'
import type { ExpenseRow } from '#shared/lib/expenses'
import { num, rows, type Sql } from './sql'

// Loads incoming invoices for the costs view (shared/lib/expenses.ts does the sums).
// Discarded invoices are no costs and are left out.

/** Incoming invoices dated from `from` on (optionally of one project), with their project shares. */
export async function expenseRows(db: Sql, from: string, projectId: number | null = null): Promise<ExpenseRow[]> {
  const onlyProject = projectId === null ? '' : 'AND EXISTS (SELECT 1 FROM incoming_invoice_projects x WHERE x.incoming_invoice_id = i.id AND x.project_id = ?)'
  const params: unknown[] = projectId === null ? [from] : [from, projectId]
  const invoices = await rows<{ id: number, supplierId: number, supplierName: string, number: string, kind: string, status: string, issueDate: string,
    net: unknown, gross: unknown, paid: unknown, currency: string, originalNet: unknown, originalTax: unknown, category: string }>(db,
  `SELECT i.id, i.supplier_id AS supplierId, s.name AS supplierName, i.number, i.kind, i.status, i.issue_date AS issueDate, i.net_cents AS net,
    i.gross_cents AS gross, i.paid_cents AS paid, i.currency, i.original_net_cents AS originalNet, i.original_tax_cents AS originalTax, i.category
    FROM incoming_invoices i JOIN suppliers s ON s.id = i.supplier_id
    WHERE i.status <> 'discarded' AND i.issue_date >= ? ${onlyProject} ORDER BY i.issue_date, i.id`, params)
  const shares = new Map<number, ExpenseRow['projects']>()
  if (invoices.length > 0) {
    for (const r of await rows<{ id: number, projectId: number, name: string, bp: unknown }>(db,
      `SELECT a.incoming_invoice_id AS id, a.project_id AS projectId, p.name, a.share_bp AS bp FROM incoming_invoice_projects a
       JOIN projects p ON p.id = a.project_id WHERE a.incoming_invoice_id IN (?) ORDER BY a.share_bp DESC, a.project_id`, [invoices.map(i => i.id)])) {
      shares.set(r.id, [...(shares.get(r.id) ?? []), { projectId: Number(r.projectId), name: r.name, shareBp: num(r.bp) }])
    }
  }
  const pending = (i: typeof invoices[number]): ExpenseRow['pending'] => {
    const amounts = { currency: i.currency, grossCents: num(i.gross), originalNetCents: num(i.originalNet), originalTaxCents: num(i.originalTax) }
    return euroPending(amounts) ? { currency: i.currency, cents: originalGross(amounts) } : null
  }
  return invoices.map(i => ({
    id: i.id,
    number: i.number,
    pending: pending(i),
    supplierId: i.supplierId,
    supplierName: i.supplierName,
    kind: i.kind,
    status: i.status,
    issueDate: i.issueDate.slice(0, 10),
    netCents: num(i.net),
    grossCents: num(i.gross),
    paidCents: i.paid === null ? null : num(i.paid),
    category: i.category,
    projects: shares.get(i.id) ?? [],
  }))
}
