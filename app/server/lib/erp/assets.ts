import type { Pool } from 'mysql2/promise'
import {
  type Asset, type AssetInput, type AssetMethod, type AssetYear, type DepreciationTotals, assetYear, depreciationSchedule, depreciationTotals,
  IMMEDIATE_LIMIT, suggestMethod, yearWarnings,
} from '#shared/lib/assets'
import { exec, num, one, rows } from './sql'

// Database side of the fixed assets (page "Anlagen"): the Anlagenverzeichnis and what it adds
// to the EÜR of a year. The computing is in shared/lib/assets.ts.

const day = (v: unknown) => (v instanceof Date ? `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}` : String(v).slice(0, 10))

const COLUMNS = `id, name, kind, origin, incoming_invoice_id AS incomingInvoiceId, acquired_on AS acquiredOn, cost_cents AS costCents, net_cents AS netCents,
  method, useful_life_months AS usefulLifeMonths, private_share_bp AS privateShareBp, disposed_on AS disposedOn, disposal_kind AS disposalKind,
  proceeds_cents AS proceedsCents, note`

function toAsset(r: Record<string, unknown>): Asset {
  return {
    id: num(r.id), name: String(r.name), kind: r.kind as Asset['kind'], origin: r.origin as Asset['origin'],
    incomingInvoiceId: r.incomingInvoiceId === null ? null : num(r.incomingInvoiceId), acquiredOn: day(r.acquiredOn),
    costCents: num(r.costCents), netCents: num(r.netCents), method: r.method as AssetMethod,
    usefulLifeMonths: r.usefulLifeMonths === null ? null : num(r.usefulLifeMonths), privateShareBp: num(r.privateShareBp),
    disposedOn: r.disposedOn === null ? null : day(r.disposedOn), disposalKind: r.disposalKind === null ? null : r.disposalKind as Asset['disposalKind'],
    proceedsCents: r.proceedsCents === null ? null : num(r.proceedsCents), note: r.note === null ? null : String(r.note),
  }
}

/** An incoming invoice that may hold an asset (over 250 € net), with what is already capitalized of it. */
export interface AssetCandidate {
  id: number
  supplierName: string
  number: string
  issueDate: string
  netCents: number
  grossCents: number
  category: string
  capitalizedCents: number
  suggestion: AssetMethod | null
}

/** One year of the fixed assets: what the EÜR and the Anlage AVEÜR need. */
export interface DepreciationYear {
  year: number
  /** Every asset that exists in the year, with its numbers of the year. */
  assets: { asset: Asset, year: AssetYear }[]
  totals: DepreciationTotals
  /**
   * Incoming invoices whose amount is (partly) capitalized: that part is written off through
   * the assets and must not count as a direct expense of the invoice as well. For all years,
   * because an invoice may be paid in another year than it was written off.
   */
  capitalized: { incomingInvoiceId: number, cents: number }[]
  /** German hints about the year's choices, e.g. a pool used for only part of the year. */
  warnings: string[]
}

export class AssetRepository {
  constructor(private readonly pool: Pool) {}

  async list(): Promise<Asset[]> {
    return (await rows<Record<string, unknown>>(this.pool, `SELECT ${COLUMNS} FROM fixed_assets ORDER BY acquired_on, id`)).map(toAsset)
  }

  async get(id: number): Promise<Asset | null> {
    const r = await one<Record<string, unknown>>(this.pool, `SELECT ${COLUMNS} FROM fixed_assets WHERE id = ?`, [id])
    return r === null ? null : toAsset(r)
  }

  /**
   * Checks the link to an incoming invoice: it exists, is a real invoice (no credit note, not
   * discarded) and the assets from it do not cost more than the invoice. German message or null.
   */
  async invoiceProblem(input: AssetInput, exceptAssetId: number | null): Promise<string | null> {
    if (input.incomingInvoiceId === null) return null
    const invoice = await one<{ kind: string, status: string, gross: unknown, currency: string }>(this.pool,
      'SELECT kind, status, gross_cents AS gross, currency FROM incoming_invoices WHERE id = ?', [input.incomingInvoiceId])
    if (invoice === null) return 'Diese Eingangsrechnung gibt es nicht.'
    if (invoice.kind !== 'invoice') return 'Eine Gutschrift kann kein Anlagegut sein.'
    if (invoice.status === 'discarded') return 'Diese Eingangsrechnung ist verworfen.'
    if (invoice.currency !== 'EUR' && num(invoice.gross) === 0) return 'Bei dieser Eingangsrechnung fehlt noch der Betrag in Euro.'
    const other = await one<{ s: unknown }>(this.pool, 'SELECT SUM(cost_cents) AS s FROM fixed_assets WHERE incoming_invoice_id = ? AND id <> ?',
      [input.incomingInvoiceId, exceptAssetId ?? 0])
    if (num(other?.s) + input.costCents > num(invoice.gross)) return 'Die Anlagegüter aus dieser Rechnung kosten zusammen mehr als die Rechnung (brutto).'
    return null
  }

