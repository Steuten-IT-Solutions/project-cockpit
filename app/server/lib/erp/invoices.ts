import { createHash } from 'node:crypto'
import type { Pool, PoolConnection } from 'mysql2/promise'
import { addDays, discountReasonOf, documentNumber, euro, invoiceState, type Line, totals } from '#shared/lib/erp'
import { DRAFT_NUMBER, type Language, languageOf, NOTES } from '#shared/lib/language'
import type { CompanySettings, InvoiceDetail, InvoiceEvent, InvoiceSummary, Payment, Reminder } from '#shared/types/erp'
import { EngineInputError, type InvoiceEngine, type PartyDocument, type RenderDocument } from './engine'
import { skontoShares } from '#shared/lib/paymentTerms'
import { MasterData } from './masterData'
import { exec, INVOICE_LINE_COLUMNS, num, one, rows, type Sql, transaction } from './sql'

// Outgoing invoices (module 1). A draft can be changed freely. Finalizing gives it the
// next number, freezes seller and buyer, renders the ZUGFeRD PDF and the XML once and
// stores them; from then on the database refuses any change (triggers in 0013). The
// stored files are what was issued, so a download always returns the same bytes.
// Mistakes are corrected with a cancellation (Stornorechnung, type 381) of the whole
// invoice, or with a Rechnungskorrektur (also 381, partial = 1) that credits only some
// positions or amounts: the invoice stays valid and its open amount shrinks by it.

/** A message for the user (422), e.g. missing company data. */
export class InvoiceError extends Error {}

export interface DraftInput {
  customerId: number
  projectId: number | null
  deliveryDate: string
  paymentDays: number
  /** Skonto in basis points and its period in days; both null (or missing) = none. */
  skontoBp?: number | null
  skontoDays?: number | null
  note: string | null
  lines: Line[]
  source?: { type: string, id: number } | null
}

export type Seller = PartyDocument & { iban: string, bic: string | null, bankName: string | null }

/**
 * SQL condition: the 381 with this table alias was not taken back (see retract()). Every query that
 * subtracts cancellations or corrections needs it.
 */
export const notRetracted = (alias: string) => `NOT EXISTS (SELECT 1 FROM invoice_retractions x WHERE x.invoice_id = ${alias}.id)`

const SUMMARY = `SELECT i.id, i.type, i.status, i.number, i.customer_id AS customerId, c.name AS customerName, i.project_id AS projectId,
  i.issue_date AS issueDate, i.delivery_date AS deliveryDate, i.due_date AS dueDate, i.net_cents AS netCents, i.tax_cents AS taxCents,
  i.gross_cents AS grossCents, i.payment_days AS paymentDays, i.skonto_bp AS skontoBp, i.skonto_days AS skontoDays, i.note, i.hash, c.email AS customerEmail,
  (SELECT COALESCE(SUM(p.amount_cents), 0) FROM invoice_payments p WHERE p.invoice_id = i.id) AS paidCents,
  (SELECT COALESCE(SUM(p.skonto_cents), 0) FROM invoice_payments p WHERE p.invoice_id = i.id) AS skontoPaidCents,
  (SELECT COALESCE(MAX(r.level), 0) FROM invoice_reminders r WHERE r.invoice_id = i.id) AS reminderLevel,
  (SELECT MAX(e.created_at) FROM invoice_events e WHERE e.invoice_id = i.id AND e.event = 'sent') AS sentAt,
  pre.number AS precedingNumber, i.partial AS correction, IF(i.status = 'final', i.language, c.language) AS language,
  (SELECT s.number FROM invoices s WHERE s.preceding_invoice_id = i.id AND s.type = '381' AND s.partial = 0 AND s.status = 'final' AND ${notRetracted('s')} ORDER BY s.id LIMIT 1) AS cancelledBy,
  (SELECT COALESCE(SUM(s.gross_cents), 0) FROM invoices s WHERE s.preceding_invoice_id = i.id AND s.type = '381' AND s.partial = 1 AND s.status = 'final' AND ${notRetracted('s')}) AS creditedCents,
  EXISTS (SELECT 1 FROM invoice_retractions x WHERE x.invoice_id = i.id) AS retracted
  FROM invoices i JOIN customers c ON c.id = i.customer_id LEFT JOIN invoices pre ON pre.id = i.preceding_invoice_id`

type SummaryRow = Omit<InvoiceSummary, 'state' | 'correction' | 'retracted' | 'language'> & { language: string, correction: number | boolean, retracted: number | boolean, paymentDays: number, note: string | null, hash: string | null, customerEmail: string | null }

function summary(row: SummaryRow, today: string): Omit<SummaryRow, 'correction' | 'retracted' | 'language'> & { correction: boolean, retracted: boolean, language: Language, state: InvoiceSummary['state'] } {
  const paidCents = num(row.paidCents)
  const skontoPaidCents = num(row.skontoPaidCents)
  const reminderLevel = num(row.reminderLevel)
  const creditedCents = num(row.creditedCents)
  const correction = Number(row.correction) === 1
  const retracted = Number(row.retracted) === 1
  return {
    ...row, paidCents, skontoPaidCents, creditedCents, correction, retracted, reminderLevel, language: languageOf(row.language), netCents: num(row.netCents), taxCents: num(row.taxCents), grossCents: num(row.grossCents),
    state: invoiceState({ ...row, paidCents, skontoPaidCents, creditedCents, correction, retracted, cancelled: row.cancelledBy !== null }, today),
  }
}

