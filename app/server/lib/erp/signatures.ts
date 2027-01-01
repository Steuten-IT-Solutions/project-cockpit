import { createHash, randomBytes } from 'node:crypto'
import type { Pool } from 'mysql2/promise'
import { cleanText, day, documentNumber, isEmail, SMALL_BUSINESS_NOTE, today } from '#shared/lib/erp'
import { localTime } from '#shared/lib/format'
import { addressee, greeting } from '#shared/lib/personName'
import { appointmentLabel, contractName, type Delivery, futureSentence, maybeBeforePeriodEnds, orderSentence, ordersNothing, RATE_BILLING, RATE_SUBJECT, rateSentences, type SignatureChoices, type SignatureFacts, type SignatureKind, signatureSentences, type Stroke, strokesFrom, termsSentence } from '#shared/lib/signatures'
import type { CompanySettings, ConfirmationView, Customer, SignatureDetail, SignatureSummary } from '#shared/types/erp'
import { letterMail } from './documentMail'
import type { InvoiceEngine, SignatureDocument } from './engine'
import { InvoiceError } from './invoices'
import type { Attachment, HtmlBody, MailSender } from './mail'
import { MasterData } from './masterData'
import { type Appointment, eventKey, linkAppointment } from './orderAppointments'
import { currentTerms, SalesRepository, termsFileName, WITHDRAWAL_FILE_NAME, withdrawalNotice } from './sales'
import { sendDocument } from './sending'
import { exec, one, rows, type Sql, transaction } from './sql'

// Signing on site: the customer signs on the phone or tablet (migration 0075). Three steps:
//   prepare()  stores the terms and the withdrawal notice exactly as the customer will read them
//   sendMail() sends these papers before signing (a consumer needs them before, on paper or, if
//              they agree, by e-mail: Art. 246a § 4 EGBGB) and the signed copy afterwards
//   sign()     checks the declarations, draws the signature into the PDF and stores it for good
// Instead of signing on site the customer can confirm from afar: sendLink() mails the papers with a
// link, confirm() stores the same PDF with the confirmation in place of the drawing.
// The sentences are in shared/lib/signatures.ts.

export interface SignatureInput { customerId: number, kind: SignatureKind, documentId: number | null, subject: string | null, price: string | null, /** Only the calendar sets it (server/api/calendar/event-order.post.ts). */ appointment?: Appointment | null }

/** The appointment an order names, as the customer reads it. */
export interface NamedAppointment { key: string, start: string, allDay: boolean }

export interface SignInput extends SignatureChoices { signerName: string, place: string | null, strokes: Stroke[], receiptStrokes: Stroke[] | null }

/** What the methods need from the request (server/utils/erp.ts). */
export interface SignatureServices { engine: InvoiceEngine, master: MasterData, timezone: string, now: () => string }

/** The input of a new signature; a German message if something is missing. */
export function signatureFromBody(body: Record<string, unknown>): SignatureInput | string {
  const id = (value: unknown) => {
    const n = Number(value)
    return Number.isSafeInteger(n) && n > 0 ? n : null
  }
  const documentId = id(body.documentId)
  // The document names its customer, so none is needed here (0 is replaced in prepare()).
  if (documentId !== null) return { customerId: 0, kind: 'document', documentId, subject: null, price: null }
  const customerId = id(body.customerId)
  if (customerId === null) return 'Bitte einen Kunden wählen.'
  if (body.kind === 'terms') return { customerId, kind: 'terms', documentId: null, subject: null, price: null }
  if (body.kind !== 'job' && body.kind !== 'rate') return 'Unbekannte Art der Unterschrift.'
  const rate = body.kind === 'rate'
  const subject = cleanText(body.subject, 2000, true) ?? (rate ? RATE_SUBJECT : null)
  const price = cleanText(body.price, 500, true)
  if (subject === null) return 'Bitte beschreibe, was gemacht werden soll.'
  if (price === null) return rate ? 'Bitte gib den Stundensatz an.' : 'Bitte gib den Preis an oder wie er berechnet wird.'
  return { customerId, kind: body.kind, documentId: null, subject, price }
}

/** The customer's declarations; a German message if something is missing. */
export function signFromBody(body: Record<string, unknown>, facts: SignatureFacts): SignInput | string {
  const signerName = cleanText(body.signerName, 150)
  const place = cleanText(body.place, 100)
  if (signerName === null) return 'Bitte den Namen eintragen.'
  if (place === null) return 'Bitte den Ort eintragen.'
  const strokes = strokesFrom(body.strokes)
  if (strokes === null) return 'Bitte im Feld unterschreiben.'
  const delivery: Delivery | null = body.delivery === 'paper' || body.delivery === 'email' ? body.delivery : null
  let receiptStrokes: Stroke[] | null = null
  if (facts.withdrawal) {
    if (delivery === null) return 'Bitte angeben, ob die Unterlagen auf Papier oder per E-Mail übergeben wurden.'
    receiptStrokes = strokesFrom(body.receiptStrokes)
    if (receiptStrokes === null) return 'Bitte auch den Empfang der Widerrufsbelehrung unterschreiben.'
  }
  return {
    signerName, place, strokes, receiptStrokes, channel: 'onsite',
    delivery: facts.withdrawal ? delivery : null,
    termsFuture: facts.termsDate !== null && (ordersNothing(facts.kind) || body.termsFuture === true),
    earlyStart: facts.withdrawal && body.earlyStart === true,
  }
}

