import { day } from './erp'

// Signing on site (ERP → Unterschriften): the customer draws the signature on the phone or tablet.
// The sentences the customer agrees to are written here once: the page shows them
// (app/pages/erp/sign.vue) and the server prints the same ones above the signature
// (server/lib/erp/signatures.ts). A drawn signature is enough because these contracts need no
// written form; it would not be where the law demands one (§ 126 BGB, e.g. consumer loans).

/** document: an issued quote or order. job: an order without one. terms: only the terms, for future orders. */
export const SIGNATURE_KINDS = { document: 'Beleg', job: 'Auftrag vor Ort', terms: 'AGB für künftige Aufträge' } as const
export type SignatureKind = keyof typeof SIGNATURE_KINDS

/** How a consumer got the papers before signing: on paper, or by e-mail if they agree to it. */
export type Delivery = 'paper' | 'email'

/** One stroke of the pen: points in the units of the pad below. */
export type Stroke = [x: number, y: number][]
/** The pad is three times as wide as high, on every screen and in the PDF. */
export const PAD = { width: 3000, height: 1000 }
const MAX_STROKES = 200
const MAX_POINTS = 8000
/** A dot or a short slip of the finger is no signature. */
const MIN_LENGTH = 600

/** The strokes of a request, checked; null if they are not a drawn signature. */
export function strokesFrom(value: unknown): Stroke[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_STROKES) return null
  let points = 0
  let length = 0
  const strokes: Stroke[] = []
  for (const raw of value as unknown[]) {
    if (!Array.isArray(raw) || raw.length === 0) return null
    points += raw.length
    if (points > MAX_POINTS) return null
    const stroke: Stroke = []
    for (const p of raw as unknown[]) {
      if (!Array.isArray(p) || p.length !== 2) return null
      const [x, y] = p as unknown[]
      if (typeof x !== 'number' || typeof y !== 'number' || !Number.isInteger(x) || !Number.isInteger(y)) return null
      if (x < 0 || x > PAD.width || y < 0 || y > PAD.height) return null
      const last = stroke.at(-1)
      if (last !== undefined) length += Math.hypot(x - last[0], y - last[1])
      stroke.push([x, y])
    }
    strokes.push(stroke)
  }
  return length >= MIN_LENGTH ? strokes : null
}

/** What the sentences depend on. */
export interface SignatureFacts {
  kind: SignatureKind
  company: string
  /** Quote or order: what it is and its number. */
  document: { kind: 'quote' | 'order', number: string, issueDate: string | null } | null
  termsDate: string | null
  /** A private customer who orders something: has the right of withdrawal. */
  withdrawal: boolean
}

export interface SignatureChoices { termsFuture: boolean, earlyStart: boolean, delivery: Delivery | null }

/** Which kind of work the terms are agreed for in advance (§ 305 Abs. 3 BGB asks for a certain kind). */
const FUTURE_WORK = 'künftige Aufträge über Beratung, IT-Support und Webseiten'

export function orderSentence(f: SignatureFacts): string {
  if (f.document !== null) {
    const name = `${f.document.number} vom ${day(f.document.issueDate)}`
    return f.document.kind === 'quote' ? `Ich nehme das Angebot ${name} an.` : `Ich erteile den Auftrag ${name}.`
  }
  return f.kind === 'job' ? `Ich beauftrage ${f.company} mit den oben beschriebenen Leistungen zum genannten Preis.` : ''
}

export function termsSentence(f: SignatureFacts): string {
  return f.termsDate === null || f.kind === 'terms' ? '' : `Es gelten die beigefügten AGB (Stand: ${day(f.termsDate)}). Ich bin mit ihrer Geltung einverstanden.`
}

export function futureSentence(f: SignatureFacts): string {
  if (f.termsDate === null) return ''
  return f.kind === 'terms'
    ? `Ich vereinbare mit ${f.company}, dass die beigefügten AGB (Stand: ${day(f.termsDate)}) für ${FUTURE_WORK} gelten, auch wenn beim einzelnen Auftrag nicht noch einmal darauf hingewiesen wird.`
    : `Die AGB in dieser Fassung sollen auch für ${FUTURE_WORK} gelten, ohne dass beim einzelnen Auftrag noch einmal darauf hingewiesen wird.`
}

/** The same three sentences as on page 3 of the withdrawal notice (src/Invoicing/WithdrawalPdf.php). */
export const EARLY_START = [
  'Ich verlange ausdrücklich, dass Sie mit der beauftragten Dienstleistung beginnen, bevor die Widerrufsfrist abgelaufen ist.',
  'Mir ist bekannt, dass ich einen angemessenen Betrag für die bis zum Widerruf erbrachten Leistungen zahlen muss, wenn ich den Vertrag widerrufe.',
  'Mir ist auch bekannt, dass mein Widerrufsrecht erlischt, wenn Sie die Dienstleistung vollständig erbracht haben.',
] as const

export const EMAIL_CONSENT = 'Ich bin einverstanden, dass ich die Vertragsunterlagen, die Widerrufsbelehrung und die Kopie des unterschriebenen Vertrags per E-Mail statt auf Papier bekomme.'

/** Confirming the receipt needs a signature of its own (§ 309 Nr. 12 BGB), so it is not part of the order. */
export function receiptSentence(delivery: Delivery): string {
  return `Ich habe die Vertragsunterlagen und die Widerrufsbelehrung mit dem Muster-Widerrufsformular vor meiner Unterschrift ${delivery === 'email' ? 'per E-Mail' : 'auf Papier'} erhalten.`
}

/** The sentences printed above each signature: the order (or the terms), then the receipt of the notice. */
export function signatureSentences(f: SignatureFacts, c: SignatureChoices): { main: string[], receipt: string[] } {
  const main = [orderSentence(f), termsSentence(f), ...(f.kind === 'terms' || c.termsFuture ? [futureSentence(f)] : [])]
  if (f.withdrawal) {
    main.push(...(c.earlyStart ? EARLY_START : ['Einen Beginn vor Ablauf der Widerrufsfrist habe ich nicht verlangt.']))
    if (c.delivery === 'email') main.push(EMAIL_CONSENT)
  }
  return { main: main.filter(s => s !== ''), receipt: f.withdrawal && c.delivery !== null ? [receiptSentence(c.delivery)] : [] }
}

/** The price of an article as a sentence for an order without a quote. */
export function articlePrice(a: { name: string, unit: string, unitPriceCents: number, vatRate: number }, unitLabel: string, money: (cents: number) => string, consumer: boolean): string {
  // Consumers are told the price with VAT (§ 3 PAngV); small businesses have none (rate 0).
  const gross = consumer && a.vatRate > 0
  const cents = gross ? Math.round(a.unitPriceCents * (100 + a.vatRate) / 100) : a.unitPriceCents
  const vat = a.vatRate === 0 ? '' : gross ? ` inkl. ${a.vatRate} % USt` : ` zzgl. ${a.vatRate} % USt`
  const per = a.unit === 'HUR' ? 'je Stunde, abgerechnet nach Aufwand' : a.unit === 'LS' ? 'pauschal' : `je ${unitLabel}`
  return `${a.name}: ${money(cents)}${vat} ${per}`
}
