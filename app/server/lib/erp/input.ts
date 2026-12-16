import type { Pool } from 'mysql2/promise'
import { isoDate, linesFromForm } from '#shared/lib/erp'
import { skontoFromForm } from '#shared/lib/paymentTerms'
import { customerFromBody, type CustomerInput, headFromBody, timeFromBody, type TimeInput } from './forms'
import type { DraftInput } from './invoices'
import type { MasterData } from './masterData'
import type { SalesInput, SalesKind } from './sales'
import { TimeRepository } from './timeEntries'

// The documents a user can create, checked against the stored master data (known customers,
// projects, orders and the tax rule of the settings). Used by the ERP's routes and by the
// MCP server's draft tools, so both accept exactly the same input. Each function returns the
// clean values or a German message for the user.

type Body = Record<string, unknown>

/** An invoice draft. */
export async function draftInput(master: MasterData, body: Body): Promise<DraftInput | string> {
  const [settings, customers, projects] = await Promise.all([master.settings(), master.customerIds(), master.projects()])
  const head = headFromBody(body, { customers, projects: projects.map(p => p.id) })
  if (typeof head === 'string') return head
  const deliveryDate = isoDate(body.deliveryDate)
  if (deliveryDate === null) return 'Bitte das Leistungsdatum angeben (§ 14 Abs. 4 Nr. 6 UStG).'
  const lines = linesFromForm(body.lines, settings?.smallBusiness ?? true)
  if (typeof lines === 'string') return lines
  // Without a payment period the customer's payment term decides (with its Skonto); with one,
  // the Skonto fields of the form (empty: none).
  if (body.paymentDays === undefined || body.paymentDays === null || body.paymentDays === '') {
    return { ...head, deliveryDate, ...await master.conditionsFor(head.customerId), lines }
  }
  const paymentDays = Number(body.paymentDays)
  if (!Number.isInteger(paymentDays) || paymentDays < 0 || paymentDays > 120) return 'Das Zahlungsziel muss zwischen 0 und 120 Tagen liegen.'
  const skonto = skontoFromForm(body.skontoPercent, body.skontoDays, paymentDays)
  if (typeof skonto === 'string') return skonto
  return { ...head, deliveryDate, paymentDays, ...skonto, lines }
}

/** A quote or an order (body.kind 'order'; anything else is a quote). */
export async function salesInput(master: MasterData, body: Body): Promise<(SalesInput & { kind: SalesKind }) | string> {
  const [settings, customers, projects] = await Promise.all([master.settings(), master.customerIds(), master.projects()])
  const kind = body.kind === 'order' ? 'order' : 'quote'
  const head = headFromBody(body, { customers, projects: projects.map(p => p.id) })
  if (typeof head === 'string') return head
  // Both dates are optional; a given one must be valid.
  const empty = (value: unknown) => value === '' || value === null || value === undefined
  const validUntil = empty(body.validUntil) ? null : isoDate(body.validUntil)
  if (!empty(body.validUntil) && validUntil === null) return 'Das Datum „gültig bis“ ist ungültig.'
  const deliveryDate = empty(body.deliveryDate) ? null : isoDate(body.deliveryDate)
  if (!empty(body.deliveryDate) && deliveryDate === null) return 'Das Leistungsdatum ist ungültig.'
  const lines = linesFromForm(body.lines, settings?.smallBusiness ?? true)
  if (typeof lines === 'string') return lines
  return { kind, ...head, validUntil, deliveryDate, lines }
}

/** A time entry. */
export async function timeInput(master: MasterData, pool: Pool, body: Body): Promise<TimeInput | string> {
  const [settings, customers, projects, orders, articles] = await Promise.all([master.settings(), master.customerIds(), master.projects(), new TimeRepository(pool).orders(), master.catalog()])
  return timeFromBody(body, { customers, projects: projects.map(p => p.id), orders: orders.map(o => o.id), articles: articles.map(a => a.id) }, settings?.smallBusiness ?? true)
}

/** A new customer. */
export async function customerInput(master: MasterData, body: Body): Promise<CustomerInput | string> {
  const [projects, terms, categories] = await Promise.all([master.projects(), master.paymentTerms(false), master.categories(false)])
  return customerFromBody(body, projects.map(p => p.id), terms.map(t => t.id), categories.map(c => c.id))
}