/** The declarations made on the page behind the link; a German message (to the customer) if something is missing. */
export function confirmFromBody(body: Record<string, unknown>, facts: SignatureFacts): SignInput | string {
  const signerName = cleanText(body.signerName, 150)
  if (signerName === null) return 'Bitte tragen Sie Ihren Namen ein.'
  return {
    signerName, place: null, strokes: [], receiptStrokes: null, channel: 'link', delivery: 'email',
    termsFuture: facts.termsDate !== null && (ordersNothing(facts.kind) || body.termsFuture === true),
    earlyStart: facts.withdrawal && body.earlyStart === true,
  }
}

/** Days a link can be used to confirm, and how long the page still shows what was confirmed. */
export const LINK_DAYS = 14
const SHOWN_DAYS = 30
const addDaysUtc = (at: string, days: number): string => new Date(Date.parse(`${at.replace(' ', 'T')}Z`) + days * 86_400_000).toISOString().slice(0, 19).replace('T', ' ')
const tokenHash = (token: string): string => createHash('sha256').update(token).digest('hex')
const INVALID_LINK = 'Dieser Link gilt nicht mehr. Bitte fordern Sie einen neuen an.'

const COLUMNS = `s.id, s.number, s.customer_id AS customerId, c.name AS customerName, s.document_id AS documentId, d.number AS documentNumber, d.kind AS documentKind,
  s.kind, s.subject, s.price, s.withdrawal IS NOT NULL AS withdrawal, s.terms_date AS termsDate, s.created_at AS createdAt, s.signed_at AS signedAt,
  s.signer_name AS signerName, s.place, s.delivery, s.terms_future AS termsFuture, s.early_start AS earlyStart,
  (SELECT MAX(m.sent_at) FROM signature_mails m WHERE m.signature_id = s.id AND m.purpose = 'papers') AS papersSentAt,
  (SELECT m.recipient FROM signature_mails m WHERE m.signature_id = s.id AND m.purpose = 'papers' ORDER BY m.id DESC LIMIT 1) AS papersSentTo,
  (SELECT MAX(m.sent_at) FROM signature_mails m WHERE m.signature_id = s.id AND m.purpose = 'copy') AS copySentAt,
  s.consumer, s.channel, s.link_sent_at AS linkSentAt, s.link_sent_to AS linkSentTo, s.link_expires_at AS linkExpiresAt,
  (SELECT MIN(w.received_at) FROM contract_withdrawals w WHERE w.signature_id = s.id) AS withdrawnAt,
  s.appointment_start AS appointmentStart, s.appointment_all_day AS appointmentAllDay,
  (SELECT COUNT(*) FROM signature_appointments a WHERE a.signature_id = s.id) AS appointmentCount`
const FROM = 'FROM signatures s JOIN customers c ON c.id = s.customer_id LEFT JOIN sales_documents d ON d.id = s.document_id'

type Row = SignatureSummary & { consumer: number }
const clean = ({ consumer: _, ...r }: Row): SignatureSummary => ({ ...r, withdrawal: Number(r.withdrawal) === 1, termsFuture: Number(r.termsFuture) === 1, earlyStart: Number(r.earlyStart) === 1, appointmentAllDay: Number(r.appointmentAllDay) === 1 })

export type SignaturePart = 'signed' | 'order' | 'document' | 'terms' | 'withdrawal'

const pdfFile = (filename: string, content: Buffer): Attachment => ({ filename, contentType: 'application/pdf', content })

export class SignatureRepository {
  constructor(private readonly pool: Pool) {}

  async list(filter: { customerId?: number | null, documentId?: number | null } = {}): Promise<SignatureSummary[]> {
    const where: string[] = []
    const params: number[] = []
    if (filter.customerId) {
      where.push('s.customer_id = ?')
      params.push(filter.customerId)
    }
    if (filter.documentId) {
      where.push('s.document_id = ?')
      params.push(filter.documentId)
    }
    return (await rows<Row>(this.pool, `SELECT ${COLUMNS} ${FROM} ${where.length === 0 ? '' : `WHERE ${where.join(' AND ')}`} ORDER BY s.signed_at IS NULL DESC, s.id DESC`, params)).map(clean)
  }

