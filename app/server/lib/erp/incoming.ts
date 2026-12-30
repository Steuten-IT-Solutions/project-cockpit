import { createHash } from 'node:crypto'
import type { Pool } from 'mysql2/promise'
import { euroParts, euroPending, originalGross } from '#shared/lib/erp'
import type { IncomingInvoice, ProjectShare, Supplier } from '#shared/types/erp'
import { describeLines, describeText } from './describe'
import { EngineInputError, type IncomingFields, type InvoiceEngine } from './engine'
import { incomingType } from './files'
import { DESCRIPTION_LENGTH, type IncomingInput, type SupplierInput } from './forms'
import { InvoiceError } from './invoices'
import { invoiceText } from './ocr'
import { exec, num, one, rows, type Sql, transaction } from './sql'

// Incoming invoices (module 3). The received file is stored once and never changed. For
// an e-invoice (ZUGFeRD PDF, CII or UBL XML) the fields are read from its XML, which is what
// counts legally; for anything else (a plain PDF, a photo) they are typed in by hand.
// Two checks protect against paying twice or paying a fraudster: the same file or the
// same supplier invoice number cannot be entered twice, and an IBAN that differs from
// the supplier's earlier invoices is flagged.

const COLUMNS = `i.id, i.supplier_id AS supplierId, s.name AS supplierName, i.status, i.kind, i.related_incoming_id AS relatedId, i.number, i.description, i.issue_date AS issueDate, i.due_date AS dueDate,
  i.net_cents AS netCents, i.tax_cents AS taxCents, i.gross_cents AS grossCents, i.currency, i.original_net_cents AS originalNetCents,
  i.original_tax_cents AS originalTaxCents, i.exchange_rate AS exchangeRate, i.category, i.project_id AS projectId, i.iban, i.note,
  i.format, i.file_name AS fileName, i.file_type AS fileType, i.paid_on AS paidOn, i.paid_cents AS paidCents, i.paid_from AS paidFrom, i.discarded_reason AS discardedReason, i.created_at AS createdAt`

const SUPPLIER_COLUMNS = 'id, name, vat_id AS vatId, tax_number AS taxNumber, iban, email, street, postcode, city, country, note'

/** What was typed in for a file without e-invoice data. */
export interface ManualEntry { supplierId: number | null, supplierName: string | null, fields: IncomingInput }

/** A proposed "Was wurde gekauft" for an invoice without one; null when the document gave none. */
export interface DescriptionSuggestion { id: number, supplierName: string, number: string, issueDate: string, kind: string, description: string | null }

const maybe = (v: unknown) => v === null || v === undefined ? null : Number(v)
const amounts = (i: IncomingInvoice): IncomingInvoice => ({ ...i, netCents: num(i.netCents), taxCents: num(i.taxCents), grossCents: num(i.grossCents),
  originalNetCents: maybe(i.originalNetCents), originalTaxCents: maybe(i.originalTaxCents), exchangeRate: maybe(i.exchangeRate), paidCents: maybe(i.paidCents) })

/** The project with the largest share (the first on a tie), kept in incoming_invoices.project_id. */
const mainProject = (projects: ProjectShare[]) => [...projects].sort((a, b) => b.shareBp - a.shareBp)[0]?.projectId ?? null

/** Replaces the project shares of an invoice. */
async function writeShares(db: Sql, id: number, projects: ProjectShare[]): Promise<void> {
  await exec(db, 'DELETE FROM incoming_invoice_projects WHERE incoming_invoice_id = ?', [id])
  for (const p of projects) {
    await exec(db, 'INSERT INTO incoming_invoice_projects (incoming_invoice_id, project_id, share_bp) VALUES (?, ?, ?)', [id, p.projectId, p.shareBp])
  }
}

/**
 * Fills in the euro amounts of an invoice in another currency that was entered before the debit:
 * the debited (or refunded) amount is its euro amount. Does nothing for any other invoice.
 */
