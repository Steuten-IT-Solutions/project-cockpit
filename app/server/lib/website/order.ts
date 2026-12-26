import { APP_TERMS_VERSION, type AppOrderInput, appOrderFromFields, APP_PLATFORMS } from '#shared/lib/appOrders'
import { moneyIn } from '#shared/lib/language'
import type { OutgoingMail } from '../erp/mail'

// The order form of the club app on the company website (/vereins-app/bestellen/). It posts to
// the same address as the contact form (hidden field form=order), because that is the only path
// Apache forwards to Node; see server/routes/_website/kontakt.post.ts. The same spam protection
// applies: honeypot field "website" and the rate limit of the contact form.

export type OrderResult = { kind: 'ok', order: AppOrderInput } | { kind: 'spam' } | { kind: 'invalid', reason: string }

export function isOrderForm(body: string): boolean {
  return new URLSearchParams(body).get('form') === 'order'
}

/** The thank-you or error page of the order form in the visitor's language. */
export function orderResultPath(body: string, ok: boolean): string {
  if (new URLSearchParams(body).get('lang') === 'en') return ok ? '/en/club-app/order/thanks/' : '/en/club-app/order/error/'
  return ok ? '/vereins-app/bestellen/danke/' : '/vereins-app/bestellen/fehler/'
}

export function parseOrderForm(body: string): OrderResult {
  const params = new URLSearchParams(body)
  if ((params.get('website') ?? '') !== '') return { kind: 'spam' }
  // Only clubs can order: whoever orders confirms to act for the club and to know the terms.
  if (params.get('authorized') !== 'yes' || params.get('terms') !== 'yes') return { kind: 'invalid', reason: 'confirmation' }
  const order = appOrderFromFields({ ...Object.fromEntries(params), language: params.get('lang') }, APP_TERMS_VERSION)
  return typeof order === 'string' ? { kind: 'invalid', reason: order } : { kind: 'ok', order }
}

/** Tells the company about a new order. */
export function orderMail(order: AppOrderInput, to: string, from: string): OutgoingMail {
  return {
    from,
    to,
    replyTo: order.email,
    subject: `Neue Bestellung der Vereins-App: ${order.club}`,
    text: [
      'Neue Bestellung über die Webseite. Annehmen oder ablehnen: ERP, Seite „Bestellungen“.',
      '',
      `Verein:     ${order.club}`,
      `Bestellt:   ${order.firstName} ${order.lastName} (${order.position})`,
      `E-Mail:     ${order.email}`,
      `Telefon:    ${order.phone ?? '–'}`,
      `Anschrift:  ${order.street}, ${order.postcode} ${order.city}`,
      `Läuft auf:  ${APP_PLATFORMS[order.platform]}`,
      `Einführung: ${moneyIn('de', order.setupCents)}`,
      `Wartung ab dem zweiten Jahr: ${moneyIn('de', order.maintenanceCents)} ${order.maintenanceMonths === 12 ? 'pro Jahr' : 'pro Monat'}`,
      '',
      order.note ?? '',
      '',
    ].join('\n'),
    attachments: [],
  }
}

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
        `we have received an order of the club app for ${order.club}. This e-mail only confirms that it arrived; the contract is concluded once we accept the order.`,
        '',
        `Introduction including maintenance for the first year: ${moneyIn(order.language, order.setupCents)}`,
        `Maintenance from the second year: ${moneyIn(order.language, order.maintenanceCents)} per ${order.maintenanceMonths === 12 ? 'year' : 'month'}`,
        'Final prices. No VAT is charged pursuant to § 19 UStG (German VAT Act).',
        '',
        'We will get back to you with the next steps. If you did not place this order, please reply to this e-mail.',
        '',
        'Steuten IT Solutions',
        'https://www.steuten-it-solutions.de/en/imprint/',
      ]
    : [
        'Guten Tag,',
        '',
        `wir haben eine Bestellung der Vereins-App für ${order.club} erhalten. Diese E-Mail bestätigt nur den Eingang; der Vertrag kommt zustande, sobald wir die Bestellung annehmen.`,
        '',
        `Einführung inklusive Wartung für das erste Jahr: ${moneyIn(order.language, order.setupCents)}`,
        `Wartung ab dem zweiten Jahr: ${moneyIn(order.language, order.maintenanceCents)} pro ${order.maintenanceMonths === 12 ? 'Jahr' : 'Monat'}`,
        'Endpreise. Gemäß § 19 UStG wird keine Umsatzsteuer berechnet.',
        '',
        'Wir melden uns mit den nächsten Schritten bei Ihnen. Falls Sie nicht bestellt haben, antworten Sie bitte auf diese E-Mail.',
        '',
        'Steuten IT Solutions',
        'https://www.steuten-it-solutions.de/impressum/',
      ]
  return { from, to: order.email, replyTo, subject: english ? 'We have received your order' : 'Ihre Bestellung ist eingegangen', text: [...text, ''].join('\n'), attachments: [] }
}
