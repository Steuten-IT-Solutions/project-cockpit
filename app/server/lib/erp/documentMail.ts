import { ibanText, mailText, openAmount, percentText } from '#shared/lib/erp'
import { dateIn, DOCUMENT_NAMES, type DocumentKind, type Language, moneyIn } from '#shared/lib/language'
import { skontoCents, skontoDate } from '#shared/lib/paymentTerms'
import type { PersonName } from '#shared/lib/personName'
import type { CompanySettings, InvoiceDetail } from '#shared/types/erp'
import type { HtmlBody } from './mail'
import { SIGNATURE_TILE } from './mailLogo'

// The e-mail that carries a document, built from the text in the settings. Besides the simple
// placeholders (see mailText) a text can use three that stand for more than a word:
//   {uebersicht}  a box with number, date and amount, and the bank details while money is owed
//   {zahlung}     one sentence on how to pay, or that nothing is due
//   {signatur}    the signature with logo and contact details
// A text with {uebersicht} or {signatur} is sent with layout (HTML) plus a plain text version
// for programs that show no HTML; any other text stays a plain text e-mail.

/** What the customer still has to pay for an invoice. */
export interface PaymentInfo { openCents: number, dueDate: string, skonto: { bp: number, until: string, cents: number } | null }

export interface DocumentMailValues {
  kind: DocumentKind
  language: Language
  number: string
  issueDate: string | null
  grossCents: number
  /** Due date of an invoice, "valid until" of a quote. */
  dueDate: string | null
  person: PersonName | null
  /** null: nothing to pay (paid, cancelled, or not an invoice). */
  payment: PaymentInfo | null
}

/** null unless the invoice is open or overdue. Skonto only while nothing was paid or credited yet. */
export function paymentOf(invoice: Pick<InvoiceDetail, 'state' | 'issueDate' | 'dueDate' | 'grossCents' | 'paidCents' | 'creditedCents' | 'skontoPaidCents' | 'skontoBp' | 'skontoDays'>): PaymentInfo | null {
  if ((invoice.state !== 'open' && invoice.state !== 'overdue') || invoice.issueDate === null || invoice.dueDate === null) return null
  const openCents = openAmount(invoice)
  const until = skontoDate(invoice.issueDate, invoice)
  return {
    openCents, dueDate: invoice.dueDate,
    skonto: until === null || invoice.skontoBp === null || openCents !== invoice.grossCents
      ? null
      : { bp: invoice.skontoBp, until, cents: invoice.grossCents - skontoCents(invoice.grossCents, invoice.skontoBp) },
  }
}

const WORDS = {
  de: {
    date: 'Datum', due: 'Zahlbar bis', wasDue: 'Fällig seit', valid: 'Gültig bis', total: 'Gesamtbetrag', amount: 'Rechnungsbetrag', open: 'Noch offen',
    transfer: 'Bankverbindung', payee: 'Empfänger', reference: 'Verwendungszweck', owner: 'Inhaber', phone: 'Tel.',
  },
  en: {
    date: 'Date', due: 'Payable by', wasDue: 'Due since', valid: 'Valid until', total: 'Total', amount: 'Invoice amount', open: 'Outstanding',
    transfer: 'Bank details', payee: 'Payee', reference: 'Reference', owner: 'Owner', phone: 'Phone',
  },
} as const

type Row = [label: string, value: string]
interface Overview { amount: Row, facts: Row[], bankTitle: string, bank: Row[] }

function numberLabel(l: Language, kind: DocumentKind): string {
  if (l === 'en') return `${DOCUMENT_NAMES.en[kind]} no.`
  return kind === 'quote' ? 'Angebotsnummer' : kind === 'order' ? 'Auftragsnummer' : 'Rechnungsnummer'
}

function overview(v: DocumentMailValues, settings: CompanySettings | null, today: string): Overview {
  const w = WORDS[v.language]
  const pay = v.payment
  const facts: Row[] = [[numberLabel(v.language, v.kind), v.number], [w.date, dateIn(v.language, v.issueDate)]]
  // After a part payment the box leads with what is still owed and lists the invoice amount.
  const partly = pay !== null && pay.openCents !== v.grossCents
  if (partly) facts.push([w.amount, moneyIn(v.language, v.grossCents)])
  if (pay !== null) facts.push([pay.dueDate < today ? w.wasDue : w.due, dateIn(v.language, pay.dueDate)])
  if (v.kind === 'quote' && v.dueDate !== null) facts.push([w.valid, dateIn(v.language, v.dueDate)])
  return {
    amount: partly ? [w.open, moneyIn(v.language, pay.openCents)] : [v.kind === 'invoice' ? w.amount : w.total, moneyIn(v.language, v.grossCents)],
    facts,
    bankTitle: w.transfer,
    bank: pay === null || settings === null
      ? []
      : [[w.payee, settings.name], ['IBAN', ibanText(settings.iban)], ...(settings.bic ? [['BIC', settings.bic] as Row] : []), [w.reference, v.number]],
  }
}

