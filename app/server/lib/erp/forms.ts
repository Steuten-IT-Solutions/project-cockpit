import { parseAmount } from '#shared/lib/costs'
import type { ProjectShare } from '#shared/types/erp'
import { cleanText, CURRENCIES, CUSTOMER_KINDS, discountReasonOf, INCOMING_CATEGORIES, isEmail, isoDate, isValidIban, isVatId, MAIL_SENDERS, MAIL_TEXT_FIELDS, type MailSenderField, type MailTextField, parsePercent, parseQuantity, SUBSCRIPTION_INTERVALS, euroParts, UNITS, VAT_RATES } from '#shared/lib/erp'
import { isLanguage, type Language } from '#shared/lib/language'
import { type PaymentConditions, skontoFromForm } from '#shared/lib/paymentTerms'
import { fullName, isSalutation, type PersonName, type Salutation, splitName } from '#shared/lib/personName'
import type { PriceInput } from '#shared/lib/prices'
import { hoursFromClock } from '#shared/lib/workTime'

// Validation of the ERP's forms. Each function takes the request body and returns the
// clean values or a German message for the user. Pure, unit tested.

type Body = Record<string, unknown>

const field = (body: Body, key: string) => body[key]
const optional = (body: Body, key: string, max: number) => cleanText(field(body, key), max)

/** A numeric id field ('' or null: none); 'invalid' if it is not a positive integer. */
export function idField(value: unknown): number | null | 'invalid' {
  if (value === null || value === undefined || value === '') return null
  const n = typeof value === 'number' ? value : typeof value === 'string' && /^\d{1,10}$/.test(value) ? Number(value) : Number.NaN
  return Number.isInteger(n) && n > 0 ? n : 'invalid'
}

function country(value: unknown): string | null {
  const c = typeof value === 'string' && value.trim() !== '' ? value.trim().toUpperCase() : 'DE'
  return /^[A-Z]{2}$/.test(c) ? c : null
}

/** Street, postcode, city and country; German postcodes have five digits. */
function address(body: Body, required: boolean): { street: string | null, postcode: string | null, city: string | null, country: string | null } | string {
  const street = optional(body, 'street', 100)
  const postcode = optional(body, 'postcode', 10)
  const city = optional(body, 'city', 100)
  const c = country(field(body, 'country'))
  if (c === null) return 'Das Land muss ein Ländercode wie DE sein.'
  if (required && (street === null || postcode === null || city === null)) return 'Bitte Straße, PLZ und Ort angeben.'
  if (postcode !== null && c === 'DE' && !/^\d{5}$/.test(postcode)) return 'Eine deutsche PLZ hat fünf Ziffern.'
  return { street, postcode, city, country: c }
}

export interface CustomerInput {
  kind: string, name: string, salutation: Salutation | null, firstName: string | null, lastName: string | null
  contactName: string | null, contactSalutation: Salutation | null, contactFirstName: string | null, contactLastName: string | null, street: string, postcode: string, city: string, country: string
  language: Language, email: string | null, vatId: string | null, projectId: number | null, note: string | null
  paymentTermId: number | null
  categoryId: number | null
}

/**
 * termIds and categoryIds: the payment terms and customer categories a customer may get
 * (active ones, plus the one it already has).
 */
