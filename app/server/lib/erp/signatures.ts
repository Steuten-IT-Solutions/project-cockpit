import { createHash } from 'node:crypto'
import type { Pool } from 'mysql2/promise'
import { cleanText, day, isEmail, SMALL_BUSINESS_NOTE } from '#shared/lib/erp'
import { localTime } from '#shared/lib/format'
import { addressee, greeting } from '#shared/lib/personName'
import { type Delivery, orderSentence, type SignatureChoices, type SignatureFacts, type SignatureKind, signatureSentences, type Stroke, strokesFrom, termsSentence } from '#shared/lib/signatures'
import type { CompanySettings, Customer, SignatureDetail, SignatureSummary } from '#shared/types/erp'
import type { InvoiceEngine, SignatureDocument } from './engine'
import { InvoiceError } from './invoices'
import type { Attachment, MailSender } from './mail'
import { MasterData } from './masterData'
import { currentTerms, SalesRepository, termsFileName, WITHDRAWAL_FILE_NAME, withdrawalNotice } from './sales'
import { sendDocument } from './sending'
import { exec, one, rows, type Sql, transaction } from './sql'

// Signing on site: the customer signs on the phone or tablet (migration 0075). Three steps:
//   prepare()  stores the terms and the withdrawal notice exactly as the customer will read them
//   sendMail() sends these papers before signing (a consumer needs them before, on paper or, if
//              they agree, by e-mail: Art. 246a § 4 EGBGB) and the signed copy afterwards
//   sign()     checks the declarations, draws the signature into the PDF and stores it for good
// The sentences are in shared/lib/signatures.ts.

export interface SignatureInput { customerId: number, kind: SignatureKind, documentId: number | null, subject: string | null, price: string | null }

export interface SignInput extends SignatureChoices { signerName: string, place: string, strokes: Stroke[], receiptStrokes: Stroke[] | null }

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
  if (body.kind !== 'job') return 'Unbekannte Art der Unterschrift.'
  const subject = cleanText(body.subject, 2000, true)
  const price = cleanText(body.price, 500, true)
  if (subject === null) return 'Bitte beschreibe, was gemacht werden soll.'
  if (price === null) return 'Bitte gib den Preis an oder wie er berechnet wird.'
  return { customerId, kind: 'job', documentId: null, subject, price }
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
    signerName, place, strokes, receiptStrokes,
    delivery: facts.withdrawal ? delivery : null,
    termsFuture: facts.termsDate !== null && (facts.kind === 'terms' || body.termsFuture === true),
    earlyStart: facts.withdrawal && body.earlyStart === true,
  }
}

const COLUMNS = `s.id, s.customer_id AS customerId, c.name AS customerName, s.document_id AS documentId, d.number AS documentNumber, d.kind AS documentKind,
  s.kind, s.subject, s.price, s.withdrawal IS NOT NULL AS withdrawal, s.terms_date AS termsDate, s.created_at AS createdAt, s.signed_at AS signedAt,
  s.signer_name AS signerName, s.place, s.delivery, s.terms_future AS termsFuture, s.early_start AS earlyStart,
  (SELECT MAX(m.sent_at) FROM signature_mails m WHERE m.signature_id = s.id AND m.purpose = 'papers') AS papersSentAt,
  (SELECT m.recipient FROM signature_mails m WHERE m.signature_id = s.id AND m.purpose = 'papers' ORDER BY m.id DESC LIMIT 1) AS papersSentTo,
  (SELECT MAX(m.sent_at) FROM signature_mails m WHERE m.signature_id = s.id AND m.purpose = 'copy') AS copySentAt`
const FROM = 'FROM signatures s JOIN customers c ON c.id = s.customer_id LEFT JOIN sales_documents d ON d.id = s.document_id'

