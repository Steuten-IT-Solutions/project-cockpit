import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { addressCountryLine } from '#shared/lib/countries'
import type { Language } from '#shared/lib/language'
import type { Stroke } from '#shared/lib/signatures'

// The bridge to the PHP e-invoice code (bin/invoice.php). PHP keeps this job because
// horstoeko/zugferd is the mature library for ZUGFeRD/XRechnung and CI checks its
// output with the Mustang validator. Node starts `php bin/invoice.php render|read`,
// writes JSON (or the file) to its input and reads JSON from its output.

/** A party as printed on a document (seller or buyer), see src/Invoicing/JsonDocument.php. */
export interface PartyDocument {
  name: string
  street: string
  postcode: string
  city: string
  country: string
  taxNumber?: string | null
  vatId?: string | null
  email?: string | null
  phone?: string | null
  contactName?: string | null
  /** Seller only: the owner's first and last name, printed beside the trading name (sole proprietorship). */
  ownerName?: string | null
  /** Printed as the last address line (foreign buyers only); added by render(), never stored. */
  countryLine?: string | null
}

export interface RenderDocument {
  mode: 'invoice' | 'draft' | 'quote' | 'order'
  /** A quote or order confirmation not issued yet: printed with the ENTWURF watermark. */
  draft?: boolean
  number: string
  type?: '380' | '381'
  issueDate: string
  deliveryDate: string
  dueDate: string
  seller: PartyDocument
  buyer: PartyDocument
  lines: { name: string, description: string | null, quantityMilli: number, unit: string, unitPriceCents: number, vatRate: number, discountBp: number, periodFrom?: string | null, periodTo?: string | null }[]
  smallBusiness: boolean
  iban: string
  bic?: string | null
  exemptionReason?: string | null
  note?: string | null
  precedingNumber?: string | null
  /** A 381 that corrects only part of the invoice (Rechnungskorrektur), not a cancellation. */
  correction?: boolean
  /** Corrections: the invoice's gross amount before this one; prints the new invoice amount. */
  previousGrossCents?: number | null
  logo?: { data: string, type: string } | null
  /** Language of every printed text, numbers and dates (src/Invoicing/Texts.php). */
  language: Language
  /** Skonto in basis points for payment within skontoDays of the issue date (invoices only). */
  skontoBp?: number
  skontoDays?: number
  /** Quotes and orders: date of the terms (AGB) attached; prints the notice that they apply. */
  termsDate?: string | null
  /** Quotes and orders for private customers: prints that the withdrawal notice is attached. */
  withdrawal?: boolean
}

/** The terms (AGB) as a PDF of their own, see src/Invoicing/TermsPdf.php. */
export interface TermsDocument {
  text: string
  date: string
  seller: PartyDocument
  logo?: { data: string, type: string } | null
}

/** What a customer signed on site or confirmed by link, see src/Invoicing/SignaturePdf.php. */
export interface SignatureDocument {
  title: string
  seller: PartyDocument
  logo?: { data: string, type: string } | null
  facts: { label: string, value: string }[]
  /** Without strokes: the page to read before signing; confirmed: agreed by link, nothing drawn. */
  signatures: { heading: string, sentences: string[], strokes: Stroke[], caption: string, confirmed?: boolean }[]
  /** PDFs (base64) placed before and after the page with the signatures. */
  before: string[]
  after: string[]
}

/** The fields of an incoming e-invoice, see src/Invoicing/IncomingReader.php. */
export interface IncomingFields {
  format: 'zugferd-pdf' | 'cii-xml' | 'ubl-xml'
  number: string
  typeCode: string
  issueDate: string | null
  dueDate: string | null
  deliveryDate: string | null
  currency: string
  supplier: { name: string, vatId: string | null, taxNumber: string | null, street: string | null, postcode: string | null, city: string | null, country: string | null, email: string | null }
  iban: string | null
  netCents: number
  taxCents: number
  grossCents: number
  dueCents: number
  lines: { name: string, quantity: number, unit: string, netCents: number, vatRate: number }[]
  taxes: { category: string, rate: number, basisCents: number, taxCents: number }[]
}