  /** The order of a customer an appointment of the calendar belongs to: the one linked last. */
  async forAppointment(eventId: string, customerId: number): Promise<SignatureSummary | null> {
    const row = await one<Row>(this.pool, `SELECT ${COLUMNS} ${FROM} JOIN signature_appointments l ON l.signature_id = s.id WHERE l.event_key = ? AND s.customer_id = ? ORDER BY l.id DESC LIMIT 1`, [eventKey(eventId), customerId])
    return row === null ? null : clean(row)
  }

  /** Orders without a quote that a further appointment of the customer can belong to, newest first. */
  async openOrders(customerId: number, limit = 10): Promise<SignatureSummary[]> {
    return (await this.list({ customerId })).filter(s => s.kind === 'job' && s.withdrawnAt === null).sort((a, b) => b.id - a.id).slice(0, limit)
  }

  /** The key of the appointment an order names (see eventKey). */
  async namedKey(id: number): Promise<string | null> {
    return (await one<{ value: string | null }>(this.pool, 'SELECT appointment_key AS value FROM signatures WHERE id = ?', [id]))?.value ?? null
  }

  /**
   * Lets an order nobody confirmed name another appointment or time. What the customer got so far
   * names the old one, so link and papers no longer count; false if it was confirmed meanwhile.
   */
  async nameAppointment(id: number, a: NamedAppointment): Promise<boolean> {
    return transaction(this.pool, async (db) => {
      const row = await one<{ signedAt: string | null }>(db, 'SELECT signed_at AS signedAt FROM signatures WHERE id = ? FOR UPDATE', [id])
      if (row === null || row.signedAt !== null) return false
      await exec(db, 'DELETE FROM signature_mails WHERE signature_id = ?', [id])
      await exec(db, `UPDATE signatures SET appointment_key = ?, appointment_start = ?, appointment_all_day = ?, link_token_hash = NULL, link_sent_to = NULL, link_sent_at = NULL, link_expires_at = NULL WHERE id = ?`,
        [a.key, a.start, a.allDay ? 1 : 0, id])
      await exec(db, 'UPDATE signature_appointments SET start_at = ?, all_day = ? WHERE signature_id = ? AND event_key = ?', [a.start, a.allDay ? 1 : 0, id, a.key])
      return true
    })
  }

  /** The hourly rate agreed with a customer: the newest agreement. */
  async agreedRate(customerId: number): Promise<string | null> {
    return (await one<{ price: string | null }>(this.pool, `SELECT price FROM signatures WHERE customer_id = ? AND kind = 'rate' AND signed_at IS NOT NULL ORDER BY id DESC LIMIT 1`, [customerId]))?.price ?? null
  }

  async find(id: number, master: MasterData, db: Sql = this.pool): Promise<SignatureDetail | null> {
    const row = await one<Row>(db, `SELECT ${COLUMNS} ${FROM} WHERE s.id = ?`, [id])
    if (row === null) return null
    const s = clean(row)
    const [settings, customer, document, conditions, agreed] = await Promise.all([
      master.settings(), master.customer(s.customerId), s.documentId === null ? null : new SalesRepository(this.pool).find(s.documentId, db), master.conditionsFor(s.customerId),
      s.termsDate === null
        ? null
        : one<{ at: string | null }>(db, 'SELECT MAX(signed_at) AS at FROM signatures WHERE customer_id = ? AND terms_date = ? AND terms_future = 1 AND signed_at IS NOT NULL AND id <> ?', [s.customerId, s.termsDate, id]),
    ])
    return {
      ...s, document, customerEmail: customer?.email ?? null, customerCity: customer?.city ?? '', paymentDays: conditions.paymentDays, termsAgreedAt: agreed?.at ?? null,
      facts: {
        kind: s.kind, company: settings?.name ?? '', termsDate: s.termsDate, withdrawal: s.withdrawal, consumer: row.consumer === 1,
        document: document === null ? null : { kind: document.kind, number: document.number ?? '', issueDate: document.issueDate },
      },
    }
  }