const clean = (r: SignatureSummary): SignatureSummary => ({ ...r, withdrawal: Number(r.withdrawal) === 1, termsFuture: Number(r.termsFuture) === 1, earlyStart: Number(r.earlyStart) === 1 })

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
    return (await rows<SignatureSummary>(this.pool, `SELECT ${COLUMNS} ${FROM} ${where.length === 0 ? '' : `WHERE ${where.join(' AND ')}`} ORDER BY s.signed_at IS NULL DESC, s.id DESC`, params)).map(clean)
  }

  async find(id: number, master: MasterData, db: Sql = this.pool): Promise<SignatureDetail | null> {
    const row = await one<SignatureSummary>(db, `SELECT ${COLUMNS} ${FROM} WHERE s.id = ?`, [id])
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
        kind: s.kind, company: settings?.name ?? '', termsDate: s.termsDate, withdrawal: s.withdrawal,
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
    if (input.kind === 'terms' && terms === null) throw new InvoiceError('Es sind keine AGB hinterlegt (ERP → Einstellungen → E-Mail).')
    const consumer = customer.kind === 'private'
    // Agreeing on terms alone is no order, so there is nothing to withdraw from.
    const withdrawal = !consumer || input.kind === 'terms' ? null : (document === null ? null : await sales.storedWithdrawal(document.id)) ?? await withdrawalNotice(engine, master)
    return (await exec(this.pool, `INSERT INTO signatures (customer_id, document_id, kind, subject, price, consumer, terms_date, terms, withdrawal, created_by, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [customer.id, document?.id ?? null, input.kind, input.subject, input.price, consumer ? 1 : 0, terms?.date ?? null, terms?.content ?? null, withdrawal, userId, services.now()])).insertId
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
    const row = await one<{ kind: SignatureKind, documentNumber: string | null, content: Buffer | null }>(this.pool,
      'SELECT s.kind, d.number AS documentNumber, s.content FROM signatures s LEFT JOIN sales_documents d ON d.id = s.document_id WHERE s.id = ?', [id])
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
    if (part === 'order') return s.kind === 'job' ? { name: 'Auftrag.pdf', content: await services.engine.signature(await this.page(s, null, services)) } : null
    const content = await this.stored(id, part)
    if (content === null) return null
    return { name: part === 'terms' ? termsFileName(s.termsDate!) : WITHDRAWAL_FILE_NAME, content }
  }

  /** The page with the declarations; without `signed` the order to read before signing. */
  private async page(s: SignatureDetail, signed: { input: SignInput, at: string } | null, { master, timezone }: SignatureServices, db: Sql = this.pool): Promise<SignatureDocument> {
    const [settings, logo, customer] = await Promise.all([master.settings(), master.logo(), master.customer(s.customerId)])
    if (settings === null) throw new InvoiceError('Bitte trage zuerst deine Firmendaten unter ERP → Einstellungen ein.')
    if (customer === null) throw new InvoiceError('Der Kunde existiert nicht mehr.')
    const main = s.kind === 'document' ? 'Unterschrift zum Dokument' : s.kind === 'job' ? 'Auftrag' : 'Vereinbarung der AGB'
    const title = s.facts.document === null ? main : `Unterschrift zu ${s.facts.document.number}`
    const facts = [{ label: s.kind === 'terms' ? 'Kunde' : 'Auftraggeber', value: customerText(customer) }]
    if (s.kind === 'job') {
      facts.push({ label: 'Leistung', value: s.subject ?? '' }, { label: 'Preis', value: [s.price, settings.smallBusiness ? SMALL_BUSINESS_NOTE : null].filter(v => v).join('\n') },
        { label: 'Zahlung', value: `Auf Rechnung, zahlbar innerhalb von ${s.paymentDays} Tagen.` })
    }
    const heading = s.kind === 'terms' ? 'Vereinbarung' : 'Auftrag'
    const party = { title, seller: MasterData.seller(settings), logo: logo === null ? null : { data: logo.data.toString('base64'), type: logo.type }, facts }
    if (signed === null) {
      return { ...party, signatures: [{ heading, sentences: [orderSentence(s.facts), termsSentence(s.facts)].filter(t => t !== ''), strokes: [], caption: 'Ort, Datum, Unterschrift' }], before: [], after: [] }
    }
    const { input, at } = signed
    const caption = `${input.signerName} · ${input.place}, ${localTime(at, timezone)} Uhr · auf dem Bildschirm unterschrieben`
    const sentences = signatureSentences(s.facts, input)
    const files = await Promise.all([s.documentId === null ? null : new SalesRepository(this.pool).file(s.documentId).then(f => f?.content ?? null), this.stored(s.id, 'terms', db), this.stored(s.id, 'withdrawal', db)])
    const base64 = (content: Buffer | null) => (content === null ? [] : [content.toString('base64')])
    return {
      ...party,
      signatures: [{ heading, sentences: sentences.main, strokes: input.strokes, caption },
        ...(input.receiptStrokes === null ? [] : [{ heading: 'Empfang der Widerrufsbelehrung', sentences: sentences.receipt, strokes: input.receiptStrokes, caption }])],
      before: base64(files[0]),
      after: [...base64(files[1]), ...base64(files[2])],
    }
  }

  /** Stores the signed PDF; a signed quote counts as accepted. */
  async sign(id: number, body: Record<string, unknown>, services: SignatureServices): Promise<SignatureDetail> {
    await transaction(this.pool, async (db) => {
      const locked = await one<{ signedAt: string | null }>(db, 'SELECT signed_at AS signedAt FROM signatures WHERE id = ? FOR UPDATE', [id])
      const s = locked === null ? null : await this.find(id, services.master, db)
      if (locked === null || s === null) throw new InvoiceError('Diese Unterschrift gibt es nicht.')
      if (locked.signedAt !== null) throw new InvoiceError('Hier wurde schon unterschrieben.')
      if (s.document?.status === 'rejected') throw new InvoiceError('Das Angebot wurde inzwischen abgelehnt.')
      const input = signFromBody(body, s.facts)
      if (typeof input === 'string') throw new InvoiceError(input)
      // The notice must reach the consumer before the order, so an e-mail has to be out by now.
      if (input.delivery === 'email' && s.papersSentAt === null) throw new InvoiceError('Bitte schick die Unterlagen zuerst per E-Mail. Der Kunde muss sie vor der Unterschrift haben.')
      const at = services.now()
      const content = await services.engine.signature(await this.page(s, { input, at }, services, db))
      await exec(db, `UPDATE signatures SET signed_at = ?, signer_name = ?, place = ?, delivery = ?, terms_future = ?, early_start = ?, content = ?, sha256 = ? WHERE id = ?`,
        [at, input.signerName, input.place, input.delivery, input.termsFuture ? 1 : 0, input.earlyStart ? 1 : 0, content, createHash('sha256').update(content).digest('hex'), id])
      if (s.document?.kind === 'quote') {
        await exec(db, `UPDATE sales_documents SET status = 'accepted', updated_at = ? WHERE id = ? AND status = 'sent'`, [at, s.document.id])
      }
    })
    return (await this.find(id, services.master))!
  }

  /** The papers before signing, or the signed copy afterwards. Returns what was sent. */
  async sendMail(id: number, to: string, mail: MailSender, services: SignatureServices): Promise<'papers' | 'copy'> {
    const s = await this.find(id, services.master)
    if (s === null) throw new InvoiceError('Diese Unterschrift gibt es nicht.')
    if (!isEmail(to)) throw new InvoiceError('Die E-Mail-Adresse ist ungültig.')
    const [settings, customer] = await Promise.all([services.master.settings(), services.master.customer(s.customerId)])
    const purpose = s.signedAt === null ? 'papers' : 'copy'
    const parts: SignaturePart[] = purpose === 'copy' ? ['signed'] : ['document', 'order', 'terms', 'withdrawal']
    const files = (await Promise.all(parts.map(part => this.file(id, part, services)))).filter(f => f !== null)
    const { subject, text } = signatureMail(s, purpose, customer, settings)
    await sendDocument(mail, settings, s.facts.document?.kind ?? 'order', to, subject, { text, html: null }, files.map(f => pdfFile(f.name, f.content)))
    await exec(this.pool, 'INSERT INTO signature_mails (signature_id, purpose, recipient, sent_at) VALUES (?, ?, ?, ?)', [id, purpose, to, services.now()])
    return purpose
  }
}

function customerText(c: Customer): string {
  return [c.name, c.kind === 'private' ? null : c.contactName, c.street, `${c.postcode} ${c.city}`].filter(v => v).join('\n')
}

export function signedFileName(s: Pick<SignatureSummary, 'id' | 'kind' | 'documentNumber'>): string {
  return s.documentNumber !== null ? `${s.documentNumber}_unterschrieben.pdf` : s.kind === 'terms' ? `AGB_unterschrieben_${s.id}.pdf` : `Auftrag_unterschrieben_${s.id}.pdf`
}

/** German like the papers themselves: terms, notice and declarations exist only in German. */
export function signatureMail(s: SignatureDetail, purpose: 'papers' | 'copy', customer: Customer | null, settings: CompanySettings | null): { subject: string, text: string } {
  const what = s.facts.document !== null
    ? `${s.facts.document.kind === 'quote' ? 'Angebot' : 'Auftrag'} ${s.facts.document.number} vom ${day(s.facts.document.issueDate)}`
    : s.kind === 'job' ? 'Ihr Auftrag' : 'Unsere AGB'
  const body = purpose === 'copy'
    ? 'vielen Dank. Anbei erhalten Sie eine Kopie des Dokuments, das Sie gerade unterschrieben haben, mit allen Anlagen.'
    : s.withdrawal
      ? 'anbei erhalten Sie die Unterlagen zu Ihrem Auftrag und die Belehrung über Ihr Widerrufsrecht mit dem Muster-Widerrufsformular. Bitte lesen Sie sie, bevor Sie unterschreiben.'
      : 'anbei erhalten Sie die Unterlagen. Bitte lesen Sie sie, bevor Sie unterschreiben.'
  return {
    subject: purpose === 'copy' ? `Unterschrieben: ${what}` : `Unterlagen zur Unterschrift: ${what}`,
    text: [greeting('de', customer === null ? null : addressee(customer)), '', body, '', 'Mit freundlichen Grüßen', settings?.contactName ?? settings?.ownerName ?? '', settings?.name ?? ''].filter((l, i, all) => l !== '' || all[i - 1] !== '').join('\n').trim(),
  }
}
