import type { PriceInput } from '#shared/lib/prices'
import type { CatalogItem, CatalogPrice, Choice, CompanySettings, Customer } from '#shared/types/erp'
import type { PartyDocument } from './engine'
import type { CatalogInput, CustomerInput, SettingsInput } from './forms'
import { exec, one, rows, type Sql } from './sql'
import { type Language, languageOf } from '#shared/lib/language'

// Own company data (one row), customers and the catalog of products and services.

const SETTINGS_COLUMNS = `name, contact_name AS contactName, street, postcode, city, country, email, phone, website,
  tax_number AS taxNumber, vat_id AS vatId, iban, bic, bank_name AS bankName, small_business AS smallBusiness,
  payment_days AS paymentDays, exemption_reason AS exemptionReason, mail_from AS mailFrom,
  mail_from_invoice AS mailFromInvoice, mail_from_cancellation AS mailFromCancellation, mail_from_reminder AS mailFromReminder,
  mail_from_quote AS mailFromQuote, mail_from_order AS mailFromOrder, mail_text AS mailText,
  mail_text_invoice AS mailTextInvoice, mail_text_cancellation AS mailTextCancellation, mail_text_quote AS mailTextQuote, mail_text_order AS mailTextOrder,
  mail_text_en AS mailTextEn, mail_text_invoice_en AS mailTextInvoiceEn, mail_text_cancellation_en AS mailTextCancellationEn,
  mail_text_quote_en AS mailTextQuoteEn, mail_text_order_en AS mailTextOrderEn, exemption_reason_en AS exemptionReasonEn,
  logo IS NOT NULL AS hasLogo`

const CUSTOMER_COLUMNS = `id, kind, name, contact_name AS contactName, street, postcode, city, country, language, email,
  vat_id AS vatId, project_id AS projectId, note, archived_at IS NOT NULL AS archived`

const CATALOG_COLUMNS = `id, name, description, unit, unit_price_cents AS unitPriceCents, vat_rate AS vatRate, interval_months AS intervalMonths, archived_at IS NOT NULL AS archived`

/** TINYINT and IS NOT NULL come back as 0/1; the API answers true/false. */
function bool<T extends object>(row: T, ...keys: (keyof T)[]): T {
  for (const key of keys) (row as Record<keyof T, unknown>)[key] = Boolean(row[key])
  return row
}

export class MasterData {
  constructor(private readonly db: Sql) {}

  async settings(): Promise<CompanySettings | null> {
    const row = await one<CompanySettings>(this.db, `SELECT ${SETTINGS_COLUMNS} FROM company_settings WHERE id = 1`)
    return row === null ? null : bool(row, 'smallBusiness', 'hasLogo')
  }

  async saveSettings(s: SettingsInput, now: string): Promise<void> {
    const values = [s.name, s.contactName, s.street, s.postcode, s.city, s.country, s.email, s.phone, s.website, s.taxNumber, s.vatId,
      s.iban, s.bic, s.bankName, s.smallBusiness ? 1 : 0, s.paymentDays, s.exemptionReason, s.mailFrom,
      s.mailFromInvoice, s.mailFromCancellation, s.mailFromReminder, s.mailFromQuote, s.mailFromOrder, s.mailText,
      s.mailTextInvoice, s.mailTextCancellation, s.mailTextQuote, s.mailTextOrder,
      s.mailTextEn, s.mailTextInvoiceEn, s.mailTextCancellationEn, s.mailTextQuoteEn, s.mailTextOrderEn, s.exemptionReasonEn, now]
    await exec(this.db, `INSERT INTO company_settings (id, name, contact_name, street, postcode, city, country, email, phone, website,
      tax_number, vat_id, iban, bic, bank_name, small_business, payment_days, exemption_reason, mail_from,
      mail_from_invoice, mail_from_cancellation, mail_from_reminder, mail_from_quote, mail_from_order, mail_text,
      mail_text_invoice, mail_text_cancellation, mail_text_quote, mail_text_order,
      mail_text_en, mail_text_invoice_en, mail_text_cancellation_en, mail_text_quote_en, mail_text_order_en, exemption_reason_en, updated_at)
      VALUES (1, ${values.map(() => '?').join(', ')})
      ON DUPLICATE KEY UPDATE name = VALUES(name), contact_name = VALUES(contact_name), street = VALUES(street),
      postcode = VALUES(postcode), city = VALUES(city), country = VALUES(country), email = VALUES(email), phone = VALUES(phone),
      website = VALUES(website), tax_number = VALUES(tax_number), vat_id = VALUES(vat_id), iban = VALUES(iban), bic = VALUES(bic),
      bank_name = VALUES(bank_name), small_business = VALUES(small_business), payment_days = VALUES(payment_days),
      exemption_reason = VALUES(exemption_reason), mail_from = VALUES(mail_from),
      mail_from_invoice = VALUES(mail_from_invoice), mail_from_cancellation = VALUES(mail_from_cancellation),
      mail_from_reminder = VALUES(mail_from_reminder), mail_from_quote = VALUES(mail_from_quote), mail_from_order = VALUES(mail_from_order), mail_text = VALUES(mail_text),
      mail_text_invoice = VALUES(mail_text_invoice), mail_text_cancellation = VALUES(mail_text_cancellation),
      mail_text_quote = VALUES(mail_text_quote), mail_text_order = VALUES(mail_text_order),
      mail_text_en = VALUES(mail_text_en), mail_text_invoice_en = VALUES(mail_text_invoice_en),
      mail_text_cancellation_en = VALUES(mail_text_cancellation_en), mail_text_quote_en = VALUES(mail_text_quote_en),
      mail_text_order_en = VALUES(mail_text_order_en), exemption_reason_en = VALUES(exemption_reason_en), updated_at = VALUES(updated_at)`, values)
  }

