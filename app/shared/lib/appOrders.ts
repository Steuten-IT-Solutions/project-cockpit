import { euro } from './erp'
import type { Language } from './language'

// Orders of the club app (Kompanie-App) from the company website. Shared by the public form
// (server/lib/website/order.ts), the page "Bestellungen" and the MCP tools.

/**
 * The prices the website shows, in cents. A unit test compares them with the texts in
 * website/, so the pages and the orders cannot drift apart.
 */
export const APP_PRICES = { setup: 60_000, yearly: 10_000, monthly: 1_000 }

/** The date of the terms in website/vereins-app/bedingungen/; change both together. */
export const APP_TERMS_VERSION = '2026-12-30'

export const APP_ORDER_STATUS = { open: 'Offen', accepted: 'Angenommen', rejected: 'Abgelehnt' } as const
export type AppOrderStatus = keyof typeof APP_ORDER_STATUS

/**
 * What the club already has. The app always runs on its own on web space with PHP; with a WordPress
 * website next to it, a small plugin can connect the two. The keys are stored in the database.
 */
export const APP_PLATFORMS = { wordpress: 'Webspace mit WordPress', webspace: 'Webspace ohne WordPress', unsure: 'Noch offen' } as const
export type AppPlatform = keyof typeof APP_PLATFORMS

/** The maintenance from the second year on, for people. It is optional: null means none. */
export function maintenanceText(o: { maintenanceMonths: number | null, maintenanceCents: number }): string {
  if (o.maintenanceMonths === null) return 'keine nach dem ersten Jahr'
  return `${euro(o.maintenanceCents)} ${o.maintenanceMonths === 12 ? 'pro Jahr' : 'pro Monat'}, ab dem zweiten Jahr`
}

/** Longest reason in the mail that tells a club its order was rejected. */
export const MAX_REJECT_REASON = 1000

/** File types of the logo: the ones the form "Neue Kompanie" of the app's repository takes. */
export const APP_LOGO_TYPES: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/svg+xml': 'svg' }

export interface AppOrderInput {
  language: Language
  club: string
  firstName: string
  lastName: string
  /** Office in the club, e.g. "Kassierer": who orders must be allowed to. */
  position: string
  email: string
  phone: string | null
  street: string
  postcode: string
  city: string
  platform: AppPlatform
  /** Rhythm of the maintenance from the second year on; null: none wanted. */
  maintenanceMonths: 1 | 12 | null
  setupCents: number
  maintenanceCents: number
  /** "#rrggbb", or null when the club has not decided yet. */
  mainColor: string | null
  accentColor: string | null
  /** Null for an order that did not come through the website (e.g. by phone). */
  termsVersion: string | null
  note: string | null
}

export interface AppOrder extends AppOrderInput {
  id: number
  status: AppOrderStatus
  /** The logo itself is fetched on its own (/api/erp/app-orders/<id>/logo). */
  logoType: string | null
  customerId: number | null
  invoiceId: number | null
  subscriptionId: number | null
  createdAt: string
  decidedAt: string | null
}

/** Longest accepted values; the columns in migrations/0060_app_orders.sql have the same sizes. */
export const APP_ORDER_LIMITS = { club: 100, firstName: 50, lastName: 50, position: 80, email: 190, phone: 40, street: 100, postcode: 10, city: 80, note: 2000 }

const EMAIL = /^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/
const LINK = /https?:|www\./i

/** One line of text without control characters. */
function line(value: unknown): string {
  // eslint-disable-next-line no-control-regex
  return typeof value === 'string' ? value.replace(/[\u0000-\u001F\u007F]+/g, ' ').trim() : ''
}

/**
 * Checks the fields of an order. The prices are always ours, never taken from the form.
 * Returns the clean order or a German message.
 */
