import type { CatalogItem } from '../types/erp'
import { day, euro, UNITS } from './erp'
import { localTime } from './format'
import { effectivePrice } from './prices'

// Signing on site (ERP → Unterschriften): the customer draws the signature on the phone or tablet,
// or confirms the same sentences on the page behind a link (app/pages/bestaetigen.vue).
// The sentences the customer agrees to are written here once: the page shows them
// (app/pages/erp/sign.vue) and the server prints the same ones above the signature
// (server/lib/erp/signatures.ts). A drawn signature is enough because these contracts need no
// written form; it would not be where the law demands one (§ 126 BGB, e.g. consumer loans).

/**
 * document: an issued quote or order. job: an order without one. terms: only the terms, for future
 * orders. rate: the hourly rate and the terms for future orders; how long the work takes is never
 * asked, because nobody knows it beforehand.
 */
export const SIGNATURE_KINDS = { document: 'Beleg', job: 'Auftrag vor Ort', terms: 'AGB für künftige Aufträge', rate: 'Stundensatz-Vereinbarung' } as const
export type SignatureKind = keyof typeof SIGNATURE_KINDS

/** How a consumer got the papers before signing: on paper, or by e-mail if they agree to it. */
export type Delivery = 'paper' | 'email'

/** onsite: signed on the user's device. link: confirmed on the page behind the link. */
export type Channel = 'onsite' | 'link'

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
  consumer: boolean
}

export interface SignatureChoices { termsFuture: boolean, earlyStart: boolean, delivery: Delivery | null, channel: Channel }

/** Kinds that order nothing yet: no duty to pay, so nothing to withdraw from either. */
export const ordersNothing = (kind: SignatureKind): boolean => kind === 'terms' || kind === 'rate'

/** Which kind of work the terms are agreed for in advance (§ 305 Abs. 3 BGB asks for a certain kind). */
const FUTURE_WORK = 'künftige Aufträge über Beratung, IT-Support und Webseiten'

export function orderSentence(f: SignatureFacts): string {
  if (f.document !== null) {
    const name = `${f.document.number} vom ${day(f.document.issueDate)}`
    return f.document.kind === 'quote' ? `Ich nehme das Angebot ${name} an.` : `Ich erteile den Auftrag ${name}.`
  }
  if (f.kind === 'rate') return `Ich vereinbare mit ${f.company}, dass für künftige Aufträge über die oben genannten Leistungen der oben genannte Stundensatz gilt.`
  return f.kind === 'job' ? `Ich beauftrage ${f.company} mit den oben beschriebenen Leistungen zum genannten Preis.` : ''
}

export function termsSentence(f: SignatureFacts): string {
  return f.termsDate === null || ordersNothing(f.kind) ? '' : `Es gelten die beigefügten AGB (Stand: ${day(f.termsDate)}). Ich bin mit ihrer Geltung einverstanden.`
}

export function futureSentence(f: SignatureFacts): string {
  if (f.termsDate === null) return ''
  return ordersNothing(f.kind)
    ? `Ich vereinbare mit ${f.company}, dass die beigefügten AGB (Stand: ${day(f.termsDate)}) für ${FUTURE_WORK} gelten, auch wenn beim einzelnen Auftrag nicht noch einmal darauf hingewiesen wird.`
    : `Die AGB in dieser Fassung sollen auch für ${FUTURE_WORK} gelten, ohne dass beim einzelnen Auftrag noch einmal darauf hingewiesen wird.`
}

/** What else holds for an hourly rate agreement; consumers still get the papers with each order. */
export function rateSentences(f: SignatureFacts): string[] {
  if (f.kind !== 'rate') return []
  return [
    'Diese Vereinbarung verpflichtet mich nicht, Aufträge zu erteilen. Beide Seiten können sie jederzeit für künftige Aufträge beenden. Ein anderer Stundensatz gilt erst, wenn wir ihn neu vereinbaren.',
    ...(f.consumer ? ['Die Belehrung über mein Widerrufsrecht bekomme ich zu jedem einzelnen Auftrag.'] : []),
  ]
}

/** How the time is billed, printed in every hourly rate agreement (see workTime.ts). */
export const RATE_BILLING = 'Nach tatsächlicher Arbeitszeit, auf die Minute genau und ohne Aufrunden. Wie lange ein Einsatz dauert, steht vorher nicht fest.'
/** The work an hourly rate is usually agreed for. */
export const RATE_SUBJECT = 'Beratung und IT-Support'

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

/**
 * The sentences printed above each signature: the order (or the terms), then the receipt of the
 * notice. By link nobody confirms the receipt: a click would not count (§ 309 Nr. 12 BGB); the
 * e-mail with the papers and its time are stored instead.
 */
export function signatureSentences(f: SignatureFacts, c: SignatureChoices): { main: string[], receipt: string[] } {
  const main = [orderSentence(f), termsSentence(f), ...(ordersNothing(f.kind) || c.termsFuture ? [futureSentence(f)] : []), ...rateSentences(f)]
  if (f.withdrawal) {
    main.push(...(c.earlyStart ? EARLY_START : ['Einen Beginn vor Ablauf der Widerrufsfrist habe ich nicht verlangt.']))
    // By link it is a distance contract, where the papers may come by e-mail anyway (§ 312f Abs. 2 BGB).
    if (c.channel === 'onsite' && c.delivery === 'email') main.push(EMAIL_CONSENT)
  }
  return { main: main.filter(s => s !== ''), receipt: c.channel === 'onsite' && f.withdrawal && c.delivery !== null ? [receiptSentence(c.delivery)] : [] }
}