  async logo(): Promise<{ data: Buffer, type: string } | null> {
    const row = await one<{ logo: Buffer | null, type: string | null }>(this.db, 'SELECT logo, logo_type AS type FROM company_settings WHERE id = 1')
    return row?.logo && row.type ? { data: row.logo, type: row.type } : null
  }

  /** false if the company data is not saved yet (the logo needs the row). */
  async setLogo(logo: { data: Buffer, type: string } | null, now: string): Promise<boolean> {
    const result = await exec(this.db, 'UPDATE company_settings SET logo = ?, logo_type = ?, updated_at = ? WHERE id = 1', [logo?.data ?? null, logo?.type ?? null, now])
    return result.affectedRows > 0
  }

  /** The seller as printed: company data with bank details (frozen into each invoice). */
  static seller(s: CompanySettings): PartyDocument & { iban: string, bic: string | null, bankName: string | null } {
    return {
      name: s.name, street: s.street, postcode: s.postcode, city: s.city, country: s.country, taxNumber: s.taxNumber, vatId: s.vatId,
      email: s.email, phone: s.phone, contactName: s.contactName, iban: s.iban, bic: s.bic, bankName: s.bankName,
    }
  }

  static buyer(c: Customer): PartyDocument {
    return { name: c.name, street: c.street, postcode: c.postcode, city: c.city, country: c.country, vatId: c.vatId, email: c.email, contactName: c.contactName }
  }

  async customers(includeArchived = true): Promise<Customer[]> {
    const list = await rows<Customer>(this.db, `SELECT ${CUSTOMER_COLUMNS} FROM customers ${includeArchived ? '' : 'WHERE archived_at IS NULL'} ORDER BY name, id`)
    return list.map(c => ({ ...bool(c, 'archived'), language: languageOf(c.language) }))
  }

  async customer(id: number): Promise<Customer | null> {
    const row = await one<Customer>(this.db, `SELECT ${CUSTOMER_COLUMNS} FROM customers WHERE id = ?`, [id])
    return row === null ? null : { ...bool(row, 'archived'), language: languageOf(row.language) }
  }

  /** The exemption reason printed for positions with 0 % in a language (English falls back to the German text). */
  static exemptionReason(s: CompanySettings, language: Language): string | null {
    return language === 'en' ? s.exemptionReasonEn ?? s.exemptionReason : s.exemptionReason
  }

  async customerIds(): Promise<number[]> {
    return (await rows<{ id: number }>(this.db, 'SELECT id FROM customers WHERE archived_at IS NULL')).map(r => r.id)
  }