export function customerFromBody(body: Body, projectIds: number[], termIds: number[] = [], categoryIds: number[] = []): CustomerInput | string {
  const kind = String(field(body, 'kind') ?? '')
  if (!(kind in CUSTOMER_KINDS)) return 'Bitte wähle, ob der Kunde ein Unternehmen oder eine Privatperson ist.'
  // A private customer is a person (salutation, first and last name); a company has one name
  // and optionally a contact person. The full names are built here, so they always match.
  let name: string | null
  let person: PersonName = { salutation: null, firstName: null, lastName: null }
  let contact: PersonName = { salutation: null, firstName: null, lastName: null }
  if (kind === 'private') {
    const p = personFromBody(body, '', 'name')
    if (typeof p === 'string') return p
    if (p.lastName === null) return 'Bitte einen Nachnamen eingeben.'
    person = p
    name = fullName(p.firstName, p.lastName)
  }
  else {
    name = optional(body, 'name', 100)
    if (name === null) return 'Bitte einen Namen eingeben.'
    const p = personFromBody(body, 'contact', 'contactName')
    if (typeof p === 'string') return p
    if (p.firstName !== null && p.lastName === null) return 'Bitte auch den Nachnamen des Ansprechpartners eingeben.'
    contact = p.lastName === null ? contact : p
  }
  if (name.length > 100) return 'Vor- und Nachname zusammen dürfen höchstens 100 Zeichen lang sein.'
  const contactName = contact.lastName === null ? null : fullName(contact.firstName, contact.lastName)
  if (contactName !== null && contactName.length > 100) return 'Vor- und Nachname des Ansprechpartners dürfen zusammen höchstens 100 Zeichen lang sein.'
  const place = address(body, true)
  if (typeof place === 'string') return place
  const email = optional(body, 'email', 190)
  if (email !== null && !isEmail(email)) return 'Die E-Mail-Adresse ist ungültig.'
  const vatId = optional(body, 'vatId', 20)?.replaceAll(' ', '').toUpperCase() ?? null
  if (vatId !== null && !isVatId(vatId)) return 'Die USt-IdNr. hat nicht das Format DE123456789.'
  const projectId = idField(field(body, 'projectId'))
  if (projectId === 'invalid' || (projectId !== null && !projectIds.includes(projectId))) return 'Unbekanntes Projekt.'
  // Missing (an older form) means German; anything else must be a known language.
  const language = field(body, 'language') ?? 'de'
  if (!isLanguage(language)) return 'Bitte wähle Deutsch oder Englisch als Sprache.'
  const paymentTermId = idField(field(body, 'paymentTermId'))
  if (paymentTermId === 'invalid' || (paymentTermId !== null && !termIds.includes(paymentTermId))) return 'Unbekannte Zahlungsbedingung.'
  const categoryId = idField(field(body, 'categoryId'))
  if (categoryId === 'invalid' || (categoryId !== null && !categoryIds.includes(categoryId))) return 'Unbekannte Kundenkategorie.'
  return {
    paymentTermId, categoryId,
    kind, name, salutation: person.salutation, firstName: person.firstName, lastName: person.lastName,
    contactName, contactSalutation: contact.salutation, contactFirstName: contact.firstName, contactLastName: contact.lastName, street: place.street!, postcode: place.postcode!, city: place.city!,
    country: place.country!, language, email, vatId: kind === 'business' ? vatId : null, projectId, note: optional(body, 'note', 255),
  }
}

/**
 * Salutation, first and last name from the fields salutation/firstName/lastName (prefix '')
 * or contactSalutation/contactFirstName/contactLastName (prefix 'contact'). A caller that
 * sends neither name field but only the full name (fullKey: name or contactName, e.g. an
 * older MCP client) gets it split at the last space.
 */
function personFromBody(body: Body, prefix: '' | 'contact', fullKey: string): PersonName | string {
  const key = (k: string) => (prefix === '' ? k[0]!.toLowerCase() + k.slice(1) : prefix + k)
  const raw = field(body, key('Salutation'))
  const salutation = raw === null || raw === undefined || raw === '' ? null : isSalutation(raw) ? raw : 'invalid'
  if (salutation === 'invalid') return 'Bitte wähle als Anrede Herr, Frau oder keine.'
  if (field(body, key('FirstName')) === undefined && field(body, key('LastName')) === undefined) {
    const full = optional(body, fullKey, 100)
    return { salutation, ...(full === null ? { firstName: null, lastName: null } : splitName(full)) }
  }
  return { salutation, firstName: optional(body, key('FirstName'), 100), lastName: optional(body, key('LastName'), 100) }
}

export interface CatalogInput { name: string, description: string | null, unit: string, unitPriceCents: number, vatRate: number, intervalMonths: number | null }