/** The price of an article as a sentence for an order without a quote. */
export function articlePrice(a: { name: string, unit: string, unitPriceCents: number, vatRate: number }, unitLabel: string, money: (cents: number) => string, consumer: boolean): string {
  // Consumers are told the price with VAT (§ 3 PAngV); small businesses have none (rate 0).
  const gross = consumer && a.vatRate > 0
  const cents = gross ? Math.round(a.unitPriceCents * (100 + a.vatRate) / 100) : a.unitPriceCents
  const vat = a.vatRate === 0 ? '' : gross ? ` inkl. ${a.vatRate} % USt` : ` zzgl. ${a.vatRate} % USt`
  const per = a.unit === 'HUR' ? 'je Stunde, abgerechnet auf die Minute genau' : a.unit === 'LS' ? 'pauschal' : `je ${unitLabel}`
  return `${a.name}: ${money(cents)}${vat} ${per}`
}

/** What an order or agreement proposes as the price, and where it comes from (for the hint in the form). */
export interface PriceProposal {
  price: string
  /** agreed: the customer's hourly rate agreement. standard: an article's price for this customer.
      uncategorized: the same, but the customer has no category, so a category price cannot apply. */
  source: 'agreed' | 'standard' | 'uncategorized'
}

/** An article to choose in an order, with its price for the customer. */
export interface ArticleProposal extends PriceProposal { id: number, name: string }

type PricedCustomer = { id: number, kind: string, categoryId: number | null }

/** An article with its price for a customer on a day. */
export function articleProposal(article: CatalogItem, customer: PricedCustomer, day: string): ArticleProposal {
  const prices = article.prices ?? []
  const { unitPriceCents, source } = effectivePrice(article, prices, { customerId: customer.id, categoryId: customer.categoryId }, day)
  // Only worth a hint if the price list has category prices this customer may be missing.
  const missing = customer.categoryId === null && source !== 'customer' && prices.some(p => p.categoryId !== null)
  return {
    id: article.id, name: article.name, source: missing ? 'uncategorized' : 'standard',
    price: articlePrice({ ...article, unitPriceCents }, UNITS[article.unit] ?? article.unit, euro, customer.kind === 'private'),
  }
}

/** The same for the default article (Standardartikel), which is proposed first; null without one. */
export function standardPrice(catalog: CatalogItem[], customer: PricedCustomer, day: string): ArticleProposal | null {
  const article = catalog.find(a => a.isDefault && !a.archived)
  return article === undefined ? null : articleProposal(article, customer, day)
}

/** When the appointment is that an order is for: "05.01.2027 um 10:00 Uhr", all-day "05.01.2027". */
export function appointmentLabel(start: string, allDay: boolean, timezone: string): string {
  return allDay ? day(start.slice(0, 10)) : `${localTime(start, timezone).replace(' ', ' um ')} Uhr`
}

/**
 * Whether the withdrawal period may still run at an appointment if the contract is concluded at
 * `from` (both UTC). The period ends 14 days later, but on a weekend or holiday only with the next
 * working day (§ 193 BGB), which over Easter or Christmas can take up to four days more. So this
 * rather says yes once too often: a "no" must be safe to work on.
 */
export function maybeBeforePeriodEnds(start: string, from: string): boolean {
  const ms = (utc: string) => Date.parse(`${utc.replace(' ', 'T')}Z`)
  return ms(start) < ms(from) + 19 * 86_400_000
}

/** The button that closes the contract by link; for orders the wording § 312j Abs. 3 BGB asks for. */
export const confirmLabel = (kind: SignatureKind): string => (ordersNothing(kind) ? 'Verbindlich vereinbaren' : 'Zahlungspflichtig bestellen')

/** How the customer and we name the contract, e.g. in a withdrawal. Orders from before migration 0079 have no number of their own. */
/** How far an order without a quote is, for its badge; `now` in UTC. */
export type OrderState = 'open' | 'confirmed' | 'withdrawn'
export function orderStatus(s: { signedAt: string | null, withdrawnAt: string | null, linkSentAt: string | null, linkExpiresAt: string | null }, now: string): { state: OrderState, label: string, color: 'error' | 'success' | 'warning', icon: string } {
  if (s.withdrawnAt !== null) return { state: 'withdrawn', label: 'Widerrufen', color: 'error', icon: 'i-lucide-undo-2' }
  if (s.signedAt !== null) return { state: 'confirmed', label: 'Bestätigt', color: 'success', icon: 'i-lucide-circle-check' }
  const label = s.linkSentAt === null ? 'Offen' : s.linkExpiresAt !== null && s.linkExpiresAt <= now ? 'Link abgelaufen' : 'Link gesendet'
  return { state: 'open', label, color: 'warning', icon: 'i-lucide-clock' }
}

export const contractName = (s: { id: number, kind: SignatureKind, number: string | null }): string =>
  s.number !== null ? `Auftrag ${s.number}` : `${s.kind === 'job' ? 'Auftrag' : 'Vereinbarung'} Nr. ${s.id}`