/** {zahlung}; empty for documents nobody pays on (quotes, order confirmations, cancellations). */
function paymentSentence(v: DocumentMailValues, today: string): string {
  if (v.kind !== 'invoice') return ''
  const l = v.language
  const pay = v.payment
  const d = (date: string) => dateIn(l, date)
  if (pay === null) return l === 'en' ? 'No further payment is due.' : 'Es ist keine Zahlung mehr fällig.'
  const open = moneyIn(l, pay.openCents)
  if (pay.dueDate < today) {
    return l === 'en'
      ? `The amount of ${open} was due on ${d(pay.dueDate)}. Please transfer it as soon as possible, quoting the invoice number.`
      : `Der Betrag von ${open} war am ${d(pay.dueDate)} fällig. Bitte überweisen Sie ihn möglichst bald unter Angabe der Rechnungsnummer.`
  }
  const sentence = l === 'en'
    ? `Please transfer ${open} by ${d(pay.dueDate)}, quoting the invoice number.`
    : `Bitte überweisen Sie ${open} bis zum ${d(pay.dueDate)} unter Angabe der Rechnungsnummer.`
  if (pay.skonto === null || pay.skonto.until < today) return sentence
  const { bp, until, cents } = pay.skonto
  return sentence + (l === 'en'
    ? ` If you pay by ${d(until)}, you can deduct a ${percentText(bp).replace(',', '.')}% cash discount and transfer ${moneyIn(l, cents)}.`
    : ` Bei Zahlung bis zum ${d(until)} können Sie ${percentText(bp)}\u00A0% Skonto abziehen und überweisen dann ${moneyIn(l, cents)}.`)
}

interface Signature { name: string, role: string | null, email: string | null, phone: string | null, website: { url: string, label: string } | null }

