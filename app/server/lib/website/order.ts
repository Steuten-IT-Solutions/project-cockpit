import { APP_LOGO_TYPES, APP_OFFER_WORDS, APP_OFFERS, APP_TERMS_VERSION, type AppOrderInput, appOrderFromFields, APP_PLATFORMS, maintenanceText } from '#shared/lib/appOrders'
import { moneyIn } from '#shared/lib/language'
import { isSvg } from '../erp/logo'
import type { OutgoingMail } from '../erp/mail'

// The order form of the club app and the club website on the company website (/vereins-app/bestellen/). Apache forwards
// its POST to server/routes/_website/bestellung.post.ts, apart from the contact form because the
// logo needs a much larger request. Spam protection is the same: a honeypot field ("website")
// and a rate limit in memory.

/** Largest logo, the same limit as in the form "Neue Kompanie" of the app's repository. */
export const MAX_LOGO = 5 * 1024 * 1024
/** Largest request: the logo plus the text fields. Apache's limit is the same (bin/server-setup.sh). */
export const MAX_ORDER_BODY = 6 * 1024 * 1024

export interface Logo { data: Buffer, type: string }
export type OrderResult = { kind: 'ok', order: AppOrderInput, logo: Logo | null } | { kind: 'spam' } | { kind: 'invalid', reason: string }

/** The thank-you or error page of the order form in the visitor's language. */
export function orderResultPath(lang: unknown, ok: boolean): string {
  if (lang === 'en') return ok ? '/en/club-app/order/thanks/' : '/en/club-app/order/error/'
  return ok ? '/vereins-app/bestellen/danke/' : '/vereins-app/bestellen/fehler/'
}

/** The type of a logo by its first bytes; name and type sent by the browser prove nothing. */
export function logoType(data: Buffer): string | null {
  if (data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]))) return 'image/png'
  if (data.subarray(0, 3).equals(Buffer.from([0xFF, 0xD8, 0xFF]))) return 'image/jpeg'
  if (data.subarray(0, 4).toString('latin1') === 'RIFF' && data.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp'
  return isSvg(data) ? 'image/svg+xml' : null
}

/** The text fields and the logo of a multipart body; null if it cannot be read. */
export async function readOrderBody(body: Buffer, contentType: string): Promise<{ fields: Record<string, string>, logo: Buffer | null } | null> {
  try {
    const form = await new Response(new Uint8Array(body), { headers: { 'content-type': contentType } }).formData()
    const fields: Record<string, string> = {}
    for (const [name, value] of form) if (typeof value === 'string') fields[name] = value
    const file = form.get('logo')
    // A file field left empty arrives as a file without content.
    return { fields, logo: file !== null && typeof file !== 'string' && file.size > 0 ? Buffer.from(await file.arrayBuffer()) : null }
  }
  catch {
    return null
  }
}

export function parseOrderForm(fields: Record<string, string>, file: Buffer | null): OrderResult {
  if ((fields.website ?? '') !== '') return { kind: 'spam' }
  // Only clubs can order: whoever orders confirms to act for the club and to know the terms.
  if (fields.authorized !== 'yes' || fields.terms !== 'yes') return { kind: 'invalid', reason: 'confirmation' }
  // A color field always sends a value, so the form asks separately whether the colors are meant.
  const colors = fields.colors === 'chosen' ? {} : { mainColor: '', accentColor: '' }
  const order = appOrderFromFields({ ...fields, ...colors, language: fields.lang }, APP_TERMS_VERSION)
  if (typeof order === 'string') return { kind: 'invalid', reason: order }
  if (file === null) return { kind: 'ok', order, logo: null }
  const type = logoType(file)
  if (type === null || file.length > MAX_LOGO) return { kind: 'invalid', reason: 'logo' }
  return { kind: 'ok', order, logo: { data: file, type } }
}

/** Tells the company about a new order. */
export function orderMail(order: AppOrderInput, logo: Logo | null, to: string, from: string): OutgoingMail {
  return {
    from,
    to,
    replyTo: order.email,
    subject: `Neue Bestellung ${APP_OFFER_WORDS[order.offer].de}: ${order.club}`,
    text: [
      'Neue Bestellung über die Webseite. Annehmen oder ablehnen: ERP, Seite „Bestellungen“.',
      '',
      `Verein:     ${order.club}`,
      `Angebot:    ${APP_OFFERS[order.offer]}`,
      `Bestellt:   ${order.firstName} ${order.lastName} (${order.position})`,
      `E-Mail:     ${order.email}`,
      `Telefon:    ${order.phone ?? '–'}`,
      `Anschrift:  ${order.street}, ${order.postcode} ${order.city}`,
      `Läuft auf:  ${APP_PLATFORMS[order.platform]}`,
      `Einführung: ${moneyIn('de', order.setupCents)}`,
      `Wartung:    ${maintenanceText(order)}`,
      `Farben:     ${order.mainColor === null ? 'noch offen' : [order.mainColor, order.accentColor].filter(c => c !== null).join(' und ')}`,
      `Logo:       ${logo === null ? 'noch offen' : `${APP_LOGO_TYPES[logo.type]!.toUpperCase()}, im ERP bei der Bestellung`}`,
      '',
      order.note ?? '',
      '',
    ].join('\n'),
    attachments: [],
  }
}

