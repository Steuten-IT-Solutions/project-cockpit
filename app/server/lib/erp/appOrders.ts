import type { Pool } from 'mysql2/promise'
import type { AppOffer, AppOrder, AppOrderInput } from '#shared/lib/appOrders'
import { addMonths, type Line } from '#shared/lib/erp'
import { fullName } from '#shared/lib/personName'
import type { CatalogItem } from '#shared/types/erp'
import { InvoiceError, InvoiceRepository } from './invoices'
import { MasterData } from './masterData'
import { exec, one, rows, transaction } from './sql'
import { SubscriptionRepository } from './subscriptions'

// Orders of the club app and the club website from our website (page "Bestellungen"). Accepting one creates what the
// ERP needs in a single transaction: the customer (or an existing one), the invoice draft for
// the introduction and the maintenance contract, whose first invoice is due after the first
// year, which the introduction includes. Nothing is sent: the draft is checked and finalized by hand.

const COLUMNS = `id, status, language, offer, club, first_name AS firstName, last_name AS lastName, position, email, phone, street, postcode, city, platform,
  maintenance_months AS maintenanceMonths, setup_cents AS setupCents, maintenance_cents AS maintenanceCents, main_color AS mainColor, accent_color AS accentColor,
  logo_type AS logoType, terms_version AS termsVersion, note,
  customer_id AS customerId, invoice_id AS invoiceId, subscription_id AS subscriptionId, created_at AS createdAt, decided_at AS decidedAt`

const CONTRACT_NAMES: Record<AppOffer, string> = { app: 'Wartung Vereins-App', website: 'Wartung Vereins-Webseite', both: 'Wartung App und Webseite' }

export interface AcceptInput {
  /** An existing customer, or null to create the club as a new one. */
  customerId: number | null
  setupArticleId: number
  maintenanceArticleId: number
}

export class AppOrderRepository {
  constructor(private readonly pool: Pool) {}

  /** Open orders first, then the newest. */
  list(): Promise<AppOrder[]> {
    return rows<AppOrder>(this.pool, `SELECT ${COLUMNS} FROM app_orders ORDER BY status = 'open' DESC, id DESC`)
  }

  async openCount(): Promise<number> {
    return Number((await one<{ n: number }>(this.pool, 'SELECT COUNT(*) AS n FROM app_orders WHERE status = \'open\''))?.n ?? 0)
  }

  async logo(id: number): Promise<{ data: Buffer, type: string } | null> {
    return one<{ data: Buffer, type: string }>(this.pool, 'SELECT logo AS data, logo_type AS type FROM app_orders WHERE id = ? AND logo IS NOT NULL', [id])
  }