export async function settleEuro(db: Sql, id: number, paidCents: number | null): Promise<void> {
  const row = await one<{ currency: string, grossCents: unknown, originalNetCents: unknown, originalTaxCents: unknown }>(db, `SELECT currency, gross_cents AS grossCents,
    original_net_cents AS originalNetCents, original_tax_cents AS originalTaxCents FROM incoming_invoices WHERE id = ? AND status <> 'discarded' FOR UPDATE`, [id])
  if (row === null) return
  const invoice = { currency: row.currency, grossCents: num(row.grossCents), originalNetCents: num(row.originalNetCents), originalTaxCents: num(row.originalTaxCents) }
  if (!euroPending(invoice)) return
  if (paidCents === null) throw new InvoiceError('Bitte den Betrag in Euro eintragen, wie er auf dem Konto gebucht wurde.')
  const parts = euroParts(paidCents, invoice.originalNetCents, invoice.originalTaxCents)
  await exec(db, 'UPDATE incoming_invoices SET net_cents = ?, tax_cents = ?, gross_cents = ?, exchange_rate = ? WHERE id = ?',
    [parts.netCents, parts.taxCents, paidCents, (originalGross(invoice) / paidCents).toFixed(6), id])
}

export class IncomingRepository {
  constructor(private readonly pool: Pool) {}

  async list(): Promise<IncomingInvoice[]> {
    const list = await rows<IncomingInvoice>(this.pool, `SELECT ${COLUMNS} FROM incoming_invoices i JOIN suppliers s ON s.id = i.supplier_id
      ORDER BY i.status = 'open' DESC, i.issue_date DESC, i.id DESC`)
    return this.withShares(list, 'SELECT incoming_invoice_id AS id, project_id AS projectId, share_bp AS shareBp FROM incoming_invoice_projects', [])
  }

  async find(id: number): Promise<IncomingInvoice | null> {
    const row = await one<IncomingInvoice>(this.pool, `SELECT ${COLUMNS} FROM incoming_invoices i JOIN suppliers s ON s.id = i.supplier_id WHERE i.id = ?`, [id])
    if (row === null) return null
    return (await this.withShares([row], `SELECT incoming_invoice_id AS id, project_id AS projectId, share_bp AS shareBp FROM incoming_invoice_projects
      WHERE incoming_invoice_id = ?`, [id]))[0]!
  }

  /** Adds the project shares (largest first) to the invoices. */
  private async withShares(list: IncomingInvoice[], sql: string, params: unknown[]): Promise<IncomingInvoice[]> {
    const byInvoice = new Map<number, ProjectShare[]>()
    for (const r of await rows<{ id: number, projectId: unknown, shareBp: unknown }>(this.pool, sql, params)) {
      byInvoice.set(r.id, [...(byInvoice.get(r.id) ?? []), { projectId: num(r.projectId), shareBp: num(r.shareBp) }])
    }
    return list.map(i => ({ ...amounts(i), projectId: i.projectId === null ? null : num(i.projectId),
      projects: (byInvoice.get(i.id) ?? []).sort((a, b) => b.shareBp - a.shareBp || a.projectId - b.projectId) }))
  }

  /** The IBANs the supplier's other invoices asked for, to spot a changed account. */
  async otherIbans(invoice: IncomingInvoice): Promise<string[]> {
    const list = await rows<{ iban: string }>(this.pool, `SELECT DISTINCT iban FROM incoming_invoices
      WHERE supplier_id = ? AND id <> ? AND iban IS NOT NULL AND status <> 'discarded'`, [invoice.supplierId, invoice.id])
    const supplier = await this.supplier(invoice.supplierId)
    return [...new Set([...list.map(r => r.iban), ...(supplier?.iban ? [supplier.iban] : [])])]
  }

  async file(id: number): Promise<{ content: Buffer, name: string, type: string } | null> {
    return one(this.pool, `SELECT f.content, i.file_name AS name, i.file_type AS type FROM incoming_invoice_files f
      JOIN incoming_invoices i ON i.id = f.incoming_invoice_id WHERE f.incoming_invoice_id = ?`, [id])
  }