// The mails below come from noreply@. A reply does reach the company (Reply-To), but the sender looks
// as if it did not, so the text names the address to write to.
// The club's name never ends a sentence: many end in "e.V.", which would give two full stops.

/**
 * The confirmation of receipt for the club (§ 312i Abs. 1 Nr. 3 BGB asks for one without delay).
 * It says that this is not the acceptance yet. The free text of the form is left out: anyone can
 * enter a stranger's address, and this mail must not carry their words there.
 */
export function orderReceiptMail(order: AppOrderInput, replyTo: string, from: string): OutgoingMail {
  const english = order.language === 'en'
  const text = english
    ? [
        'Hello,',
        '',
        `the ${APP_OFFER_WORDS[order.offer].en} order for ${order.club} has reached us. This e-mail only confirms that it arrived. The contract is concluded once we accept the order.`,
        '',
        `The introduction costs ${moneyIn('en', order.setupCents)} and includes maintenance for the first year.`,
        order.maintenanceMonths === null
          ? 'You have chosen no further maintenance, so it ends after the first year.'
          : `From the second year on, maintenance costs ${moneyIn('en', order.maintenanceCents)} per ${order.maintenanceMonths === 12 ? 'year' : 'month'}.`,
        'All prices are final. No VAT is charged pursuant to § 19 UStG (German VAT Act).',
        '',
        `We will get back to you with the next steps. If you did not place this order, please write to ${replyTo}.`,
        '',
        'Steuten IT Solutions',
        'https://www.steuten-it-solutions.de/en/imprint/',
      ]
    : [
        'Guten Tag,',
        '',
        `wir haben eine Bestellung ${APP_OFFER_WORDS[order.offer].de} für ${order.club} erhalten. Diese E-Mail bestätigt nur den Eingang. Der Vertrag kommt zustande, sobald wir die Bestellung annehmen.`,
        '',
        `Die Einführung kostet ${moneyIn('de', order.setupCents)} und enthält die Wartung für das erste Jahr.`,
        order.maintenanceMonths === null
          ? 'Sie haben keine weitere Wartung gewählt, sie endet deshalb nach dem ersten Jahr.'
          : `Ab dem zweiten Jahr kostet die Wartung ${moneyIn('de', order.maintenanceCents)} pro ${order.maintenanceMonths === 12 ? 'Jahr' : 'Monat'}.`,
        'Alle Preise sind Endpreise. Gemäß § 19 UStG wird keine Umsatzsteuer berechnet.',
        '',
        `Wir melden uns mit den nächsten Schritten bei Ihnen. Falls Sie nicht bestellt haben, schreiben Sie bitte an ${replyTo}.`,
        '',
        'Steuten IT Solutions',
        'https://www.steuten-it-solutions.de/impressum/',
      ]
  return { from, to: order.email, replyTo, subject: english ? 'We have received your order' : 'Ihre Bestellung ist eingegangen', text: [...text, ''].join('\n'), attachments: [] }
}

/**
 * Tells the club that its order was rejected, in the order's language. The reason is written by
 * the owner on the page "Bestellungen" and may be empty.
 */
export function orderRejectedMail(order: Pick<AppOrderInput, 'language' | 'offer' | 'club' | 'email'>, reason: string, replyTo: string, from: string): OutgoingMail {
  const english = order.language === 'en'
  const because = reason === '' ? [] : [reason, '']
  const text = english
    ? [
        'Hello,',
        '',
        `the ${APP_OFFER_WORDS[order.offer].en} order you placed for ${order.club} has reached us, thank you. Unfortunately, we cannot accept it. No contract has been concluded, and you will not be charged.`,
        '',
        ...because,
        `If you have any questions, please write to ${replyTo}.`,
        '',
        'Steuten IT Solutions',
        'https://www.steuten-it-solutions.de/en/imprint/',
      ]
    : [
        'Guten Tag,',
        '',
        `vielen Dank für die Bestellung ${APP_OFFER_WORDS[order.offer].de}, die Sie für ${order.club} aufgegeben haben. Leider können wir sie nicht annehmen. Es ist kein Vertrag zustande gekommen, und Ihnen entstehen keine Kosten.`,
        '',
        ...because,
        `Bei Fragen schreiben Sie bitte an ${replyTo}.`,
        '',
        'Steuten IT Solutions',
        'https://www.steuten-it-solutions.de/impressum/',
      ]
  return { from, to: order.email, replyTo, subject: english ? `Your ${APP_OFFER_WORDS[order.offer].en} order` : `Ihre Bestellung ${APP_OFFER_WORDS[order.offer].de}`, text: [...text, ''].join('\n'), attachments: [] }
}