  async create(o: AppOrderInput, logo: { data: Buffer, type: string } | null, now: string): Promise<number> {
    return (await exec(this.pool, `INSERT INTO app_orders (language, offer, club, first_name, last_name, position, email, phone, street, postcode, city, platform,
      maintenance_months, setup_cents, maintenance_cents, main_color, accent_color, logo, logo_type, terms_version, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [o.language, o.offer, o.club, o.firstName, o.lastName, o.position, o.email, o.phone, o.street, o.postcode, o.city, o.platform,
      o.maintenanceMonths, o.setupCents, o.maintenanceCents, o.mainColor, o.accentColor, logo?.data ?? null, logo?.type ?? null, o.termsVersion, o.note, now])).insertId
  }

  async accept(id: number, input: AcceptInput, today: string, now: string): Promise<{ customerId: number, invoiceId: number, subscriptionId: number }> {
    return transaction(this.pool, async (db) => {
      // The lock makes a double click wait and then find the order already accepted.
      const order = await one<AppOrder>(db, `SELECT ${COLUMNS} FROM app_orders WHERE id = ? FOR UPDATE`, [id])
      if (order?.status !== 'open') throw new InvoiceError('Die Bestellung ist nicht mehr offen.')
      const master = new MasterData(db)
      const setup = await master.catalogItem(input.setupArticleId)
      const maintenance = await master.catalogItem(input.maintenanceArticleId)
      if (setup === null || setup.archived) throw new InvoiceError('Bitte den Artikel für die Einführung wählen.')
      if (maintenance === null || maintenance.archived) throw new InvoiceError('Bitte den Artikel für die Wartung wählen.')

      let customerId = input.customerId
      if (customerId === null) {
        const category = (await master.categories()).find(c => !c.archived && c.name.trim().toLowerCase() === 'verein')
        customerId = await master.addCustomer({
          kind: 'business', name: order.club, salutation: null, firstName: null, lastName: null,
          contactName: fullName(order.firstName, order.lastName), contactSalutation: null, contactFirstName: order.firstName, contactLastName: order.lastName,
          street: order.street, postcode: order.postcode, city: order.city, country: 'DE', language: order.language, email: order.email,
          vatId: null, projectId: null, note: [order.position, order.phone === null ? '' : `Tel. ${order.phone}`].filter(t => t !== '').join(', '),
          paymentTermId: null, categoryId: category?.id ?? null,
        }, now)
      }
      else if (!(await master.customerIds()).includes(customerId)) throw new InvoiceError('Den Kunden gibt es nicht mehr.')

      const invoiceId = await new InvoiceRepository(this.pool).createDraft({
        customerId, projectId: null, deliveryDate: today, ...await master.conditionsFor(customerId), note: null,
        lines: [line(setup, order.setupCents)], source: { type: 'app_order', id },
      }, now, db)
      // Also without maintenance after the first year: the contract then does not renew, so the app
      // gets updates for that year, shows when maintenance ends, and no invoice is ever created. Its
      // line (at the article's price) only counts if renewing is switched on later.
      // Without a project yet: the club's repository only exists once the app has been set up.
      const subscriptionId = await new SubscriptionRepository(this.pool).save(null, {
        customerId, projectId: null, name: `${CONTRACT_NAMES[order.offer]} ${order.club}`.slice(0, 100), intervalMonths: order.maintenanceMonths ?? 12,
        nextDate: addMonths(today, 12), endDate: null, note: null, active: true, maintenance: true, renews: order.maintenanceMonths !== null, free: false,
      }, [line(maintenance, order.maintenanceMonths === null ? maintenance.unitPriceCents : order.maintenanceCents)], now, db)
      await exec(db, 'UPDATE app_orders SET status = \'accepted\', customer_id = ?, invoice_id = ?, subscription_id = ?, decided_at = ? WHERE id = ?', [customerId, invoiceId, subscriptionId, now, id])
      return { customerId, invoiceId, subscriptionId }
    })
  }

  /**
   * Rejects an open order and tells the club with `tell`. Both or nothing: if the mail fails, the
   * order stays open. The lock makes a double click wait and then find the order already rejected.
   */
  async reject(id: number, now: string, tell: (order: AppOrder) => Promise<void>): Promise<void> {
    await transaction(this.pool, async (db) => {
      const order = await one<AppOrder>(db, `SELECT ${COLUMNS} FROM app_orders WHERE id = ? FOR UPDATE`, [id])
      if (order?.status !== 'open') throw new InvoiceError('Die Bestellung ist nicht mehr offen.')
      await exec(db, 'UPDATE app_orders SET status = \'rejected\', decided_at = ? WHERE id = ?', [now, id])
      await tell(order)
    })
  }

  /** Only rejected orders (e.g. spam): they hold personal data nobody needs any more. */
  async delete(id: number): Promise<boolean> {
    return (await exec(this.pool, 'DELETE FROM app_orders WHERE id = ? AND status = \'rejected\'', [id])).affectedRows > 0
  }
}

/** One line for an article at the price that was agreed with the order. */
function line(article: CatalogItem, cents: number): Line {
  return { name: article.name, description: article.description, quantityMilli: 1000, unit: article.unit, unitPriceCents: cents, vatRate: article.vatRate, discountBp: 0, discountReason: null }
}