export function catalogFromBody(body: Body, smallBusiness: boolean): CatalogInput | string {
  const name = optional(body, 'name', 150)
  if (name === null) return 'Bitte eine Bezeichnung eingeben.'
  const unit = String(field(body, 'unit') ?? '')
  if (!(unit in UNITS)) return 'Unbekannte Einheit.'
  const unitPriceCents = parseAmount(String(field(body, 'price') ?? ''))
  if (unitPriceCents === null) return 'Der Preis muss ein Betrag wie 49,90 sein.'
  const vatRate = Number(field(body, 'vatRate'))
  if (!(VAT_RATES as readonly number[]).includes(vatRate)) return 'Unbekannter Steuersatz.'
  if (smallBusiness && vatRate !== 0) return 'Als Kleinunternehmer darfst du keine Umsatzsteuer ausweisen (§ 19 UStG).'
  // Optional rhythm for recurring invoices; missing, empty or 0 means none.
  const interval = field(body, 'intervalMonths')
  const intervalMonths = interval === undefined || interval === null || interval === '' || Number(interval) === 0 ? null : Number(interval)
  if (intervalMonths !== null && !(intervalMonths in SUBSCRIPTION_INTERVALS)) return 'Unbekannter Rhythmus.'
  return { name, description: cleanText(field(body, 'description'), 500, true), unit, unitPriceCents, vatRate, intervalMonths }
}

/**
 * A price-list entry of an article (see shared/lib/prices.ts) for every customer, one customer
 * category or one customer; customerIds and categoryIds are the known ones.
 */
export function priceFromBody(body: Body, customerIds: number[], categoryIds: number[] = []): PriceInput | string {
  const customerId = idField(field(body, 'customerId'))
  if (customerId === 'invalid' || (customerId !== null && !customerIds.includes(customerId))) return 'Unbekannter Kunde.'
  const categoryId = idField(field(body, 'categoryId'))
  if (categoryId === 'invalid' || (categoryId !== null && !categoryIds.includes(categoryId))) return 'Unbekannte Kundenkategorie.'
  if (customerId !== null && categoryId !== null) return 'Ein Preis gilt entweder für einen Kunden oder für eine Kundenkategorie, nicht für beides.'
  const unitPriceCents = parseAmount(String(field(body, 'price') ?? ''))
  if (unitPriceCents === null) return 'Der Preis muss ein Betrag wie 49,90 sein.'
  const day = (key: string): string | null | 'invalid' => {
    const value = field(body, key)
    if (value === undefined || value === null || value === '') return null
    return isoDate(value) ?? 'invalid'
  }
  const validFrom = day('validFrom')
  if (validFrom === 'invalid') return 'Das Datum „gültig ab“ ist ungültig.'
  const validUntil = day('validUntil')
  if (validUntil === 'invalid') return 'Das Enddatum ist ungültig.'
  if (validFrom !== null && validUntil !== null && validUntil < validFrom) return 'Das Enddatum liegt vor dem Startdatum.'
  return { customerId, categoryId, unitPriceCents, validFrom, validUntil, note: optional(body, 'note', 255) }
}

/** The name of a customer category, e.g. "Privat". */
export function categoryFromBody(body: Body): { name: string } | string {
  const name = optional(body, 'name', 100)
  return name === null ? 'Bitte einen Namen eingeben, z. B. „Privat“ oder „Verein“.' : { name }
}

export interface PaymentTermInput extends PaymentConditions { name: string, isDefault: boolean }

/** A payment term (Zahlungsbedingung): name, payment period, optional Skonto. */
export function paymentTermFromBody(body: Body): PaymentTermInput | string {
  const name = optional(body, 'name', 100)
  if (name === null) return 'Bitte eine Bezeichnung eingeben, z. B. „14 Tage netto“.'
  const paymentDays = Number(field(body, 'paymentDays'))
  if (!Number.isInteger(paymentDays) || paymentDays < 0 || paymentDays > 120) return 'Das Zahlungsziel muss zwischen 0 und 120 Tagen liegen.'
  const skonto = skontoFromForm(field(body, 'skontoPercent'), field(body, 'skontoDays'), paymentDays)
  if (typeof skonto === 'string') return skonto
  return { name, paymentDays, ...skonto, isDefault: field(body, 'isDefault') === true }
}