  async suppliers(): Promise<Supplier[]> {
    return rows<Supplier>(this.pool, `SELECT ${SUPPLIER_COLUMNS} FROM suppliers WHERE archived_at IS NULL ORDER BY name, id`)
  }

  async supplier(id: number): Promise<Supplier | null> {
    return one<Supplier>(this.pool, `SELECT ${SUPPLIER_COLUMNS} FROM suppliers WHERE id = ?`, [id])
  }

  async addSupplier(s: SupplierInput, now: string): Promise<number> {
    return (await exec(this.pool, `INSERT INTO suppliers (name, vat_id, tax_number, iban, email, street, postcode, city, country, note, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [s.name, s.vatId, s.taxNumber, s.iban, s.email, s.street, s.postcode, s.city, s.country, s.note, now])).insertId
  }

  async updateSupplier(id: number, s: SupplierInput): Promise<void> {
    await exec(this.pool, `UPDATE suppliers SET name = ?, vat_id = ?, tax_number = ?, iban = ?, email = ?, street = ?, postcode = ?, city = ?, country = ?, note = ? WHERE id = ?`,
      [s.name, s.vatId, s.taxNumber, s.iban, s.email, s.street, s.postcode, s.city, s.country, s.note, id])
  }

  /**
   * Stores an uploaded invoice. An e-invoice fills itself; otherwise `manual` must be
   * given. Returns the new id and warnings for the user.
   */
  async upload(file: { name: string, data: Buffer }, manual: ManualEntry | string | null, category: string, projects: ProjectShare[],
    engine: InvoiceEngine, now: string): Promise<{ id: number, warnings: string[], format: string }> {
    const type = incomingType(file.data)
    if (type === null) throw new InvoiceError('Erlaubt sind E-Rechnungen (XML), PDF-Dateien und Fotos (PNG, JPEG).')
    const sha = createHash('sha256').update(file.data).digest('hex')
    const same = await one<{ id: number }>(this.pool, 'SELECT id FROM incoming_invoices WHERE file_sha256 = ?', [sha])
    if (same !== null) throw new InvoiceError(`Diese Datei wurde bereits erfasst (Eingangsrechnung Nr. ${same.id}).`)

    let fields: IncomingFields | null = null
    if (type === 'application/pdf' || type === 'application/xml') {
      try {
        fields = await engine.read(file.data)
      }
      catch (e) {
        if (!(e instanceof EngineInputError)) throw e
        if (type === 'application/xml') throw new InvoiceError('Die XML-Datei ist keine lesbare E-Rechnung (XRechnung oder ZUGFeRD, Format CII oder UBL).')
      }
    }
    const warnings: string[] = []
    let values: IncomingInput
    let supplierId: number
    if (fields !== null) {
      if (fields.currency !== 'EUR') throw new InvoiceError(`Die Rechnung ist in ${fields.currency}; das Cockpit rechnet nur in Euro.`)
      if (fields.typeCode === '381') warnings.push('Das ist eine Gutschrift (Rechnungsart 381). Sie ist als Gutschrift erfasst und mindert die Ausgaben; verknüpfe sie bei Bedarf mit der ursprünglichen Rechnung.')
      if (fields.issueDate === null || fields.number === '') throw new InvoiceError('Der E-Rechnung fehlen Nummer oder Datum.')
      supplierId = await this.supplierFor(fields.supplier, fields.iban, now)
      values = {
        number: fields.number.slice(0, 60), description: describeLines(fields.lines), issueDate: fields.issueDate, dueDate: fields.dueDate, netCents: fields.netCents,
        taxCents: fields.taxCents, grossCents: fields.grossCents, category, projects, iban: fields.iban, note: null,
        currency: 'EUR', originalNetCents: null, originalTaxCents: null, exchangeRate: null,
        kind: fields.typeCode === '381' ? 'credit' : 'invoice', relatedId: null,
      }
      if (fields.dueCents !== fields.grossCents) warnings.push(`Zu zahlen sind laut Rechnung ${(fields.dueCents / 100).toFixed(2).replace('.', ',')} € (Anzahlungen oder Rundung).`)
    }
    else {
      if (manual === null) throw new InvoiceError('Die Datei enthält keine E-Rechnung. Bitte trage Lieferant, Nummer, Datum und Beträge ein.')
      if (typeof manual === 'string') throw new InvoiceError(manual)
      if (manual.supplierId !== null) {
        if (await this.supplier(manual.supplierId) === null) throw new InvoiceError('Unbekannter Lieferant.')
        supplierId = manual.supplierId
      }
      else if (manual.supplierName !== null) {
        supplierId = await this.supplierFor({ name: manual.supplierName, vatId: null, taxNumber: null, street: null, postcode: null, city: null, country: null, email: null }, manual.fields.iban, now)
      }
      else {
        throw new InvoiceError('Bitte einen Lieferanten wählen oder den Namen eines neuen eintragen.')
      }
      values = { ...manual.fields, category, projects }
    }

    await this.checkRelated(values, null, supplierId)
    const twin = await one<{ id: number }>(this.pool, `SELECT id FROM incoming_invoices WHERE supplier_id = ? AND number = ? AND kind = ? AND status <> 'discarded'`, [supplierId, values.number, values.kind])
    if (twin !== null) throw new InvoiceError(`Die ${values.kind === 'credit' ? 'Gutschrift' : 'Rechnung'} ${values.number} dieses Lieferanten ist bereits erfasst (Eingangsrechnung Nr. ${twin.id}).`)

    const format = fields === null ? 'other' : fields.format
    const id = await transaction(this.pool, async (db) => {
      const result = await exec(db, `INSERT INTO incoming_invoices (supplier_id, status, number, description, issue_date, due_date, net_cents, tax_cents, gross_cents,
        currency, original_net_cents, original_tax_cents, exchange_rate, kind, related_incoming_id,
        category, project_id, iban, note, format, file_name, file_type, file_sha256, created_at, updated_at)
        VALUES (?, 'open', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [supplierId, values.number, values.description, values.issueDate, values.dueDate, values.netCents, values.taxCents, values.grossCents,
        values.currency, values.originalNetCents, values.originalTaxCents, values.exchangeRate, values.kind, values.relatedId, values.category,
        mainProject(values.projects), values.iban, values.note, format, file.name.slice(0, 190), type, sha, now, now])
      await exec(db, 'INSERT INTO incoming_invoice_files (incoming_invoice_id, content, created_at) VALUES (?, ?, ?)', [result.insertId, file.data, now])
      await writeShares(db, result.insertId, values.projects)
      return result.insertId
    })
    const created = await this.find(id)
    const known = await this.otherIbans(created!)
    if (values.iban !== null && known.length > 0 && !known.includes(values.iban)) {
      warnings.push(`Achtung: Die IBAN ${values.iban} weicht von früheren Rechnungen dieses Lieferanten ab. Bitte vor dem Bezahlen telefonisch bestätigen lassen (Betrugsmasche „geänderte Bankverbindung“).`)
    }
    return { id, warnings, format }
  }