  async addCustomer(c: CustomerInput, now: string): Promise<number> {
    const result = await exec(this.db, `INSERT INTO customers (kind, name, contact_name, street, postcode, city, country, language, email, vat_id, project_id, note, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [c.kind, c.name, c.contactName, c.street, c.postcode, c.city, c.country, c.language, c.email, c.vatId, c.projectId, c.note, now])
    return result.insertId
  }

  async updateCustomer(id: number, c: CustomerInput): Promise<void> {
    await exec(this.db, `UPDATE customers SET kind = ?, name = ?, contact_name = ?, street = ?, postcode = ?, city = ?, country = ?, language = ?,
      email = ?, vat_id = ?, project_id = ?, note = ? WHERE id = ?`, [c.kind, c.name, c.contactName, c.street, c.postcode, c.city, c.country, c.language, c.email, c.vatId, c.projectId, c.note, id])
  }

  /** Customers are archived, not deleted: invoices keep referring to them. */
  async archiveCustomer(id: number, archived: boolean, now: string): Promise<boolean> {
    return (await exec(this.db, 'UPDATE customers SET archived_at = ? WHERE id = ?', [archived ? now : null, id])).affectedRows > 0
  }

  async catalog(includeArchived = true): Promise<CatalogItem[]> {
    const list = await rows<CatalogItem>(this.db, `SELECT ${CATALOG_COLUMNS} FROM catalog_items ${includeArchived ? '' : 'WHERE archived_at IS NULL'} ORDER BY name, id`)
    return list.map(c => bool(c, 'archived'))
  }

  async catalogItem(id: number): Promise<CatalogItem | null> {
    const row = await one<CatalogItem>(this.db, `SELECT ${CATALOG_COLUMNS} FROM catalog_items WHERE id = ?`, [id])
    return row === null ? null : bool(row, 'archived')
  }

  async addCatalogItem(c: CatalogInput, now: string): Promise<number> {
    return (await exec(this.db, 'INSERT INTO catalog_items (name, description, unit, unit_price_cents, vat_rate, interval_months, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [c.name, c.description, c.unit, c.unitPriceCents, c.vatRate, c.intervalMonths, now])).insertId
  }

  async updateCatalogItem(id: number, c: CatalogInput): Promise<void> {
    await exec(this.db, 'UPDATE catalog_items SET name = ?, description = ?, unit = ?, unit_price_cents = ?, vat_rate = ?, interval_months = ? WHERE id = ?',
      [c.name, c.description, c.unit, c.unitPriceCents, c.vatRate, c.intervalMonths, id])
  }

  async archiveCatalogItem(id: number, archived: boolean, now: string): Promise<boolean> {
    return (await exec(this.db, 'UPDATE catalog_items SET archived_at = ? WHERE id = ?', [archived ? now : null, id])).affectedRows > 0
  }

  /** Price-list entries, of one article or (without id) of all; oldest start first. */
  async prices(catalogItemId?: number): Promise<CatalogPrice[]> {
    return rows<CatalogPrice>(this.db, `SELECT p.id, p.catalog_item_id AS catalogItemId, p.customer_id AS customerId, c.name AS customerName,
      p.unit_price_cents AS unitPriceCents, p.valid_from AS validFrom, p.valid_until AS validUntil, p.note
      FROM catalog_prices p LEFT JOIN customers c ON c.id = p.customer_id
      ${catalogItemId === undefined ? '' : 'WHERE p.catalog_item_id = ?'}
      ORDER BY p.catalog_item_id, p.customer_id IS NOT NULL, c.name, p.valid_from, p.id`, catalogItemId === undefined ? [] : [catalogItemId])
  }

  /** The catalog with each article's price list (for the forms that propose prices). */
  async catalogWithPrices(includeArchived = true): Promise<CatalogItem[]> {
    const [items, prices] = await Promise.all([this.catalog(includeArchived), this.prices()])
    return items.map(item => ({ ...item, prices: prices.filter(p => p.catalogItemId === item.id) }))
  }

  async addPrice(catalogItemId: number, p: PriceInput, now: string): Promise<number> {
    return (await exec(this.db, `INSERT INTO catalog_prices (catalog_item_id, customer_id, unit_price_cents, valid_from, valid_until, note, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)`, [catalogItemId, p.customerId, p.unitPriceCents, p.validFrom, p.validUntil, p.note, now])).insertId
  }

  /** false if the entry does not belong to this article (any more). */
  async updatePrice(catalogItemId: number, id: number, p: PriceInput): Promise<boolean> {
    return (await exec(this.db, `UPDATE catalog_prices SET customer_id = ?, unit_price_cents = ?, valid_from = ?, valid_until = ?, note = ?
      WHERE id = ? AND catalog_item_id = ?`, [p.customerId, p.unitPriceCents, p.validFrom, p.validUntil, p.note, id, catalogItemId])).affectedRows > 0
  }

  /** Entries only propose prices, documents keep their own, so deleting one changes no document. */
  async deletePrice(catalogItemId: number, id: number): Promise<boolean> {
    return (await exec(this.db, 'DELETE FROM catalog_prices WHERE id = ? AND catalog_item_id = ?', [id, catalogItemId])).affectedRows > 0
  }

  async projects(): Promise<Choice[]> {
    return rows<Choice>(this.db, 'SELECT id, name FROM projects ORDER BY name, id')
  }
}