/** Longest text of the terms (AGB); company_settings.terms_text holds 65,535 bytes. */
export const TERMS_LENGTH = 15_000

export interface SettingsInput extends Record<MailSenderField | MailTextField, string | null> {
  name: string, ownerName: string | null, contactName: string | null, street: string, postcode: string, city: string, country: string
  email: string | null, phone: string | null, website: string | null, taxNumber: string | null, vatId: string | null
  iban: string, bic: string | null, bankName: string | null, smallBusiness: boolean, paymentDays: number
  exemptionReason: string | null, exemptionReasonEn: string | null, mailFrom: string | null, termsText: string | null
}

/** "Name <address>" or a bare address. */
function isSender(value: string): boolean {
  return isEmail(/<([^>]+)>$/.exec(value)?.[1] ?? value)
}

export function settingsFromBody(body: Body): SettingsInput | string {
  const name = optional(body, 'name', 100)
  if (name === null) return 'Bitte den Namen deines Unternehmens eingeben.'
  const place = address(body, true)
  if (typeof place === 'string') return place
  const email = optional(body, 'email', 190)
  if (email !== null && !isEmail(email)) return 'Die E-Mail-Adresse ist ungültig.'
  const taxNumber = optional(body, 'taxNumber', 30)
  const vatId = optional(body, 'vatId', 20)?.replaceAll(' ', '').toUpperCase() ?? null
  if (vatId !== null && !isVatId(vatId)) return 'Die USt-IdNr. hat nicht das Format DE123456789.'
  if (taxNumber === null && vatId === null) return 'Auf jeder Rechnung muss die Steuernummer oder die USt-IdNr. stehen (§ 14 Abs. 4 UStG).'
  const iban = (optional(body, 'iban', 50) ?? '').replaceAll(' ', '').toUpperCase()
  if (!isValidIban(iban)) return 'Die IBAN ist ungültig.'
  const bic = optional(body, 'bic', 11)?.replaceAll(' ', '').toUpperCase() ?? null
  if (bic !== null && !/^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(bic)) return 'Die BIC ist ungültig.'
  const paymentDays = Number(field(body, 'paymentDays'))
  if (!Number.isInteger(paymentDays) || paymentDays < 0 || paymentDays > 120) return 'Das Zahlungsziel muss zwischen 0 und 120 Tagen liegen.'
  const mailFrom = optional(body, 'mailFrom', 190)
  if (mailFrom !== null && !isSender(mailFrom)) return 'Der Absender muss eine E-Mail-Adresse sein, z. B. Steuten IT Solutions <rechnung@steuten-it-solutions.de>.'
  const senders = {} as Record<MailSenderField, string | null>
  for (const { field: key, label } of MAIL_SENDERS) {
    const value = optional(body, key, 190)
    if (value !== null && !isSender(value)) return `Der Absender für ${label} muss eine E-Mail-Adresse sein, z. B. Steuten IT Solutions <rechnung@steuten-it-solutions.de>.`
    senders[key] = value
  }
  return {
    name, ownerName: optional(body, 'ownerName', 100), contactName: optional(body, 'contactName', 100), street: place.street!, postcode: place.postcode!, city: place.city!, country: place.country!,
    email, phone: optional(body, 'phone', 50), website: optional(body, 'website', 190), taxNumber, vatId, iban, bic,
    bankName: optional(body, 'bankName', 100), smallBusiness: field(body, 'smallBusiness') === true, paymentDays,
    exemptionReason: optional(body, 'exemptionReason', 255), exemptionReasonEn: optional(body, 'exemptionReasonEn', 255), mailFrom, ...senders,
    termsText: cleanText(field(body, 'termsText'), TERMS_LENGTH, true),
    ...Object.fromEntries(MAIL_TEXT_FIELDS.map(key => [key, cleanText(field(body, key), 2000, true)])) as Record<MailTextField, string | null>,
  }
}