/** The Skonto fields of the document for the PHP side (none when the draft offers none). */
function skontoOf(draft: { skontoBp: number | null, skontoDays: number | null }): Pick<RenderDocument, 'skontoBp' | 'skontoDays'> {
  return draft.skontoBp === null || draft.skontoDays === null ? {} : { skontoBp: draft.skontoBp, skontoDays: draft.skontoDays }
}

const sha256 = (data: Buffer | string) => createHash('sha256').update(data).digest('hex')

/** The chain link of a finalized invoice: SHA-256 of "prev_hash|number|sha256(xml)|sha256(pdf)". */
export function chainHash(prevHash: string | null, number: string, xmlSha: string, pdfSha: string): string {
  return sha256(`${prevHash ?? ''}|${number}|${xmlSha}|${pdfSha}`)
}

/** Checks a draft against the rules PHP would refuse, with German messages. */
export function finalizeProblem(lines: Line[], settings: CompanySettings | null, smallBusiness: boolean, exemptionReason: string | null): string | null {
  if (settings === null) return 'Bitte trage zuerst deine Firmendaten unter ERP → Einstellungen ein.'
  if (lines.length === 0) return 'Die Rechnung hat keine Positionen.'
  if (smallBusiness && lines.some(l => l.vatRate !== 0)) return 'Als Kleinunternehmer darfst du keine Umsatzsteuer ausweisen (§ 19 UStG). Bitte setze alle Positionen auf 0 %.'
  if (!smallBusiness && lines.some(l => l.vatRate === 0) && (exemptionReason ?? '').trim() === '') {
    return 'Für Positionen mit 0 % braucht die Rechnung einen Befreiungsgrund (Einstellungen).'
  }
  return null
}

/**
 * Checks the positions of a Rechnungskorrektur against the invoice: only its VAT rates
 * (the correction reduces the tax of exactly those rates, § 17 UStG), a positive amount,
 * and together with earlier corrections at most the invoice's gross amount.
 */
export function correctionProblem(invoiceLines: Line[], lines: Line[], remainingGross: number, smallBusiness: boolean): string | null {
  if (lines.length === 0) return 'Bitte wähle mindestens eine Position aus.'
  if (smallBusiness && lines.some(l => l.vatRate !== 0)) return 'Als Kleinunternehmer darfst du keine Umsatzsteuer ausweisen (§ 19 UStG).'
  const rates = new Set(invoiceLines.map(l => l.vatRate))
  const foreign = lines.find(l => !rates.has(l.vatRate))
  if (foreign !== undefined) return `„${foreign.name}“: Die Rechnung hat keine Position mit ${foreign.vatRate} % Umsatzsteuer.`
  const gross = totals(lines).gross
  if (gross <= 0) return 'Die Rechnungskorrektur muss einen Betrag größer als 0 haben.'
  if (gross > remainingGross) {
    return `Die Korrektur (${euro(gross)}) ist höher als der noch nicht gutgeschriebene Betrag der Rechnung (${euro(remainingGross)}).`
  }
  return null
}

/** An invoice about to be cancelled or corrected (InvoiceRepository.credited()). */
interface Credited {
  id: number
  number: string
  customerId: number
  projectId: number | null
  deliveryDate: string
  buyer: PartyDocument
  smallBusiness: boolean
  exemptionReason: string | null
  language: Language
  previousGrossCents: number
}

export class InvoiceRepository {
  constructor(private readonly pool: Pool) {}

  async list(today: string): Promise<InvoiceSummary[]> {
    const list = await rows<SummaryRow>(this.pool, `${SUMMARY} ORDER BY i.status = 'draft' DESC, i.issue_date DESC, i.number DESC, i.id DESC`)
    return list.map(r => summary(r, today))
  }