  /** Stores a signature to come, with the papers as they are now (or as sent with the quote or order). */
  async prepare(input: SignatureInput, services: SignatureServices, userId: number | null): Promise<number> {
    const { engine, master } = services
    const sales = new SalesRepository(this.pool)
    const document = input.documentId === null ? null : await sales.find(input.documentId)
    if (input.documentId !== null) {
      if (document === null || document.status === 'draft') throw new InvoiceError('Bitte stelle das Dokument zuerst aus.')
      if (document.status === 'rejected') throw new InvoiceError('Das Angebot wurde abgelehnt. Setze es zuerst wieder auf offen.')
    }
    const customer = await master.customer(document?.customerId ?? input.customerId)
    if (customer === null) throw new InvoiceError('Bitte einen Kunden wählen.')
    if (await master.settings() === null) throw new InvoiceError('Bitte trage zuerst deine Firmendaten unter ERP → Einstellungen ein.')
    // A document keeps the terms it was issued with (also none); everything else gets the current ones.
    const terms = document === null ? await currentTerms(engine, master) : await sales.storedTerms(document.id)
    if (ordersNothing(input.kind) && terms === null) throw new InvoiceError('Es sind keine AGB hinterlegt (ERP → Einstellungen → E-Mail).')
    const consumer = customer.kind === 'private'
    // Agreeing on terms or a rate alone is no order, so there is nothing to withdraw from.
    const withdrawal = !consumer || ordersNothing(input.kind) ? null : (document === null ? null : await sales.storedWithdrawal(document.id)) ?? await withdrawalNotice(engine, master)
    const now = services.now()
    const insert = async (db: Sql, number: string | null) => (await exec(db, `INSERT INTO signatures (number, customer_id, document_id, kind, subject, price, consumer, terms_date, terms, withdrawal, created_by, created_at, appointment_key, appointment_start, appointment_all_day)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [number, customer.id, document?.id ?? null, input.kind, input.subject, input.price, consumer ? 1 : 0, terms?.date ?? null, terms?.content ?? null, withdrawal, userId, now,
      input.appointment ? eventKey(input.appointment.eventId) : null, input.appointment?.start ?? null, input.appointment?.allDay ? 1 : 0])).insertId
    if (input.kind !== 'job') return insert(this.pool, null)
    // The year of the local day, like the other documents.
    const year = Number(today(services.timezone, new Date(`${now.replace(' ', 'T')}Z`)).slice(0, 4))
    await exec(this.pool, `INSERT IGNORE INTO number_sequences (kind, year, next_value) VALUES ('job', ?, 1)`, [year])
    return transaction(this.pool, async (db) => {
      const sequence = await one<{ next: number }>(db, `SELECT next_value AS next FROM number_sequences WHERE kind = 'job' AND year = ? FOR UPDATE`, [year])
      await exec(db, `UPDATE number_sequences SET next_value = next_value + 1 WHERE kind = 'job' AND year = ?`, [year])
      const id = await insert(db, documentNumber('job', year, sequence!.next))
      if (input.appointment) await linkAppointment(db, id, input.appointment, now)
      return id
    })
  }

  /** Only as long as nobody signed. */
  async remove(id: number): Promise<boolean> {
    return transaction(this.pool, async (db) => {
      const row = await one<{ signedAt: string | null }>(db, 'SELECT signed_at AS signedAt FROM signatures WHERE id = ? FOR UPDATE', [id])
      if (row === null || row.signedAt !== null) return false
      await exec(db, 'DELETE FROM signature_mails WHERE signature_id = ?', [id])
      await exec(db, 'DELETE FROM signatures WHERE id = ?', [id])
      return true
    })
  }

  private async stored(id: number, column: 'terms' | 'withdrawal', db: Sql = this.pool): Promise<Buffer | null> {
    return (await one<{ content: Buffer | null }>(db, `SELECT ${column} AS content FROM signatures WHERE id = ?`, [id]))?.content ?? null
  }

  /** The signed PDF; null while nobody signed. */
  async signedFile(id: number): Promise<{ name: string, content: Buffer } | null> {
    const row = await one<{ kind: SignatureKind, number: string | null, documentNumber: string | null, content: Buffer | null }>(this.pool,
      'SELECT s.kind, s.number, d.number AS documentNumber, s.content FROM signatures s LEFT JOIN sales_documents d ON d.id = s.document_id WHERE s.id = ?', [id])
    return row === null || row.content === null ? null : { name: signedFileName({ id, ...row }), content: row.content }
  }

  /** One of the papers as a file, or the signed PDF. */
  async file(id: number, part: SignaturePart, services: SignatureServices): Promise<{ name: string, content: Buffer } | null> {
    if (part === 'signed') return this.signedFile(id)
    const s = await this.find(id, services.master)
    if (s === null) return null
    if (part === 'document') {
      const file = s.documentId === null ? null : await new SalesRepository(this.pool).file(s.documentId)
      return file === null ? null : { name: `${file.number}.pdf`, content: file.content }
    }
    if (part === 'order') {
      if (s.kind !== 'job' && s.kind !== 'rate') return null
      return { name: s.kind === 'job' ? `${s.number ?? 'Auftrag'}.pdf` : 'Stundensatz-Vereinbarung.pdf', content: await services.engine.signature(await this.page(s, null, services)) }
    }
    const content = await this.stored(id, part)
    if (content === null) return null
    return { name: part === 'terms' ? termsFileName(s.termsDate!) : WITHDRAWAL_FILE_NAME, content }
  }

  /** The page with the declarations; without `signed` the order to read before signing. */
  private async page(s: SignatureDetail, signed: { input: SignInput, at: string } | null, { master, timezone }: SignatureServices, db: Sql = this.pool): Promise<SignatureDocument> {
    const [settings, logo, customer] = await Promise.all([master.settings(), master.logo(), master.customer(s.customerId)])
    if (settings === null) throw new InvoiceError('Bitte trage zuerst deine Firmendaten unter ERP → Einstellungen ein.')
    if (customer === null) throw new InvoiceError('Der Kunde existiert nicht mehr.')
    const main = s.kind === 'document' ? 'Unterschrift zum Dokument' : s.kind === 'job' ? contractName(s) : s.kind === 'rate' ? `Stundensatz-Vereinbarung Nr. ${s.id}` : 'Vereinbarung der AGB'
    const title = s.facts.document === null ? main : `Unterschrift zu ${s.facts.document.number}`
    const facts = [{ label: ordersNothing(s.kind) ? 'Kunde' : 'Auftraggeber', value: customerText(customer) }]
    if (s.kind === 'job' || s.kind === 'rate') {
      const rate = s.kind === 'rate'
      facts.push({ label: rate ? 'Gilt für' : 'Leistung', value: s.subject ?? '' }, ...(s.appointmentStart === null ? [] : [{ label: 'Termin', value: appointmentLabel(s.appointmentStart, s.appointmentAllDay, timezone) }]), { label: rate ? 'Stundensatz' : 'Preis', value: [s.price, settings.smallBusiness ? SMALL_BUSINESS_NOTE : null].filter(v => v).join('\n') },
        ...(rate ? [{ label: 'Abrechnung', value: RATE_BILLING }] : []), { label: 'Zahlung', value: `Auf Rechnung, zahlbar innerhalb von ${s.paymentDays} Tagen.` })
    }
    const heading = ordersNothing(s.kind) ? 'Vereinbarung' : 'Auftrag'
    const party = { title, seller: MasterData.seller(settings), logo: logo === null ? null : { data: logo.data.toString('base64'), type: logo.type }, facts }
    if (signed === null) {
      return { ...party, signatures: [{ heading, sentences: [orderSentence(s.facts), termsSentence(s.facts), ...(s.kind === 'rate' ? [futureSentence(s.facts), ...rateSentences(s.facts)] : [])].filter(t => t !== ''), strokes: [], caption: 'Ort, Datum, Unterschrift' }], before: [], after: [] }
    }
    const { input, at } = signed
    const byLink = input.channel === 'link'
    const caption = byLink
      ? `Elektronisch bestätigt von ${input.signerName} am ${localTime(at, timezone)} Uhr über den Link, der mit den Unterlagen am ${localTime(s.linkSentAt, timezone)} Uhr an ${s.linkSentTo} ging.\n${ordersNothing(s.kind) ? 'Diese Vereinbarung' : 'Dieser Vertrag'} wurde elektronisch geschlossen und ist ohne Unterschrift gültig.`
      : `${input.signerName} · ${input.place}, ${localTime(at, timezone)} Uhr · auf dem Bildschirm unterschrieben`
    const sentences = signatureSentences(s.facts, input)
    const files = await Promise.all([s.documentId === null ? null : new SalesRepository(this.pool).file(s.documentId).then(f => f?.content ?? null), this.stored(s.id, 'terms', db), this.stored(s.id, 'withdrawal', db)])
    const base64 = (content: Buffer | null) => (content === null ? [] : [content.toString('base64')])
    return {
      ...party,
      signatures: [{ heading, sentences: sentences.main, strokes: input.strokes, caption, confirmed: byLink },
        ...(input.receiptStrokes === null ? [] : [{ heading: 'Empfang der Widerrufsbelehrung', sentences: sentences.receipt, strokes: input.receiptStrokes, caption }])],
      before: base64(files[0]),
      after: [...base64(files[1]), ...base64(files[2])],
    }
  }

  /** Stores the signed PDF; a signed quote counts as accepted. */
  sign(id: number, body: Record<string, unknown>, services: SignatureServices): Promise<SignatureDetail> {
    return this.store(id, s => signFromBody(body, s.facts), services)
  }

  private async store(id: number, read: (s: SignatureDetail) => SignInput | string, services: SignatureServices): Promise<SignatureDetail> {
    await transaction(this.pool, async (db) => {
      const locked = await one<{ signedAt: string | null }>(db, 'SELECT signed_at AS signedAt FROM signatures WHERE id = ? FOR UPDATE', [id])
      const s = locked === null ? null : await this.find(id, services.master, db)
      if (locked === null || s === null) throw new InvoiceError('Diese Unterschrift gibt es nicht.')
      if (locked.signedAt !== null) throw new InvoiceError('Hier wurde schon unterschrieben.')
      if (s.document?.status === 'rejected') throw new InvoiceError('Das Angebot wurde inzwischen abgelehnt.')
      const input = read(s)
      if (typeof input === 'string') throw new InvoiceError(input)
      // The notice must reach the consumer before the order, so an e-mail has to be out by now.
      if (input.delivery === 'email' && s.papersSentAt === null) throw new InvoiceError('Bitte schick die Unterlagen zuerst per E-Mail. Der Kunde muss sie vor der Unterschrift haben.')
      const at = services.now()
      const content = await services.engine.signature(await this.page(s, { input, at }, services, db))
      await exec(db, `UPDATE signatures SET signed_at = ?, signer_name = ?, place = ?, delivery = ?, terms_future = ?, early_start = ?, channel = ?, content = ?, sha256 = ? WHERE id = ?`,
        [at, input.signerName, input.place, input.delivery, input.termsFuture ? 1 : 0, input.earlyStart ? 1 : 0, input.channel, content, createHash('sha256').update(content).digest('hex'), id])
      if (s.document?.kind === 'quote') {
        await exec(db, `UPDATE sales_documents SET status = 'accepted', updated_at = ? WHERE id = ? AND status = 'sent'`, [at, s.document.id])
      }
    })
    return (await this.find(id, services.master))!
  }

  /**
   * Mails the papers with a link to confirm them. A new link replaces the one before. Quotes and
   * orders are signed on site or answered by e-mail; they have no link.
   * @param origin address of the cockpit, e.g. https://intern.example.org
   */
  async sendLink(id: number, to: string, origin: string, mail: MailSender, services: SignatureServices): Promise<void> {
    const s = await this.find(id, services.master)
    if (s === null) throw new InvoiceError('Diese Unterschrift gibt es nicht.')
    if (s.signedAt !== null) throw new InvoiceError('Hier wurde schon zugestimmt.')
    if (s.kind === 'document') throw new InvoiceError('Angebote und Aufträge lassen sich nicht per Link bestätigen.')
    if (!isEmail(to)) throw new InvoiceError('Bitte gib eine gültige E-Mail-Adresse ein.')
    const token = randomBytes(32).toString('base64url')
    const now = services.now()
    const expiresAt = addDaysUtc(now, LINK_DAYS)
    // Contracts concluded on a web page need the online withdrawal function (§ 356a BGB), and the
    // notice has to name it; so the one stored when preparing is replaced.
    const notice = s.withdrawal ? await withdrawalNotice(services.engine, services.master, withdrawalUrl(origin)) : null
    // Before the mail goes out, so that the link works the moment it arrives.
    const changed = await exec(this.pool, `UPDATE signatures SET link_token_hash = ?, link_sent_to = ?, link_sent_at = ?, link_expires_at = ?, withdrawal = COALESCE(?, withdrawal) WHERE id = ? AND signed_at IS NULL`,
      [tokenHash(token), to, now, expiresAt, notice, id])
    if (changed.affectedRows === 0) throw new InvoiceError('Hier wurde inzwischen schon zugestimmt.')
    const link = { url: confirmationUrl(origin, token), until: localTime(expiresAt, services.timezone) }
    try {
      await this.sendMail(id, to, mail, services, link)
    }
    catch (e) {
      // Nothing arrived: the list must not claim that a link is on its way.
      await exec(this.pool, 'UPDATE signatures SET link_token_hash = NULL, link_sent_to = NULL, link_sent_at = NULL, link_expires_at = NULL WHERE id = ? AND link_token_hash = ? AND signed_at IS NULL', [id, tokenHash(token)])
      throw e
    }
  }

  /** The signature behind a link; null if the link is unknown or too old. */
  async byToken(token: string, services: SignatureServices): Promise<SignatureDetail | null> {
    if (!/^[\w-]{43}$/.test(token)) return null
    const row = await one<{ id: number }>(this.pool, 'SELECT id FROM signatures WHERE link_token_hash = ?', [tokenHash(token)])
    const s = row === null ? null : await this.find(row.id, services.master)
    if (s === null) return null
    const until = s.signedAt === null ? s.linkExpiresAt! : addDaysUtc(s.signedAt, SHOWN_DAYS)
    return until > services.now() ? s : null
  }

  /** What the customer sees behind the link. */
  async view(s: SignatureDetail, services: SignatureServices, appointmentState: ConfirmationView['appointmentState'] = 'ok'): Promise<ConfirmationView> {
    const settings = await services.master.settings()
    return {
      kind: s.kind, name: contractName(s), customerName: s.customerName, subject: s.subject, price: s.price, smallBusiness: settings?.smallBusiness ?? false,
      paymentDays: s.paymentDays, facts: s.facts, termsAgreed: s.termsAgreedAt !== null, expiresAt: s.linkExpiresAt!, signedAt: s.signedAt, signerName: s.signerName,
      earlyStart: s.earlyStart, sentTo: s.linkSentTo!, withdrawnAt: s.withdrawnAt, appointmentState,
      ...appointmentFacts(s, s.signedAt ?? services.now(), services.timezone),
    }
  }

  /** The customer confirmed on the page behind the link. */
  async confirm(token: string, body: Record<string, unknown>, services: SignatureServices): Promise<SignatureDetail> {
    const s = await this.byToken(token, services)
    if (s === null) throw new InvoiceError(INVALID_LINK)
    if (s.signedAt !== null) throw new InvoiceError('Sie haben schon bestätigt. Bitte laden Sie die Seite neu.')
    // Checked again inside the lock: a newer link or a signature on site may have come in between.
    return this.store(s.id, locked => (locked.linkSentAt !== s.linkSentAt ? INVALID_LINK : confirmFromBody(body, locked.facts)), services)
  }

  /** The papers before signing (with a link: to confirm them), or the signed copy afterwards. Returns what was sent. */
  async sendMail(id: number, to: string, mail: MailSender, services: SignatureServices, link: MailLink | null = null): Promise<'papers' | 'copy'> {
    const s = await this.find(id, services.master)
    if (s === null) throw new InvoiceError('Diese Unterschrift gibt es nicht.')
    if (!isEmail(to)) throw new InvoiceError('Die E-Mail-Adresse ist ungültig.')
    const [settings, customer] = await Promise.all([services.master.settings(), services.master.customer(s.customerId)])
    const purpose = s.signedAt === null ? 'papers' : 'copy'
    const parts: SignaturePart[] = purpose === 'copy' ? ['signed'] : ['document', 'order', 'terms', 'withdrawal']
    // The token of the customer's own link is not stored, so a copy sent again only names the open
    // withdrawal page. A contract signed on site has no online withdrawal.
    if (link?.until === null && (purpose === 'papers' || s.channel !== 'link' || !s.withdrawal || s.withdrawnAt !== null)) link = null
    const files = (await Promise.all(parts.map(part => this.file(id, part, services)))).filter(f => f !== null)
    const { subject, ...body } = signatureMail(s, purpose, customer, settings, link, appointmentFacts(s, services.now(), services.timezone))
    await sendDocument(mail, settings, s.facts.document?.kind ?? 'order', to, subject, body, files.map(f => pdfFile(f.name, f.content)))
    await exec(this.pool, 'INSERT INTO signature_mails (signature_id, purpose, recipient, sent_at) VALUES (?, ?, ?, ?)', [id, purpose, to, services.now()])
    return purpose
  }
}

function customerText(c: Customer): string {
  return [c.name, c.kind === 'private' ? null : c.contactName, c.street, `${c.postcode} ${c.city}`].filter(v => v).join('\n')
}

export function signedFileName(s: Pick<SignatureSummary, 'id' | 'kind' | 'number' | 'documentNumber'>): string {
  const number = s.documentNumber ?? s.number
  return number !== null ? `${number}_unterschrieben.pdf` : s.kind === 'terms' ? `AGB_unterschrieben_${s.id}.pdf` : s.kind === 'rate' ? `Stundensatz-Vereinbarung_${s.id}.pdf` : `Auftrag_unterschrieben_${s.id}.pdf`
}

/** until: when the link ends; null for the withdrawal page, which needs no token and stays open. */
export interface MailLink { url: string, until: string | null }

const confirmationUrl = (origin: string, token: string): string => `${origin}/bestaetigen?token=${token}`

/** The link in the copy right after confirming: the page the customer knows, also to withdraw. */
export const confirmedLink = (origin: string, token: string, signedAt: string, timezone: string): MailLink =>
  ({ url: confirmationUrl(origin, token), until: localTime(addDaysUtc(signedAt, SHOWN_DAYS), timezone) })

/** What follows in the copy of a contract confirmed by link. */
function copyLinkText(s: SignatureDetail, link: MailLink): string {
  if (link.until === null) return `Hier können Sie den Vertrag widerrufen:\n\n${link.url}`
  return `Hier können Sie ${s.kind === 'job' ? 'Ihren Auftrag' : 'Ihre Bestätigung'} jederzeit ansehen${s.withdrawal ? ' und auch widerrufen' : ''}:\n\n${link.url}\n\nDer Link gilt bis ${link.until} Uhr.`
}

function linkLabel(s: SignatureDetail, purpose: 'papers' | 'copy', link: MailLink): string {
  if (purpose === 'papers') return s.kind === 'job' ? 'Auftrag ansehen und bestätigen' : 'Ansehen und bestätigen'
  return link.until === null ? 'Vertrag widerrufen' : s.kind === 'job' ? 'Auftrag ansehen' : 'Ansehen'
}

/** The page of the online withdrawal function; also named in the withdrawal notice. */
export const withdrawalUrl = (origin: string): string => `${origin}/widerruf`

/** " AU-2027-0001" to follow the word "Auftrag"; empty without a number. */
const jobNumber = (s: Pick<SignatureSummary, 'number'>): string => (s.number === null ? '' : ` ${s.number}`)

/** German like the papers themselves: terms, notice and declarations exist only in German. */
export function signatureMail(s: SignatureDetail, purpose: 'papers' | 'copy', customer: Customer | null, settings: CompanySettings | null, link: MailLink | null = null, appointment: AppointmentFacts = NO_APPOINTMENT): { subject: string, text: string, html: HtmlBody | null } {
  const what = s.facts.document !== null
    ? `${s.facts.document.kind === 'quote' ? 'Angebot' : 'Auftrag'} ${s.facts.document.number} vom ${day(s.facts.document.issueDate)}`
    : s.kind === 'job' ? `Ihr Auftrag${jobNumber(s)}` : s.kind === 'rate' ? 'Stundensatz-Vereinbarung' : 'Unsere AGB'
  const body = purpose === 'copy' && s.channel === 'link'
    ? `vielen Dank für Ihre Bestätigung. Anbei erhalten Sie ${contractName(s)} mit allen Anlagen für Ihre Unterlagen.${link === null ? '' : `\n\n${copyLinkText(s, link)}`}`
    : link !== null && purpose === 'papers'
    ? linkText(s, link, appointment)
    : purpose === 'copy'
    ? 'vielen Dank. Anbei erhalten Sie eine Kopie des Dokuments, das Sie gerade unterschrieben haben, mit allen Anlagen.'
    : s.withdrawal
      ? 'anbei erhalten Sie die Unterlagen zu Ihrem Auftrag und die Belehrung über Ihr Widerrufsrecht mit dem Muster-Widerrufsformular. Bitte lesen Sie sie, bevor Sie unterschreiben.'
      : 'anbei erhalten Sie die Unterlagen. Bitte lesen Sie sie, bevor Sie unterschreiben.'
  return {
    subject: purpose === 'copy' ? `${s.channel === 'link' ? 'Bestätigt' : 'Unterschrieben'}: ${what}` : link !== null ? `Bitte bestätigen: ${what}${appointment.appointment === null ? '' : ` zum Termin am ${appointment.appointment}`}` : `Unterlagen zur Unterschrift: ${what}`,
    ...letterMail([greeting('de', customer === null ? null : addressee(customer)), ...body.split('\n\n')], settings,
      link === null ? null : { url: link.url, label: linkLabel(s, purpose, link) }),
  }
}

type AppointmentFacts = Pick<ConfirmationView, 'appointment' | 'appointmentEarly'>
const NO_APPOINTMENT: AppointmentFacts = { appointment: null, appointmentEarly: false }

/** The appointment as the customer reads it, for a contract concluded at `from` (UTC). */
export function appointmentFacts(s: Pick<SignatureSummary, 'appointmentStart' | 'appointmentAllDay' | 'withdrawal'>, from: string, timezone: string): AppointmentFacts {
  if (s.appointmentStart === null) return NO_APPOINTMENT
  return { appointment: appointmentLabel(s.appointmentStart, s.appointmentAllDay, timezone), appointmentEarly: s.withdrawal && maybeBeforePeriodEnds(s.appointmentStart, from) }
}

function linkText(s: SignatureDetail, link: MailLink, { appointment, appointmentEarly }: AppointmentFacts): string {
  // The appointment is only reserved: the contract must come about with the confirmation, after
  // the customer got the papers, not with this mail.
  const reserved = appointment === null ? '' : `der Termin am ${appointment} ist für Sie reserviert. Bitte bestätigen Sie vorher noch den Auftrag.\n\n`
  const papers = s.kind === 'rate'
    ? 'anbei erhalten Sie die Vereinbarung über unseren Stundensatz und unsere AGB. Der Stundensatz gilt für künftige Aufträge; die Vereinbarung verpflichtet Sie nicht, uns Aufträge zu erteilen.'
    : s.kind === 'terms'
      ? 'anbei erhalten Sie unsere AGB. Wir möchten mit Ihnen vereinbaren, dass sie für künftige Aufträge gelten.'
      : `anbei erhalten Sie die Unterlagen zu Ihrem Auftrag${jobNumber(s)}${s.withdrawal ? ' und die Belehrung über Ihr Widerrufsrecht mit dem Muster-Widerrufsformular' : ''}.`
  const early = appointmentEarly ? ' Zum Termin kann die Widerrufsfrist noch laufen. Damit wir dann schon arbeiten, kreuzen Sie dort bitte auch an, dass wir vor ihrem Ablauf beginnen sollen.' : s.withdrawal ? ' Dort können Sie auch wählen, ob wir sofort beginnen sollen.' : ''
  return `${reserved}${reserved === '' ? papers : papers.replace(/^a/, 'A')} Bitte lesen Sie die Unterlagen und bestätigen Sie sie dann hier:\n\n${link.url}\n\nDer Link gilt bis ${link.until} Uhr.${early} Haben Sie Fragen? Dann antworten Sie einfach auf diese E-Mail.`
}