export interface SupplierInput {
  name: string, vatId: string | null, taxNumber: string | null, iban: string | null, email: string | null
  street: string | null, postcode: string | null, city: string | null, country: string | null, note: string | null
}

export function supplierFromBody(body: Body): SupplierInput | string {
  const name = optional(body, 'name', 100)
  if (name === null) return 'Bitte den Namen des Lieferanten eingeben.'
  const place = address(body, false)
  if (typeof place === 'string') return place
  const iban = optional(body, 'iban', 50)?.replaceAll(' ', '').toUpperCase() ?? null
  if (iban !== null && !isValidIban(iban)) return 'Die IBAN ist ungültig.'
  const email = optional(body, 'email', 190)
  if (email !== null && !isEmail(email)) return 'Die E-Mail-Adresse ist ungültig.'
  const vatId = optional(body, 'vatId', 20)?.replaceAll(' ', '').toUpperCase() ?? null
  if (vatId !== null && !isVatId(vatId)) return 'Die USt-IdNr. hat nicht das Format DE123456789.'
  return { name, vatId, taxNumber: optional(body, 'taxNumber', 30), iban, email, ...place, note: optional(body, 'note', 255) }
}

/** Length of incoming_invoices.description. */
export const DESCRIPTION_LENGTH = 200

export interface IncomingInput {
  number: string, description: string | null, issueDate: string, dueDate: string | null, netCents: number, taxCents: number, grossCents: number
  category: string, projects: ProjectShare[], iban: string | null, note: string | null
  /** 'credit' for a credit note or refund of the supplier, optionally for the incoming invoice relatedId. */
  kind: 'invoice' | 'credit', relatedId: number | null
  /** The invoice's currency; for another one than EUR the amounts above are the euros entered for it, or 0 while they are unknown. */
  currency: string, originalNetCents: number | null, originalTaxCents: number | null, exchangeRate: number | null
}

/**
 * The projects an incoming invoice is split across: "projects" as a list (or its JSON
 * text, from a multipart form) of { projectId, share } with the share in percent, or
 * the older single "projectId". One project takes 100 %; several must add up to 100 %.
 */
export function projectSharesFromBody(body: Body, projectIds: number[]): ProjectShare[] | string {
  let list: unknown = field(body, 'projects')
  if (typeof list === 'string') {
    try {
      list = JSON.parse(list)
    }
    catch {
      return 'Die Projektzuordnung ist ungültig.'
    }
  }
  if (list === undefined || list === null) list = [{ projectId: field(body, 'projectId'), share: '' }]
  if (!Array.isArray(list) || list.length > 20) return 'Die Projektzuordnung ist ungültig.'
  const rows: { projectId: number, share: unknown }[] = []
  for (const item of list as unknown[]) {
    const entry = typeof item === 'object' && item !== null ? item as Record<string, unknown> : {}
    const projectId = idField(entry.projectId)
    if (projectId === null) continue
    if (projectId === 'invalid' || !projectIds.includes(projectId)) return 'Unbekanntes Projekt.'
    if (rows.some(r => r.projectId === projectId)) return 'Jedes Projekt darf nur einmal vorkommen.'
    rows.push({ projectId, share: entry.share })
  }
  if (rows.length === 1) return [{ projectId: rows[0]!.projectId, shareBp: 10000 }]
  const shares: ProjectShare[] = []
  for (const r of rows) {
    const shareBp = parsePercent(String(r.share ?? ''))
    if (shareBp === null || shareBp === 0) return 'Bitte für jedes Projekt einen Anteil in Prozent eintragen, z. B. 50 oder 33,33.'
    shares.push({ projectId: r.projectId, shareBp })
  }
  if (shares.length > 0 && shares.reduce((a, b) => a + b.shareBp, 0) !== 10000) return 'Die Anteile der Projekte müssen zusammen 100 % ergeben.'
  return shares
}