  async find(id: number, today: string): Promise<InvoiceDetail | null> {
    const row = await one<SummaryRow>(this.pool, `${SUMMARY} WHERE i.id = ?`, [id])
    if (row === null) return null
    const [lines, events, payments, reminders, entries, related] = await Promise.all([
      this.lines(id),
      rows<InvoiceEvent>(this.pool, 'SELECT event, detail, created_at AS createdAt FROM invoice_events WHERE invoice_id = ? ORDER BY id', [id]),
      rows<Payment>(this.pool, `SELECT id, paid_on AS paidOn, amount_cents AS amountCents, skonto_cents AS skontoCents, note,
        (SELECT COALESCE(SUM(s.tax_cents), 0) FROM invoice_payment_skonto s WHERE s.payment_id = p.id) AS skontoTaxCents
        FROM invoice_payments p WHERE invoice_id = ? ORDER BY paid_on, id`, [id]),
      rows<Reminder>(this.pool, 'SELECT id, level, sent_on AS sentOn, new_due_date AS newDueDate, recipient FROM invoice_reminders WHERE invoice_id = ? ORDER BY level, id', [id]),
      rows<{ id: number }>(this.pool, 'SELECT id FROM time_entries WHERE invoice_id = ? ORDER BY work_date, id', [id]),
      rows<{ id: number, number: string, issueDate: string, grossCents: number, correction: number }>(this.pool,
        `SELECT id, number, issue_date AS issueDate, gross_cents AS grossCents, partial AS correction FROM invoices
        WHERE status = 'final' AND ((preceding_invoice_id = ? AND ${notRetracted('invoices')}) OR id = (SELECT preceding_invoice_id FROM invoices WHERE id = ?)) ORDER BY chain_no`, [id, id]),
    ])
    return {
      ...summary(row, today), lines, events, reminders,
      payments: payments.map(p => ({ ...p, amountCents: num(p.amountCents), skontoCents: num(p.skontoCents), skontoTaxCents: num(p.skontoTaxCents) })),
      timeEntryIds: entries.map(e => e.id),
      previousGrossCents: row.type === '381' && row.status === 'draft' && related[0] ? await this.previousGross(related[0].id) : null,
      related: related.map(r => ({ ...r, grossCents: num(r.grossCents), correction: Number(r.correction) === 1 })),
    }
  }

  async lines(id: number, db: Sql = this.pool): Promise<Line[]> {
    return rows<Line>(db, `SELECT ${INVOICE_LINE_COLUMNS} FROM invoice_lines WHERE invoice_id = ? ORDER BY position, id`, [id])
  }

  /** The invoice's gross amount less the corrections that count. */
  private async previousGross(id: number): Promise<number> {
    const row = await one<{ cents: unknown }>(this.pool, `SELECT i.gross_cents - (SELECT COALESCE(SUM(s.gross_cents), 0) FROM invoices s
      WHERE s.preceding_invoice_id = i.id AND s.type = '381' AND s.status = 'final' AND ${notRetracted('s')}) AS cents FROM invoices i WHERE i.id = ?`, [id])
    return num(row?.cents)
  }