/** The contact person, else the owner, else only the company. */
function signature(l: Language, s: CompanySettings): Signature {
  const person = s.contactName ?? s.ownerName
  const site = s.website === null ? null : (/^https?:\/\//i.test(s.website) ? s.website : `https://${s.website}`)
  return {
    name: person ?? s.name,
    role: person === null ? null : person === s.ownerName ? `${WORDS[l].owner} · ${s.name}` : s.name,
    email: s.email, phone: s.phone,
    website: site === null ? null : { url: site, label: site.replace(/^https?:\/\//i, '').replace(/\/$/, '') },
  }
}

const rowsText = (rows: Row[]) => rows.map(([label, value]) => `${label}: ${value}`).join('\n')

function overviewText(o: Overview): string {
  return rowsText([...o.facts, o.amount]) + (o.bank.length === 0 ? '' : `\n\n${o.bankTitle}\n${rowsText(o.bank)}`)
}

function signatureText(l: Language, s: Signature): string {
  return [s.name, s.role, s.email, s.phone === null ? null : `${WORDS[l].phone} ${s.phone}`, s.website?.label].filter(Boolean).join('\n')
}

// --- HTML. Mail programs know little CSS: tables for the layout and every style on its element.
// The classes only serve the dark colours, in programs that support them.

export function escapeHtml(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
}

const TILE_CID = 'signature-tile@cockpit'
const TABLE = 'role="presentation" cellpadding="0" cellspacing="0" border="0"'
const FONT = 'font-family:\'Segoe UI\',Arial,sans-serif;'

function rowsHtml(rows: Row[]): string {
  return rows.map(([label, value]) =>
    `<tr><td class="muted" width="134" style="${FONT}width:134px;padding:3px 16px 3px 0;font-size:14px;line-height:20px;color:#5b6063;vertical-align:top;">${escapeHtml(label)}</td>`
    + `<td class="ink" style="${FONT}padding:3px 0;font-size:14px;line-height:20px;color:#111618;vertical-align:top;">${escapeHtml(value)}</td></tr>`).join('\n')
}

function overviewHtml(o: Overview): string {
  const bank = o.bank.length === 0
    ? ''
    : `<tr><td class="line" style="padding:16px 20px 18px;border-top:1px solid #d4dade;">
<div class="ink" style="${FONT}font-size:14px;line-height:20px;font-weight:600;color:#111618;padding-bottom:4px;">${escapeHtml(o.bankTitle)}</div>
<table ${TABLE}>${rowsHtml(o.bank)}</table></td></tr>`
  return `<table ${TABLE} width="100%" class="box" style="border-collapse:separate;width:100%;max-width:520px;margin:4px 0 20px;background:#f4f6f7;border:1px solid #d4dade;border-radius:12px;">
<tr><td style="padding:18px 20px 16px;">
<div class="muted" style="${FONT}font-size:14px;line-height:20px;color:#5b6063;">${escapeHtml(o.amount[0])}</div>
<div class="ink" style="${FONT}font-size:28px;line-height:36px;font-weight:700;color:#111618;padding-bottom:8px;">${escapeHtml(o.amount[1])}</div>
<table ${TABLE}>${rowsHtml(o.facts)}</table></td></tr>
${bank}
</table>`
}

/** The same layout as the signature Christian uses in Outlook. */
function signatureHtml(l: Language, s: Signature, company: string): string {
  const line = (html: string, first = false) => `<div class="ink" style="${FONT}font-size:13px;line-height:20px;color:#111618;${first ? 'padding-top:6px;' : ''}">${html}</div>`
  const link = (href: string, label: string) => `<a class="link" href="${escapeHtml(href)}" style="color:#2f6f8f;text-decoration:none;">${escapeHtml(label)}</a>`
  const contact = [
    s.email === null ? '' : link(`mailto:${s.email}`, s.email),
    s.phone === null ? '' : `${WORDS[l].phone} ${link(`tel:${s.phone.replace(/[^\d+]/g, '')}`, s.phone)}`,
    s.website === null ? '' : link(s.website.url, s.website.label),
  ].filter(part => part !== '')
  return `<table ${TABLE} style="border-collapse:collapse;margin:16px 0 0;"><tr>
<td style="padding:0 16px 0 0;vertical-align:top;"><img src="cid:${TILE_CID}" width="88" height="88" alt="${escapeHtml(company)}" style="display:block;border:0;width:88px;height:88px;"></td>
<td class="line" style="padding:0 0 0 16px;vertical-align:top;border-left:2px solid #d4dade;">
<div class="ink" style="${FONT}font-size:17px;line-height:22px;font-weight:700;color:#111618;">${escapeHtml(s.name)}</div>
${s.role === null ? '' : `<div class="muted" style="${FONT}font-size:13px;line-height:18px;color:#5b6063;">${escapeHtml(s.role)}</div>`}
${contact.map((part, i) => line(part, i === 0)).join('\n')}
</td></tr></table>`
}

/** Blank lines separate paragraphs, single line breaks stay line breaks; the number is never split over two lines. */
function paragraphsHtml(text: string, number: string): string {
  const unbroken = `<span style="white-space:nowrap;">${escapeHtml(number)}</span>`
  return text.split(/\n{2,}/).map(p => p.trim()).filter(p => p !== '')
    .map(p => `<p class="ink" style="${FONT}margin:0 0 16px;font-size:16px;line-height:25px;color:#111618;">${escapeHtml(p).replaceAll(escapeHtml(number), () => unbroken).replaceAll('\n', '<br>')}</p>`).join('\n')
}

function pageHtml(l: Language, content: string): string {
  // format-detection: asks iPhones not to turn invoice numbers into phone links.
  return `<!DOCTYPE html>
<html lang="${l}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="format-detection" content="telephone=no,date=no,address=no"><meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark">
<style>
@media (prefers-color-scheme: dark) {
  .ink { color: #eef1f3 !important; } .muted { color: #a5adb2 !important; } .link { color: #9fc3d6 !important; }
  .box { background: #1b2226 !important; border-color: #38434a !important; } .line { border-color: #38434a !important; }
}
</style></head>
<body style="margin:0;padding:16px;">
<div style="max-width:600px;">
${content}
</div>
</body></html>
`
}

/** Fills a text of the settings (null: the default text) for a document. */
export function documentMail(template: string | null, v: DocumentMailValues, settings: CompanySettings | null, today: string): { text: string, html: HtmlBody | null } {
  const fill = (part: string | null) => mailText(part, { ...v, sender: settings?.contactName ?? settings?.name ?? '' })
  if (template === null) return { text: fill(null), html: null }
  const layout = /\{(uebersicht|signatur)\}/.test(template)
  const box = overview(v, settings, today)
  const sign = settings === null ? null : signature(v.language, settings)
  // Each part is filled on its own, so that a value that looks like a placeholder stays as it is.
  const parts = template.replace(/\r\n/g, '\n').split(/(\{uebersicht\}|\{zahlung\}|\{signatur\})/)
  const plain = parts.map((part) => {
    if (part === '{uebersicht}') return overviewText(box)
    if (part === '{zahlung}') return paymentSentence(v, today)
    if (part === '{signatur}') return sign === null ? '' : signatureText(v.language, sign)
    return fill(part)
  })
  const text = plain.join('').replace(/\n{3,}/g, '\n\n')
  if (!layout) return { text, html: null }

  // Text around the boxes is collected into paragraphs; {zahlung} is ordinary text.
  let content = ''
  let pending = ''
  const flush = () => {
    content += paragraphsHtml(pending, v.number) + '\n'
    pending = ''
  }
  parts.forEach((part, i) => {
    if (part === '{uebersicht}') {
      flush()
      content += overviewHtml(box) + '\n'
    }
    else if (part === '{signatur}') {
      flush()
      if (sign !== null) content += signatureHtml(v.language, sign, settings!.name) + '\n'
    }
    else {
      pending += plain[i]
    }
  })
  flush()
  return { text, html: { html: pageHtml(v.language, content), images: template.includes('{signatur}') ? [{ cid: TILE_CID, contentType: 'image/png', content: SIGNATURE_TILE }] : [] } }
}