/** The editable fields of an incoming invoice; amounts as German text, gross = net + tax. */
export function incomingFromBody(body: Body, projectIds: number[]): IncomingInput | string {
  const kind = field(body, 'kind') === 'credit' ? 'credit' : 'invoice'
  const number = optional(body, 'number', 60)
  if (number === null) return kind === 'credit' ? 'Bitte die Nummer der Gutschrift eingeben.' : 'Bitte die Rechnungsnummer des Lieferanten eingeben.'
  const issueDate = isoDate(field(body, 'issueDate'))
  if (issueDate === null) return kind === 'credit' ? 'Bitte das Datum der Gutschrift angeben.' : 'Bitte das Rechnungsdatum angeben.'
  const due = field(body, 'dueDate')
  const dueDate = due === '' || due === null || due === undefined ? null : isoDate(due)
  if (dueDate === null && due !== '' && due !== null && due !== undefined) return 'Das Fälligkeitsdatum ist ungültig.'
  const netCents = parseAmount(String(field(body, 'net') ?? ''))
  const taxCents = parseAmount(String(field(body, 'tax') ?? '0') || '0')
  if (netCents === null || taxCents === null) return 'Netto und Steuer müssen Beträge wie 49,90 sein.'
  // An invoice in another currency: net and tax are typed as printed on it, and the euro
  // total ("euroGross", e.g. from the bank statement) is what goes into the books.
  const currency = String(field(body, 'currency') ?? 'EUR') || 'EUR'
  if (!(currency in CURRENCIES)) return 'Unbekannte Währung.'
  let amounts = { netCents, taxCents }
  let exchangeRate: number | null = null
  if (currency !== 'EUR') {
    const euroText = String(field(body, 'euroGross') ?? '').trim()
    // Left empty: not debited yet, so the euros are unknown (euroPending in shared/lib/erp.ts).
    // They are filled in when the invoice is marked as paid or assigned to a bank booking.
    const euroGross = euroText === '' ? null : parseAmount(euroText)
    if (euroText !== '' && (euroGross === null || euroGross === 0)) return 'Der Betrag in Euro muss ein Betrag wie 20,37 sein. Ist er noch nicht bekannt, lass das Feld leer.'
    amounts = euroGross === null ? { netCents: 0, taxCents: 0 } : euroParts(euroGross, netCents, taxCents)
    // The rate this means, units of the currency per euro (as banks and the ECB quote it); for reference only.
    exchangeRate = euroGross === null ? null : Number(((netCents + taxCents) / euroGross).toFixed(6))
  }
  const category = String(field(body, 'category') ?? '')
  if (!(category in INCOMING_CATEGORIES)) return 'Bitte eine Kategorie wählen.'
  const related = idField(field(body, 'relatedId'))
  if (related === 'invalid') return 'Unbekannte Rechnung für die Gutschrift.'
  const projects = projectSharesFromBody(body, projectIds)
  if (typeof projects === 'string') return projects
  const iban = optional(body, 'iban', 50)?.replaceAll(' ', '').toUpperCase() ?? null
  if (iban !== null && !isValidIban(iban)) return 'Die IBAN ist ungültig.'
  return {
    number, description: cleanText(field(body, 'description'), DESCRIPTION_LENGTH, false), issueDate, dueDate, netCents: amounts.netCents, taxCents: amounts.taxCents, grossCents: amounts.netCents + amounts.taxCents, category, projects, iban,
    note: cleanText(field(body, 'note'), 500, true), currency, exchangeRate, kind, relatedId: kind === 'credit' ? related : null,
    originalNetCents: currency === 'EUR' ? null : netCents, originalTaxCents: currency === 'EUR' ? null : taxCents,
  }
}