export function appOrderFromFields(fields: Record<string, unknown>, termsVersion: string | null): AppOrderInput | string {
  const text = {
    club: line(fields.club), firstName: line(fields.firstName), lastName: line(fields.lastName), position: line(fields.position), email: line(fields.email),
    phone: line(fields.phone), street: line(fields.street), postcode: line(fields.postcode), city: line(fields.city),
  }
  const names: Record<keyof typeof text, string> = {
    club: 'Verein', firstName: 'Vorname', lastName: 'Nachname', position: 'Funktion im Verein', email: 'E-Mail-Adresse', phone: 'Telefon', street: 'Straße', postcode: 'PLZ', city: 'Ort',
  }
  for (const key of Object.keys(text) as (keyof typeof text)[]) {
    if (text[key] === '' && key !== 'phone') return `Bitte ausfüllen: ${names[key]}.`
    if (text[key].length > APP_ORDER_LIMITS[key]) return `Zu lang: ${names[key]}.`
    // These values go into an e-mail to the given address, so it must not carry links of others.
    if (LINK.test(text[key])) return `Bitte keinen Link angeben: ${names[key]}.`
  }
  if (!EMAIL.test(text.email)) return 'Die E-Mail-Adresse ist ungültig.'
  if (!/^\d{5}$/.test(text.postcode)) return 'Die PLZ muss aus fünf Ziffern bestehen.'
  const platform = line(fields.platform)
  if (!Object.hasOwn(APP_PLATFORMS, platform)) return 'Bitte wählen, was der Verein schon hat.'
  const maintenance = String(fields.maintenanceMonths ?? '')
  if (!['12', '1', '0'].includes(maintenance)) return 'Bitte wählen: Wartung jährlich, monatlich oder keine.'
  // Both colors are optional; an empty value means "not decided yet".
  const colors = [line(fields.mainColor).toLowerCase(), line(fields.accentColor).toLowerCase()]
  if (colors.some(c => c !== '' && !/^#[0-9a-f]{6}$/.test(c))) return 'Farben bitte als Farbcode angeben, z. B. #2e6b3f.'
  // eslint-disable-next-line no-control-regex
  const note = (typeof fields.note === 'string' ? fields.note : '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, '').trim()
  if (note.length > APP_ORDER_LIMITS.note) return 'Die Nachricht ist zu lang.'
  return {
    ...text,
    phone: text.phone === '' ? null : text.phone,
    language: fields.language === 'en' ? 'en' : 'de',
    platform: platform as AppPlatform,
    maintenanceMonths: maintenance === '12' ? 12 : maintenance === '1' ? 1 : null,
    setupCents: APP_PRICES.setup,
    maintenanceCents: maintenance === '12' ? APP_PRICES.yearly : maintenance === '1' ? APP_PRICES.monthly : 0,
    mainColor: colors[0] || null,
    accentColor: colors[1] || null,
    termsVersion,
    note: note === '' ? null : note,
  }
}

interface ArticleChoice { id: number, name: string, intervalMonths: number | null }

/**
 * The articles proposed for accepting an order: the introduction (no rhythm) and the
 * maintenance with the chosen rhythm (yearly if none is wanted, see AppOrderRepository.accept),
 * both recognized by their names. Null where none fits;
 * the page then asks for one.
 */
export function proposeArticles(articles: ArticleChoice[], months: number | null): { setupArticleId: number | null, maintenanceArticleId: number | null } {
  return {
    setupArticleId: articles.find(a => a.intervalMonths === null && /einführung/i.test(a.name))?.id ?? null,
    maintenanceArticleId: articles.find(a => a.intervalMonths === (months ?? 12) && /wartung/i.test(a.name))?.id ?? null,
  }
}

/** A customer that is probably the ordering club already: same e-mail address or same name. */
export function proposeCustomer(customers: { id: number, name: string, email: string | null }[], order: { club: string, email: string }): number | null {
  const same = (a: string | null, b: string) => a !== null && a.trim().toLowerCase() === b.trim().toLowerCase()
  return (customers.find(c => same(c.name, order.club)) ?? customers.find(c => same(c.email, order.email)))?.id ?? null
}