  async create(input: AssetInput, now: string): Promise<number> {
    const result = await exec(this.pool, `INSERT INTO fixed_assets (name, kind, origin, incoming_invoice_id, acquired_on, cost_cents, net_cents, method,
      useful_life_months, private_share_bp, disposed_on, disposal_kind, proceeds_cents, note, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [...values(input), now, now])
    return result.insertId
  }

  async update(id: number, input: AssetInput, now: string): Promise<boolean> {
    const result = await exec(this.pool, `UPDATE fixed_assets SET name = ?, kind = ?, origin = ?, incoming_invoice_id = ?, acquired_on = ?, cost_cents = ?,
      net_cents = ?, method = ?, useful_life_months = ?, private_share_bp = ?, disposed_on = ?, disposal_kind = ?, proceeds_cents = ?, note = ?, updated_at = ?
      WHERE id = ?`, [...values(input), now, id])
    return result.affectedRows === 1
  }

  async remove(id: number): Promise<boolean> {
    return (await exec(this.pool, 'DELETE FROM fixed_assets WHERE id = ?', [id])).affectedRows === 1
  }

  /** Invoices of the year and the year before over 250 € net that are not fully capitalized yet. */
  async candidates(year: number, smallBusiness: boolean): Promise<AssetCandidate[]> {
    const list = await rows<Record<string, unknown>>(this.pool, `SELECT i.id, s.name AS supplierName, i.number, i.issue_date AS issueDate, i.net_cents AS netCents,
      i.gross_cents AS grossCents, i.category, (SELECT COALESCE(SUM(a.cost_cents), 0) FROM fixed_assets a WHERE a.incoming_invoice_id = i.id) AS capitalized
      FROM incoming_invoices i JOIN suppliers s ON s.id = i.supplier_id
      WHERE i.kind = 'invoice' AND i.status <> 'discarded' AND i.net_cents > ? AND i.issue_date BETWEEN ? AND ?
      ORDER BY i.issue_date DESC, i.id DESC`, [IMMEDIATE_LIMIT, `${year - 1}-01-01`, `${year}-12-31`])
    const poolYears = new Set((await this.list()).filter(a => a.method === 'pool').map(a => a.acquiredOn.slice(0, 4)))
    return list
      .map(r => ({
        id: num(r.id), supplierName: String(r.supplierName), number: String(r.number), issueDate: day(r.issueDate), netCents: num(r.netCents),
        grossCents: num(r.grossCents), category: String(r.category), capitalizedCents: num(r.capitalized),
        suggestion: suggestMethod(num(r.netCents), String(r.category), poolYears.has(day(r.issueDate).slice(0, 4))),
      }))
      .filter(c => c.capitalizedCents < (smallBusiness ? c.grossCents : c.netCents))
  }
}

function values(a: AssetInput): unknown[] {
  return [a.name, a.kind, a.origin, a.incomingInvoiceId, a.acquiredOn, a.costCents, a.netCents, a.method, a.usefulLifeMonths, a.privateShareBp,
    a.disposedOn, a.disposalKind, a.proceedsCents, a.note]
}

/**
 * The fixed assets of a year for the EÜR: depreciation by kind, GWG, the pool, book values
 * left at disposal, proceeds, private use, and which incoming invoices are capitalized.
 */
export async function yearDepreciation(pool: Pool, year: number): Promise<DepreciationYear> {
  const all = await new AssetRepository(pool).list()
  const assets = all.flatMap((asset) => {
    const y = assetYear(asset, year)
    return y === null ? [] : [{ asset, year: y }]
  })
  const capitalized = new Map<number, number>()
  for (const a of all) {
    if (a.incomingInvoiceId !== null) capitalized.set(a.incomingInvoiceId, (capitalized.get(a.incomingInvoiceId) ?? 0) + a.costCents)
  }
  return {
    year,
    assets,
    totals: depreciationTotals(assets),
    capitalized: [...capitalized.entries()].map(([incomingInvoiceId, cents]) => ({ incomingInvoiceId, cents })).sort((a, b) => a.incomingInvoiceId - b.incomingInvoiceId),
    warnings: yearWarnings(all, year),
  }
}

/** One asset with its whole schedule, for the detail page. */
export function assetDetail(asset: Asset): { asset: Asset, schedule: AssetYear[] } {
  return { asset, schedule: depreciationSchedule(asset) }
}