  /** A credit may refer to another (not discarded) invoice of the same supplier, not to itself or another credit. */
  private async checkRelated(v: IncomingInput, id: number | null, supplierId: number): Promise<void> {
    if (v.relatedId === null) return
    const related = await one<{ supplierId: number, kind: string, status: string }>(this.pool,
      'SELECT supplier_id AS supplierId, kind, status FROM incoming_invoices WHERE id = ?', [v.relatedId])
    if (related === null || v.relatedId === id || related.kind !== 'invoice' || related.status === 'discarded') throw new InvoiceError('Die Gutschrift kann nur zu einer erfassten Rechnung gehören.')
    if (related.supplierId !== supplierId) throw new InvoiceError('Die Gutschrift und die Rechnung müssen vom selben Lieferanten sein.')
  }

  /** The supplier with this VAT id (or exactly this name); a new one otherwise. */
  private async supplierFor(s: IncomingFields['supplier'], iban: string | null, now: string): Promise<number> {
    const found = s.vatId !== null
      ? await one<{ id: number }>(this.pool, 'SELECT id FROM suppliers WHERE vat_id = ? ORDER BY id LIMIT 1', [s.vatId])
      : null
    const byName = found ?? await one<{ id: number }>(this.pool, 'SELECT id FROM suppliers WHERE name = ? ORDER BY id LIMIT 1', [s.name])
    if (byName !== null) return byName.id
    const name = s.name.trim() === '' ? 'Unbekannter Lieferant' : s.name.slice(0, 100)
    const result = await exec(this.pool, `INSERT INTO suppliers (name, vat_id, tax_number, iban, email, street, postcode, city, country, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [name, s.vatId?.slice(0, 20) ?? null, s.taxNumber?.slice(0, 30) ?? null, iban, s.email?.slice(0, 190) ?? null,
      s.street?.slice(0, 100) ?? null, s.postcode?.slice(0, 10) ?? null, s.city?.slice(0, 100) ?? null, s.country?.slice(0, 2) ?? null, now])
    return result.insertId
  }

  async update(id: number, v: IncomingInput, now: string): Promise<boolean> {
    const current = await this.find(id)
    if (current === null) return false
    await this.checkRelated(v, id, current.supplierId)
    if (current.status === 'paid' && euroPending(v)) throw new InvoiceError('Die Rechnung ist als bezahlt markiert, deshalb braucht sie den Betrag in Euro.')
    // An invoice that credit notes refer to cannot become a credit note itself.
    if (v.kind === 'credit' && current.kind === 'invoice'
      && await one(this.pool, 'SELECT id FROM incoming_invoices WHERE related_incoming_id = ? LIMIT 1', [id]) !== null) {
      throw new InvoiceError('Zu dieser Rechnung gibt es Gutschriften; sie kann daher selbst keine Gutschrift sein.')
    }
    return transaction(this.pool, async (db) => {
      const result = await exec(db, `UPDATE incoming_invoices SET number = ?, description = ?, issue_date = ?, due_date = ?, net_cents = ?, tax_cents = ?, gross_cents = ?,
        currency = ?, original_net_cents = ?, original_tax_cents = ?, exchange_rate = ?, kind = ?, related_incoming_id = ?,
        category = ?, project_id = ?, iban = ?, note = ?, updated_at = ? WHERE id = ? AND status <> 'discarded'`,
      [v.number, v.description, v.issueDate, v.dueDate, v.netCents, v.taxCents, v.grossCents, v.currency, v.originalNetCents, v.originalTaxCents, v.exchangeRate,
        v.kind, v.relatedId, v.category, mainProject(v.projects), v.iban, v.note, now, id])
      if (result.affectedRows === 0) return false
      await writeShares(db, id, v.projects)
      return true
    })
  }

  /**
   * Suggestions for what was bought, for up to `limit` invoices that do not say it yet: from the
   * stored document, else the note (where it was written before the field existed). Nothing is
   * stored; `more` tells that further invoices are waiting.
   */
  async suggestDescriptions(engine: InvoiceEngine, limit: number, readText: typeof invoiceText = invoiceText): Promise<{ list: DescriptionSuggestion[], more: boolean }> {
    const found = await rows<{ id: number, supplierName: string, number: string, issueDate: string, kind: string, note: string | null, format: string, type: string, content: Buffer }>(this.pool,
      `SELECT i.id, s.name AS supplierName, i.number, i.issue_date AS issueDate, i.kind, i.note, i.format, i.file_type AS type, f.content
        FROM incoming_invoices i JOIN suppliers s ON s.id = i.supplier_id JOIN incoming_invoice_files f ON f.incoming_invoice_id = i.id
        WHERE i.description IS NULL AND i.status <> 'discarded' ORDER BY i.issue_date DESC, i.id DESC LIMIT ?`, [limit + 1])
    const list: DescriptionSuggestion[] = []
    // One after the other: each document starts a program on the server.
    for (const i of found.slice(0, limit)) {
      let description: string | null = null
      if (i.format === 'other') {
        description = describeText((await readText(i.content, i.type)).text)
      }
      else {
        try {
          description = describeLines((await engine.read(i.content)).lines)
        }
        catch (e) {
          if (!(e instanceof EngineInputError)) throw e
        }
      }
      list.push({ id: num(i.id), supplierName: i.supplierName, number: i.number, issueDate: String(i.issueDate).slice(0, 10), kind: i.kind,
        description: description ?? (i.note === null ? null : i.note.replace(/\s+/g, ' ').trim().slice(0, DESCRIPTION_LENGTH)) })
    }
    return { list, more: found.length > limit }
  }

  /** Says for several invoices what was bought. Only fills in what is missing; returns how many were. */
  async describe(list: { id: number, description: string }[]): Promise<number> {
    return transaction(this.pool, async (db) => {
      let count = 0
      for (const i of list) {
        // updated_at stays: lastPaidFrom() reads the latest choice of an account from it.
        count += (await exec(db, `UPDATE incoming_invoices SET description = ? WHERE id = ? AND description IS NULL AND status <> 'discarded'`, [i.description, i.id])).affectedRows
      }
      return count
    })
  }

  /**
   * Paid on a date (null: open again); paidCents only when the debit differed from the gross
   * amount, or when that is not known yet (settleEuro); paidFrom 'private' when it was paid from a private account (a Privateinlage).
   * An invoice assigned to a bank booking is changed only by undoing the assignment.
   */
  async setPaid(id: number, paidOn: string | null, now: string, paidCents: number | null = null, paidFrom: 'business' | 'private' | null = null): Promise<boolean> {
    if (await one(this.pool, `SELECT id FROM bank_transactions WHERE incoming_invoice_id = ? AND status = 'matched' LIMIT 1`, [id]) !== null) {
      throw new InvoiceError('Diese Rechnung ist einer Buchung vom Kontoauszug zugeordnet. Löse die Zuordnung unter Kontoauszüge, um sie zu ändern.')
    }
    return transaction(this.pool, async (db) => {
      if (paidOn !== null) await settleEuro(db, id, paidCents)
      const result = await exec(db, `UPDATE incoming_invoices SET status = ?, paid_on = ?, paid_cents = IF(? IS NULL OR ? = gross_cents, NULL, ?), paid_from = ?, updated_at = ?
        WHERE id = ? AND status <> 'discarded'`,
      [paidOn === null ? 'open' : 'paid', paidOn, ...Array(3).fill(paidOn === null ? null : paidCents), paidOn === null ? null : paidFrom, now, id])
      return result.affectedRows > 0
    })
  }

  /** The account of the invoice marked as paid last, as the default for the next one. */
  async lastPaidFrom(): Promise<'business' | 'private'> {
    const row = await one<{ paidFrom: string }>(this.pool, `SELECT paid_from AS paidFrom FROM incoming_invoices WHERE paid_from IS NOT NULL ORDER BY updated_at DESC, id DESC LIMIT 1`)
    return row?.paidFrom === 'private' ? 'private' : 'business'
  }

  /** A wrong entry (e.g. no invoice at all) is set aside with a reason; the file stays. */
  async discard(id: number, reason: string, now: string): Promise<boolean> {
    const result = await exec(this.pool, `UPDATE incoming_invoices SET status = 'discarded', discarded_reason = ?, updated_at = ? WHERE id = ? AND status <> 'discarded'`, [reason, now, id])
    return result.affectedRows > 0
  }
}