/** The input was refused by the PHP side (exit code 2): a message for the user, not a crash. */
export class EngineInputError extends Error {}

export class InvoiceEngine {
  /**
   * @param phpDir folder with bin/invoice.php and vendor/ (the repository root, on the server the app folder)
   * @param timeoutMs a render takes well under a second; a hanging process is killed
   */
  constructor(private readonly phpBinary: string, private readonly phpDir: string, private readonly timeoutMs = 30_000) {}

  /** PDF (and for mode invoice the XML embedded in it) of a document. */
  async render(document: RenderDocument): Promise<{ pdf: Buffer, xml: string | null }> {
    const buyer = { ...document.buyer, countryLine: addressCountryLine(document.buyer.country, document.seller.country, document.language) }
    const out = await this.run('render', Buffer.from(JSON.stringify({ ...document, buyer }), 'utf8')) as { pdf: string, xml: string | null }
    return { pdf: Buffer.from(out.pdf, 'base64'), xml: out.xml }
  }

  async terms(terms: TermsDocument): Promise<Buffer> {
    const out = await this.run('terms', Buffer.from(JSON.stringify(terms), 'utf8')) as { pdf: string }
    return Buffer.from(out.pdf, 'base64')
  }

  /** The withdrawal notice (Widerrufsbelehrung) for consumers, see src/Invoicing/WithdrawalPdf.php; onlineUrl: where to withdraw online. */
  async withdrawal(document: Pick<TermsDocument, 'seller' | 'logo'> & { onlineUrl?: string | null }): Promise<Buffer> {
    const out = await this.run('withdrawal', Buffer.from(JSON.stringify(document), 'utf8')) as { pdf: string }
    return Buffer.from(out.pdf, 'base64')
  }

  async signature(document: SignatureDocument): Promise<Buffer> {
    const out = await this.run('signature', Buffer.from(JSON.stringify(document), 'utf8')) as { pdf: string }
    return Buffer.from(out.pdf, 'base64')
  }

  /** The structured data of an incoming ZUGFeRD PDF, CII or UBL XML; EngineInputError if there is none. */
  async read(bytes: Buffer): Promise<IncomingFields> {
    return await this.run('read', bytes) as IncomingFields
  }

  private run(command: 'render' | 'terms' | 'withdrawal' | 'signature' | 'read', input: Buffer): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const child = spawn(this.phpBinary, [join(this.phpDir, 'bin/invoice.php'), command], { stdio: ['pipe', 'pipe', 'pipe'] })
      const out: Buffer[] = []
      const err: Buffer[] = []
      const timer = setTimeout(() => child.kill('SIGKILL'), this.timeoutMs)
      child.stdout.on('data', (chunk: Buffer) => out.push(chunk))
      child.stderr.on('data', (chunk: Buffer) => err.push(chunk))
      child.on('error', (e) => {
        clearTimeout(timer)
        reject(new Error(`PHP could not be started (${this.phpBinary}): ${e.message}`))
      })
      child.on('close', (code) => {
        clearTimeout(timer)
        const text = Buffer.concat(out).toString('utf8')
        let parsed: unknown
        try {
          parsed = JSON.parse(text)
        }
        catch {
          parsed = null
        }
        if (code === 0 && parsed !== null) {
          resolve(parsed)
          return
        }
        const message = (parsed as { error?: unknown } | null)?.error
        if (code === 2 && typeof message === 'string') {
          reject(new EngineInputError(message))
          return
        }
        const detail = Buffer.concat(err).toString('utf8').trim().slice(0, 2000) || text.slice(0, 2000)
        reject(new Error(`bin/invoice.php ${command} failed (exit ${code ?? 'killed'}): ${detail}`))
      })
      // A process that dies early closes its input; that error is reported by 'close'.
      child.stdin.on('error', () => {})
      child.stdin.end(input)
    })
  }
}