/** [{ id, description }] for "Was wurde gekauft" of several incoming invoices; empty ones are left out. */
export function descriptionsFromBody(value: unknown): { id: number, description: string }[] | string {
  if (!Array.isArray(value) || value.length === 0 || value.length > 200) return 'Bitte mindestens eine Rechnung angeben.'
  const list: { id: number, description: string }[] = []
  for (const item of value as unknown[]) {
    const entry = typeof item === 'object' && item !== null ? item as Record<string, unknown> : {}
    if (!Number.isInteger(entry.id) || (entry.id as number) < 1) return 'Unbekannte Rechnung.'
    const description = cleanText(entry.description, DESCRIPTION_LENGTH, false)
    if (description !== null) list.push({ id: entry.id as number, description })
  }
  return list.length === 0 ? 'Bitte bei mindestens einer Rechnung eintragen, was gekauft wurde.' : list
}

export interface TimeInput {
  workDate: string, customerId: number, projectId: number | null, orderId: number | null
  /** The article (catalog item) the work is billed as, or null. */
  articleId: number | null
  /** What was done; may be empty when an article names the position. */
  description: string
  /** "HH:MM" for hours worked from start to end, else null (flat services, older entries). */
  startTime: string | null, endTime: string | null
  quantityMilli: number, unit: string, unitPriceCents: number, vatRate: number
  /** Discount in hundredths of a percent (1000 = 10 %), 0 = none. */
  discountBp: number
  /** Why the discount is given, carried to the invoice position; null without a discount. */
  discountReason: string | null
}

export function timeFromBody(body: Body, known: { customers: number[], projects: number[], orders: number[], articles: number[] }, smallBusiness: boolean): TimeInput | string {
  const workDate = isoDate(field(body, 'workDate'))
  if (workDate === null) return 'Bitte das Datum angeben.'
  const customerId = idField(field(body, 'customerId'))
  if (customerId === null || customerId === 'invalid' || !known.customers.includes(customerId)) return 'Bitte einen Kunden wählen.'
  const projectId = idField(field(body, 'projectId'))
  if (projectId === 'invalid' || (projectId !== null && !known.projects.includes(projectId))) return 'Unbekanntes Projekt.'
  const orderId = idField(field(body, 'orderId'))
  if (orderId === 'invalid' || (orderId !== null && !known.orders.includes(orderId))) return 'Unbekannter Auftrag.'
  const articleId = idField(field(body, 'articleId'))
  if (articleId === 'invalid' || (articleId !== null && !known.articles.includes(articleId))) return 'Unbekannter Artikel.'
  // Without an article the text's first line becomes the invoice position, so it is needed.
  const description = cleanText(field(body, 'description'), 500, true)
  if (description === null && articleId === null) return 'Bitte beschreiben, was du gemacht hast, oder einen Artikel wählen.'
  const unit = String(field(body, 'unit') ?? '')
  if (!(unit in UNITS)) return 'Unbekannte Einheit.'
  const clock = timeClockFromBody(body, unit)
  if (typeof clock === 'string') return clock
  const quantityMilli = clock?.quantityMilli ?? parseQuantity(String(field(body, 'quantity') ?? ''))
  if (quantityMilli === null) {
    return unit === 'HUR' && String(field(body, 'quantity') ?? '').trim() === ''
      ? 'Bitte Beginn und Ende angeben.'
      : 'Die Menge muss eine positive Zahl mit höchstens drei Nachkommastellen sein, z. B. 1,5.'
  }
  const unitPriceCents = parseAmount(String(field(body, 'price') ?? ''))
  if (unitPriceCents === null) return 'Der Preis muss ein Betrag wie 90,00 sein.'
  const vatRate = Number(field(body, 'vatRate'))
  if (!(VAT_RATES as readonly number[]).includes(vatRate)) return 'Unbekannter Steuersatz.'
  if (smallBusiness && vatRate !== 0) return 'Als Kleinunternehmer darfst du keine Umsatzsteuer ausweisen (§ 19 UStG).'
  const discountBp = parsePercent(String(field(body, 'discount') ?? ''))
  if (discountBp === null) return 'Der Rabatt muss ein Prozentsatz zwischen 0 und 100 sein, z. B. 10 oder 12,5.'
  return { workDate, customerId, projectId, orderId, articleId, description: description ?? '', startTime: clock?.startTime ?? null, endTime: clock?.endTime ?? null, quantityMilli, unit, unitPriceCents, vatRate, discountBp,
    discountReason: discountReasonOf(field(body, 'discountReason'), discountBp) }
}