  async createDraft(d: DraftInput, now: string, db: Sql = this.pool): Promise<number> {
    const t = totals(d.lines)
    const result = await exec(db, `INSERT INTO invoices (type, status, customer_id, project_id, delivery_date, payment_days, skonto_bp, skonto_days, note, source_type, source_id,
      net_cents, tax_cents, gross_cents, created_at, updated_at) VALUES ('380', 'draft', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [d.customerId, d.projectId, d.deliveryDate, d.paymentDays, d.skontoBp ?? null, d.skontoBp == null ? null : d.skontoDays ?? null, d.note,
      d.source?.type ?? null, d.source?.id ?? null, t.net, t.tax, t.gross, now, now])
    await this.writeLines(db, result.insertId, d.lines)
    await this.event(db, result.insertId, 'created', d.source ? `aus ${d.source.type} ${d.source.id}` : null, now)
    return result.insertId
  }

  /** false if the invoice is no draft (any more). */
  async updateDraft(id: number, d: DraftInput, now: string): Promise<boolean> {
    return transaction(this.pool, async (db) => {
      const current = await one<{ status: string, type: string }>(db, 'SELECT status, type FROM invoices WHERE id = ? FOR UPDATE', [id])
      if (current?.status !== 'draft' || current.type !== '380') return false
      const t = totals(d.lines)
      await exec(db, `UPDATE invoices SET customer_id = ?, project_id = ?, delivery_date = ?, payment_days = ?, skonto_bp = ?, skonto_days = ?, note = ?,
        net_cents = ?, tax_cents = ?, gross_cents = ?, updated_at = ? WHERE id = ?`,
      [d.customerId, d.projectId, d.deliveryDate, d.paymentDays, d.skontoBp ?? null, d.skontoBp == null ? null : d.skontoDays ?? null, d.note, t.net, t.tax, t.gross, now, id])
      await exec(db, 'DELETE FROM invoice_lines WHERE invoice_id = ?', [id])
      await this.writeLines(db, id, d.lines)
      return true
    })
  }

  /** Deletes a draft; billed time entries and orders become open again. */
  async deleteDraft(id: number): Promise<boolean> {
    return transaction(this.pool, async (db) => {
      const current = await one<{ status: string }>(db, 'SELECT status FROM invoices WHERE id = ? FOR UPDATE', [id])
      if (current?.status !== 'draft') return false
      await exec(db, 'UPDATE time_entries SET invoice_id = NULL WHERE invoice_id = ?', [id])
      await exec(db, `UPDATE sales_documents SET invoice_id = NULL, status = 'sent' WHERE invoice_id = ? AND kind = 'order'`, [id])
      await exec(db, `UPDATE sales_documents SET invoice_id = NULL WHERE invoice_id = ? AND kind = 'quote'`, [id])
      await exec(db, 'DELETE FROM invoice_events WHERE invoice_id = ?', [id])
      await exec(db, 'DELETE FROM invoices WHERE id = ?', [id])
      return true
    })
  }

  private async writeLines(db: Sql, invoiceId: number, lines: Line[]): Promise<void> {
    for (const [i, l] of lines.entries()) {
      await exec(db, `INSERT INTO invoice_lines (invoice_id, position, name, description, quantity_milli, unit, unit_price_cents, vat_rate, discount_bp, discount_reason, period_from, period_to)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [invoiceId, i + 1, l.name, l.description, l.quantityMilli, l.unit, l.unitPriceCents, l.vatRate, l.discountBp,
        discountReasonOf(l.discountReason, l.discountBp), l.periodFrom ?? null, l.periodTo ?? null])
    }
  }

  async event(db: Sql, invoiceId: number, event: string, detail: string | null, now: string): Promise<void> {
    await exec(db, 'INSERT INTO invoice_events (invoice_id, event, detail, created_at) VALUES (?, ?, ?, ?)', [invoiceId, event, detail?.slice(0, 500) ?? null, now])
  }

  /** The draft as a PDF with the watermark ENTWURF; nothing is stored. */
  async preview(id: number, engine: InvoiceEngine, master: MasterData, today: string): Promise<Buffer> {
    const draft = await one<{ status: string, customerId: number, deliveryDate: string, paymentDays: number, skontoBp: number | null, skontoDays: number | null, note: string | null }>(this.pool,
      `SELECT status, customer_id AS customerId, delivery_date AS deliveryDate, payment_days AS paymentDays, skonto_bp AS skontoBp, skonto_days AS skontoDays, note
      FROM invoices WHERE id = ?`, [id])
    if (draft === null) throw new InvoiceError('Die Rechnung existiert nicht.')
    const [settings, customer, lines, logo] = await Promise.all([master.settings(), master.customer(draft.customerId), this.lines(id), master.logo()])
    if (customer === null) throw new InvoiceError('Der Kunde existiert nicht mehr.')
    const credit = await this.creditOf(this.pool, id, false)
    if (credit !== null) {
      if (settings === null) throw new InvoiceError('Bitte trage zuerst deine Firmendaten unter ERP → Einstellungen ein.')
      const { original, partial } = credit
      return (await render(engine, {
        ...this.document('draft', DRAFT_NUMBER[original.language], today, draft.deliveryDate, today, MasterData.seller(settings), original.buyer, credit.lines,
          { smallBusiness: original.smallBusiness, exemptionReason: original.exemptionReason }, credit.note, logo, original.language, '381', original.number, partial),
        previousGrossCents: partial ? original.previousGrossCents : null,
      })).pdf
    }
    const problem = finalizeProblem(lines, settings, settings?.smallBusiness ?? true, settings === null ? null : MasterData.exemptionReason(settings, customer.language))
    if (problem !== null) throw new InvoiceError(problem)
    const language = customer.language
    const document = this.document('draft', DRAFT_NUMBER[language], today, draft.deliveryDate, addDays(today, draft.paymentDays), MasterData.seller(settings!),
      MasterData.buyer(customer), lines, { smallBusiness: settings!.smallBusiness, exemptionReason: MasterData.exemptionReason(settings!, language) }, draft.note, logo, language)
    return (await render(engine, { ...document, ...skontoOf(draft) })).pdf
  }

  private document(mode: RenderDocument['mode'], number: string, issueDate: string, deliveryDate: string, dueDate: string, seller: Seller,
    buyer: PartyDocument, lines: Line[], tax: { smallBusiness: boolean, exemptionReason: string | null }, note: string | null,
    logo: { data: Buffer, type: string } | null, language: Language, type: '380' | '381' = '380', precedingNumber: string | null = null, correction = false): RenderDocument {
    const { iban, bic, bankName: _bank, ...party } = seller
    return {
      mode, number, type, issueDate, deliveryDate, dueDate, seller: party, buyer, lines, iban, bic, note, precedingNumber, correction, language,
      smallBusiness: tax.smallBusiness,
      // A small business's note comes from the PHP side in the document's language (Texts.php).
      exemptionReason: tax.smallBusiness ? null : tax.exemptionReason,
      logo: logo === null ? null : { data: logo.data.toString('base64'), type: logo.type },
    }
  }

  /**
   * Creates the counter rows outside the transaction. Inside it, two requests that both
   * inserted (or found) the row would each hold a shared lock and deadlock on FOR UPDATE.
   */
  private async ensureSequences(today: string): Promise<void> {
    await exec(this.pool, `INSERT IGNORE INTO number_sequences (kind, year, next_value) VALUES ('chain', 0, 1), ('invoice', ?, 1)`, [Number(today.slice(0, 4))])
  }

  /**
   * Finalizes a draft: number, frozen parties, PDF and XML, hash chain, all in one
   * transaction. Returns the number.
   */
  async finalize(id: number, engine: InvoiceEngine, master: MasterData, today: string, now: string): Promise<string> {
    const [settings, logo] = await Promise.all([master.settings(), master.logo(), this.ensureSequences(today)])
    return transaction(this.pool, async (db) => {
      // A finalized document is refused by finalizeIn(); its note must not be built a second time.
      const status = await one<{ status: string }>(db, 'SELECT status FROM invoices WHERE id = ?', [id])
      const credit = status?.status === 'draft' ? await this.creditOf(db, id, true) : null
      if (credit === null) return this.finalizeIn(db, id, engine, settings, logo, today, now, null)
      const { original, partial, note, reason } = credit
      await exec(db, `UPDATE invoices SET note = ? WHERE id = ? AND status = 'draft'`, [note, id])
      const number = await this.finalizeIn(db, id, engine, settings, logo, today, now, {
        precedingNumber: original.number, buyer: original.buyer, smallBusiness: original.smallBusiness, exemptionReason: original.exemptionReason,
        correction: partial, previousGrossCents: partial ? original.previousGrossCents : null, language: original.language,
      })
      const suffix = reason === null ? '' : `: ${reason}`
      await this.event(db, original.id, partial ? 'corrected' : 'cancelled', `${partial ? '' : 'durch '}${number}${suffix}`, now)
      return number
    })
  }

  private async finalizeIn(db: PoolConnection, id: number, engine: InvoiceEngine, settings: CompanySettings | null,
    logo: { data: Buffer, type: string } | null, today: string, now: string,
    cancellation: { precedingNumber: string, buyer: PartyDocument, smallBusiness: boolean, exemptionReason: string | null, correction: boolean, previousGrossCents: number | null, language: Language } | null): Promise<string> {
    const draft = await one<{ status: string, type: '380' | '381', customerId: number, deliveryDate: string, paymentDays: number, skontoBp: number | null, skontoDays: number | null, note: string | null }>(db,
      `SELECT status, type, customer_id AS customerId, delivery_date AS deliveryDate, payment_days AS paymentDays, skonto_bp AS skontoBp, skonto_days AS skontoDays, note
      FROM invoices WHERE id = ? FOR UPDATE`, [id])
    if (draft === null) throw new InvoiceError('Die Rechnung existiert nicht.')
    if (draft.status !== 'draft') throw new InvoiceError('Die Rechnung ist bereits festgeschrieben.')
    const lines = await this.lines(id, db)
    // A cancellation or correction keeps buyer and language of the invoice it refers to;
    // a new invoice takes the customer's current ones, frozen from now on.
    let buyer = cancellation?.buyer ?? null
    let language = cancellation?.language ?? 'de'
    if (buyer === null) {
      const customer = await new MasterData(db).customer(draft.customerId)
      if (customer === null) throw new InvoiceError('Der Kunde existiert nicht mehr.')
      buyer = MasterData.buyer(customer)
      language = customer.language
    }
    const smallBusiness = cancellation?.smallBusiness ?? settings?.smallBusiness ?? true
    const exemptionReason = cancellation !== null ? cancellation.exemptionReason : settings === null ? null : MasterData.exemptionReason(settings, language)
    const problem = finalizeProblem(lines, settings, smallBusiness, exemptionReason)
    if (problem !== null) throw new InvoiceError(problem)
    const seller = MasterData.seller(settings!)

    // Row locks serialize finalizing: one chain row for the hash chain, one row per year
    // for the numbers. A second request waits here until the first one has committed.
    const year = Number(today.slice(0, 4))
    const chain = await one<{ next: number }>(db, `SELECT next_value AS next FROM number_sequences WHERE kind = 'chain' AND year = 0 FOR UPDATE`)
    const sequence = await one<{ next: number }>(db, `SELECT next_value AS next FROM number_sequences WHERE kind = 'invoice' AND year = ? FOR UPDATE`, [year])
    const number = documentNumber('invoice', year, sequence!.next)
    const chainNo = chain!.next
    const prev = chainNo === 1 ? null : await one<{ hash: string }>(db, 'SELECT hash FROM invoices WHERE chain_no = ?', [chainNo - 1])
    if (chainNo > 1 && prev === null) throw new Error(`Hash chain broken: invoice with chain_no ${chainNo - 1} is missing.`)

    const dueDate = addDays(today, draft.paymentDays)
    const t = totals(lines)
    const document = this.document('invoice', number, today, draft.deliveryDate, dueDate, seller, buyer, lines,
      { smallBusiness, exemptionReason }, draft.note, logo, language, draft.type, cancellation?.precedingNumber ?? null, cancellation?.correction ?? false)
    // Only an invoice offers Skonto; a cancellation or correction never does.
    const { pdf, xml } = await render(engine, draft.type === '380' ? { ...document, ...skontoOf(draft) } : { ...document, previousGrossCents: cancellation?.previousGrossCents ?? null })
    if (xml === null) throw new Error('The engine returned no XML for an invoice.')
    const pdfSha = sha256(pdf)
    const xmlSha = sha256(xml)
    const hash = chainHash(prev?.hash ?? null, number, xmlSha, pdfSha)

    await exec(db, 'INSERT INTO invoice_documents (invoice_id, kind, content, sha256, created_at) VALUES (?, \'pdf\', ?, ?, ?), (?, \'xml\', ?, ?, ?)',
      [id, pdf, pdfSha, now, id, Buffer.from(xml, 'utf8'), xmlSha, now])
    await exec(db, `UPDATE invoices SET status = 'final', language = ?, number = ?, issue_date = ?, due_date = ?, seller = ?, buyer = ?, small_business = ?,
      exemption_reason = ?, net_cents = ?, tax_cents = ?, gross_cents = ?, finalized_at = ?, chain_no = ?, prev_hash = ?, hash = ?, updated_at = ?
      WHERE id = ? AND status = 'draft'`,
    [language, number, today, dueDate, JSON.stringify(seller), JSON.stringify(buyer), smallBusiness ? 1 : 0, smallBusiness ? null : exemptionReason,
      t.net, t.tax, t.gross, now, chainNo, prev?.hash ?? null, hash, now, id])
    await exec(db, `UPDATE number_sequences SET next_value = next_value + 1 WHERE (kind = 'chain' AND year = 0) OR (kind = 'invoice' AND year = ?)`, [year])
    await this.event(db, id, 'finalized', number, now)
    return number
  }

  /**
   * The invoice a cancellation or correction refers to, checked: finalized, not cancelled, and for a
   * cancellation (partial false) without earlier corrections. With lock (inside a transaction) two
   * requests cannot cancel it twice or credit more than its amount. previousGrossCents is what the
   * invoice amounts to before this document.
   */
  private async credited(db: Sql, id: number, partial: boolean, lock: boolean): Promise<Credited> {
    const original = await one<Omit<Credited, 'previousGrossCents' | 'smallBusiness' | 'language' | 'buyer'> & { status: string, type: string, grossCents: number, buyer: string, smallBusiness: number, language: string }>(db,
      `SELECT id, status, type, number, customer_id AS customerId, project_id AS projectId, delivery_date AS deliveryDate, buyer, language,
        small_business AS smallBusiness, exemption_reason AS exemptionReason, gross_cents AS grossCents FROM invoices WHERE id = ?${lock ? ' FOR UPDATE' : ''}`, [id])
    if (original === null) throw new InvoiceError('Die Rechnung existiert nicht.')
    if (original.status !== 'final' || original.type !== '380') throw new InvoiceError(`Nur festgeschriebene Rechnungen können ${partial ? 'korrigiert' : 'storniert'} werden.`)
    const earlier = await rows<{ partial: number, grossCents: number }>(db,
      `SELECT partial, gross_cents AS grossCents FROM invoices WHERE preceding_invoice_id = ? AND type = '381' AND status = 'final' AND ${notRetracted('invoices')}`, [id])
    if (earlier.some(e => Number(e.partial) === 0)) throw new InvoiceError('Die Rechnung ist bereits storniert.')
    const credited = earlier.reduce((sum, e) => sum + num(e.grossCents), 0)
    if (!partial && credited > 0) throw new InvoiceError('Zu dieser Rechnung gibt es schon eine Rechnungskorrektur. Schreibe den Rest bitte mit einer weiteren Rechnungskorrektur gut.')
    return { ...original, previousGrossCents: num(original.grossCents) - credited, smallBusiness: Number(original.smallBusiness) === 1,
      language: languageOf(original.language), buyer: JSON.parse(original.buyer) as PartyDocument }
  }

  /**
   * A draft of a cancellation (partial false) or of a Rechnungskorrektur (partial true) of an invoice.
   * It starts with the invoice's lines unless a correction brings its own. An open draft of the same
   * kind is returned instead of a second one. The reason is kept as the draft's note; finalizing
   * turns it into the printed sentence in the invoice's language.
   */
  async draftCredit(id: number, partial: boolean, lines: Line[] | null, reason: string | null, now: string): Promise<number> {
    return transaction(this.pool, async (db) => {
      const original = await this.credited(db, id, partial, true)
      const invoiceLines = await this.lines(id, db)
      if (lines === null) {
        const open = await one<{ id: number }>(db, `SELECT id FROM invoices WHERE preceding_invoice_id = ? AND type = '381' AND partial = ? AND status = 'draft' ORDER BY id LIMIT 1`, [id, partial ? 1 : 0])
        if (open !== null) return open.id
      }
      else {
        const problem = correctionProblem(invoiceLines, lines, original.previousGrossCents, original.smallBusiness)
        if (problem !== null) throw new InvoiceError(problem)
      }
      const draftId = await this.createDraft({ customerId: original.customerId, projectId: original.projectId, deliveryDate: original.deliveryDate, paymentDays: 0, note: reason, lines: lines ?? invoiceLines }, now, db)
      await exec(db, `UPDATE invoices SET type = '381', preceding_invoice_id = ?, partial = ? WHERE id = ?`, [id, partial ? 1 : 0, draftId])
      return draftId
    })
  }

  /** Saves reason and, for a correction, lines of a credit draft; a cancellation always covers the whole invoice. */
  async updateCreditDraft(id: number, lines: Line[], reason: string | null, now: string): Promise<boolean> {
    return transaction(this.pool, async (db) => {
      const draft = await one<{ status: string, type: string, partial: number }>(db, 'SELECT status, type, partial FROM invoices WHERE id = ? FOR UPDATE', [id])
      if (draft?.status !== 'draft' || draft.type !== '381') return false
      await exec(db, 'UPDATE invoices SET note = ?, updated_at = ? WHERE id = ?', [reason, now, id])
      if (Number(draft.partial) === 1) {
        const t = totals(lines)
        await exec(db, 'UPDATE invoices SET net_cents = ?, tax_cents = ?, gross_cents = ? WHERE id = ?', [t.net, t.tax, t.gross, id])
        await exec(db, 'DELETE FROM invoice_lines WHERE invoice_id = ?', [id])
        await this.writeLines(db, id, lines)
      }
      return true
    })
  }

  /** What a credit draft needs for its PDF; null for an invoice draft. */
  private async creditOf(db: Sql, id: number, lock: boolean): Promise<{ original: Credited, partial: boolean, lines: Line[], note: string | null, reason: string | null } | null> {
    const draft = await one<{ type: string, partial: number, precedingId: number | null, note: string | null }>(db,
      'SELECT type, partial, preceding_invoice_id AS precedingId, note FROM invoices WHERE id = ?', [id])
    if (draft?.type !== '381' || draft.precedingId === null) return null
    const partial = Number(draft.partial) === 1
    const original = await this.credited(db, draft.precedingId, partial, lock)
    const lines = await this.lines(id, db)
    const problem = partial ? correctionProblem(await this.lines(original.id, db), lines, original.previousGrossCents, original.smallBusiness) : null
    if (problem !== null) throw new InvoiceError(problem)
    const reason = draft.note === '' ? null : draft.note
    const note = reason === null ? null : partial ? NOTES.correctionReason(original.language, reason) : NOTES.cancellationReason(original.language, reason)
    return { original, partial, lines, note, reason }
  }

  /**
   * Takes back a cancellation or correction that was never sent, e.g. because of a wrong amount.
   * A document the customer has can only be corrected by another document, so that is refused. The
   * document keeps its number (numbers need not be consecutive, UStAE 14.5 Abs. 10) and its files.
   */
  async retract(id: number, reason: string | null, now: string): Promise<string> {
    return transaction(this.pool, async (db) => {
      const preceding = await one<{ id: number | null }>(db, 'SELECT preceding_invoice_id AS id FROM invoices WHERE id = ?', [id])
      // Same lock as credited(), so the sum of the corrections cannot change meanwhile.
      if (preceding?.id) await one(db, 'SELECT id FROM invoices WHERE id = ? FOR UPDATE', [preceding.id])
      const document = await one<{ number: string, type: string, status: string, sent: number, retracted: number }>(db,
        `SELECT i.number, i.type, i.status, EXISTS (SELECT 1 FROM invoice_events e WHERE e.invoice_id = i.id AND e.event = 'sent') AS sent,
          NOT ${notRetracted('i')} AS retracted FROM invoices i WHERE i.id = ? FOR UPDATE`, [id])
      if (!preceding?.id || document === null || document.type !== '381' || document.status !== 'final') throw new InvoiceError('Nur Rechnungskorrekturen und Stornorechnungen können zurückgezogen werden.')
      if (Number(document.retracted) === 1) throw new InvoiceError(`${document.number} ist schon zurückgezogen.`)
      if (Number(document.sent) === 1) throw new InvoiceError(`${document.number} wurde schon verschickt und kann nicht mehr zurückgezogen werden.`)
      await exec(db, 'INSERT INTO invoice_retractions (invoice_id, reason, created_at) VALUES (?, ?, ?)', [id, reason, now])
      await this.event(db, id, 'retracted', reason, now)
      await this.event(db, preceding.id, 'credit-retracted', `${document.number}${reason ? `: ${reason}` : ''}`, now)
      return document.number
    })
  }

  async file(id: number, kind: 'pdf' | 'xml'): Promise<{ content: Buffer, number: string } | null> {
    return one<{ content: Buffer, number: string }>(this.pool,
      'SELECT d.content, i.number FROM invoice_documents d JOIN invoices i ON i.id = d.invoice_id WHERE d.invoice_id = ? AND d.kind = ?', [id, kind])
  }

  /**
   * A payment received; skontoCents is the Skonto the customer deducted with it (0: none).
   * The Skonto is stored split by VAT rate (skontoShares), so the reports reduce taxable
   * amount and output VAT in the period of the payment (§ 17 UStG).
   */
  async addPayment(id: number, p: { paidOn: string, amountCents: number, skontoCents?: number, note: string | null }, now: string): Promise<void> {
    await transaction(this.pool, db => this.addPaymentIn(db, id, p, now))
  }

  /** addPayment inside a running transaction (bank.ts); returns the id of the payment. */
  async addPaymentIn(db: Sql, id: number, p: { paidOn: string, amountCents: number, skontoCents?: number, note: string | null }, now: string): Promise<number> {
    const skonto = p.skontoCents ?? 0
    const shares = skontoShares(await this.lines(id, db), skonto)
    const result = await exec(db, 'INSERT INTO invoice_payments (invoice_id, paid_on, amount_cents, skonto_cents, note, created_at) VALUES (?, ?, ?, ?, ?, ?)', [id, p.paidOn, p.amountCents, skonto, p.note, now])
    for (const s of shares) {
      await exec(db, 'INSERT INTO invoice_payment_skonto (payment_id, vat_rate, net_cents, tax_cents) VALUES (?, ?, ?, ?)', [result.insertId, s.vatRate, s.netCents, s.taxCents])
    }
    const tax = shares.reduce((sum, s) => sum + s.taxCents, 0)
    await this.event(db, id, 'payment', `${p.paidOn}: ${p.amountCents} ct${skonto > 0 ? ` + ${skonto} ct Skonto (USt ${tax} ct)` : ''}${p.note ? ` (${p.note})` : ''}`, now)
    return result.insertId
  }

  async deletePayment(id: number, paymentId: number, now: string): Promise<boolean> {
    return transaction(this.pool, async (db) => {
      // The lock keeps a booking from being assigned to the payment meanwhile.
      if (await one(db, 'SELECT id FROM invoice_payments WHERE id = ? AND invoice_id = ? FOR UPDATE', [paymentId, id]) === null) return false
      if (await one(db, 'SELECT id FROM bank_transactions WHERE invoice_payment_id = ? LIMIT 1', [paymentId]) !== null) {
        throw new InvoiceError('Die Zahlung gehört zu einer Buchung im Kontoauszug. Löse dort zuerst die Zuordnung (Seite Kontoauszüge).')
      }
      return this.deletePaymentIn(db, id, paymentId, now)
    })
  }

  async deletePaymentIn(db: Sql, id: number, paymentId: number, now: string): Promise<boolean> {
    const payment = await one<{ paidOn: string, amountCents: number }>(db, 'SELECT paid_on AS paidOn, amount_cents AS amountCents FROM invoice_payments WHERE id = ? AND invoice_id = ?', [paymentId, id])
    if (payment === null) return false
    await exec(db, 'DELETE FROM invoice_payments WHERE id = ?', [paymentId])
    await this.event(db, id, 'payment-deleted', `${payment.paidOn}: ${payment.amountCents} ct`, now)
    return true
  }

  async addReminder(id: number, r: { level: number, sentOn: string, newDueDate: string, recipient: string, body: string }, now: string): Promise<void> {
    await exec(this.pool, 'INSERT INTO invoice_reminders (invoice_id, level, sent_on, new_due_date, recipient, body, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [id, r.level, r.sentOn, r.newDueDate, r.recipient, r.body, now])
  }

  /**
   * Recomputes every stored file's SHA-256 and the hash chain. Any change made around
   * the application (directly in the database) shows up here.
   */
  async verify(): Promise<{ count: number, problems: string[] }> {
    const list = await rows<{ id: number, number: string, chainNo: number, prevHash: string | null, hash: string }>(this.pool,
      `SELECT id, number, chain_no AS chainNo, prev_hash AS prevHash, hash FROM invoices WHERE status = 'final' ORDER BY chain_no`)
    const problems: string[] = []
    let prev: string | null = null
    for (const [i, inv] of list.entries()) {
      if (inv.chainNo !== i + 1) problems.push(`${inv.number}: Lücke in der Kette vor Glied ${inv.chainNo}.`)
      if (inv.prevHash !== prev) problems.push(`${inv.number}: Verweis auf die vorige Rechnung stimmt nicht.`)
      const docs = await rows<{ kind: string, content: Buffer, sha256: string }>(this.pool, 'SELECT kind, content, sha256 FROM invoice_documents WHERE invoice_id = ?', [inv.id])
      const pdf = docs.find(d => d.kind === 'pdf')
      const xml = docs.find(d => d.kind === 'xml')
      if (pdf === undefined || xml === undefined) {
        problems.push(`${inv.number}: Datei fehlt.`)
      }
      else {
        if (sha256(pdf.content) !== pdf.sha256) problems.push(`${inv.number}: PDF wurde verändert.`)
        if (sha256(xml.content) !== xml.sha256) problems.push(`${inv.number}: XML wurde verändert.`)
        if (chainHash(inv.prevHash, inv.number, xml.sha256, pdf.sha256) !== inv.hash) problems.push(`${inv.number}: Prüfsumme stimmt nicht.`)
      }
      prev = inv.hash
    }
    return { count: list.length, problems }
  }
}

/** Renders and turns refusals of the PHP side into a message for the user. */
export async function render(engine: InvoiceEngine, document: RenderDocument): Promise<{ pdf: Buffer, xml: string | null }> {
  try {
    return await engine.render(document)
  }
  catch (e) {
    if (e instanceof EngineInputError) throw new InvoiceError(`Das Dokument konnte nicht erzeugt werden: ${e.message}`)
    throw e
  }
}