/**
 * Hours from start and end (shared/lib/workTime.ts): the quantity is the worked time
 * rounded up to full quarter hours, computed here so it always matches the two times.
 * null if neither time is given (a flat service, or an older entry with a typed quantity).
 */
function timeClockFromBody(body: Body, unit: string): { startTime: string, endTime: string, quantityMilli: number } | string | null {
  const start = String(field(body, 'startTime') ?? '').trim()
  const end = String(field(body, 'endTime') ?? '').trim()
  if (unit !== 'HUR' || (start === '' && end === '')) return null
  if (start === '' || end === '') return 'Bitte Beginn und Ende angeben.'
  const hours = hoursFromClock(start, end)
  if (typeof hours === 'string') return hours
  return { startTime: hours.startTime, endTime: hours.endTime, quantityMilli: hours.quantityMilli }
}

export interface SubscriptionInput {
  customerId: number, projectId: number | null, name: string, intervalMonths: number, nextDate: string
  endDate: string | null, note: string | null, active: boolean, maintenance: boolean, renews: boolean
  /** Free maintenance without end: never invoiced (see shared/lib/maintenance.ts). */
  free: boolean
}

export function subscriptionFromBody(body: Body, known: { customers: number[], projects: number[] }): SubscriptionInput | string {
  const customerId = idField(field(body, 'customerId'))
  if (customerId === null || customerId === 'invalid' || !known.customers.includes(customerId)) return 'Bitte einen Kunden wählen.'
  const projectId = idField(field(body, 'projectId'))
  if (projectId === 'invalid' || (projectId !== null && !known.projects.includes(projectId))) return 'Unbekanntes Projekt.'
  const name = optional(body, 'name', 100)
  if (name === null) return 'Bitte einen Namen eingeben, z. B. Wartungsvertrag.'
  const intervalMonths = Number(field(body, 'intervalMonths'))
  if (!(intervalMonths in SUBSCRIPTION_INTERVALS)) return 'Unbekanntes Intervall.'
  const nextDate = isoDate(field(body, 'nextDate'))
  if (nextDate === null) return 'Bitte das Datum der nächsten Rechnung angeben.'
  const end = field(body, 'endDate')
  const endDate = end === '' || end === null || end === undefined ? null : isoDate(end)
  if (endDate === null && end !== '' && end !== null && end !== undefined) return 'Das Enddatum ist ungültig.'
  if (endDate !== null && endDate < nextDate) return 'Das Enddatum liegt vor der nächsten Rechnung.'
  // A maintenance contract names the company app through its project (the app's repository) or, for a
  // company without one, through its update key, which is created after the contract.
  const maintenance = field(body, 'maintenance') === true
  // "Free" only exists for maintenance: a plain recurring invoice that never invoices is no use.
  const free = maintenance && field(body, 'free') === true
  return {
    customerId, projectId, name, intervalMonths, nextDate, endDate, note: cleanText(field(body, 'note'), 2000, true), active: field(body, 'active') !== false,
    maintenance, renews: field(body, 'renews') !== false, free,
  }
}

/** Common fields of invoice drafts, quotes and orders. */
export interface DocumentHead { customerId: number, projectId: number | null, note: string | null }

export function headFromBody(body: Body, known: { customers: number[], projects: number[] }): DocumentHead | string {
  const customerId = idField(field(body, 'customerId'))
  if (customerId === null || customerId === 'invalid' || !known.customers.includes(customerId)) return 'Bitte einen Kunden wählen.'
  const projectId = idField(field(body, 'projectId'))
  if (projectId === 'invalid' || (projectId !== null && !known.projects.includes(projectId))) return 'Unbekanntes Projekt.'
  return { customerId, projectId, note: cleanText(field(body, 'note'), 2000, true) }
}
