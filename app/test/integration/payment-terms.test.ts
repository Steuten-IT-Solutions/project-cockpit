import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { InvoiceDetail } from '../../shared/types/erp'
import { type Client, loggedIn } from './client'
import { accessToken, callTool } from './mcp-tools'
import { resetDatabase, sql, startServer, stopServer } from './setup'

// Payment terms with Skonto: the terms page, the customer's term, what new invoices copy,
// the printed and written Skonto, and payments with Skonto deducted.

const LINE = { name: 'Einführung', quantity: '1', unit: 'LS', price: '600,00', vatRate: 0 }

describe('payment terms and Skonto', () => {
  let client: Client
  let customerId = 0
  let plainId = 0
  let skontoTermId = 0
  const send = async (method: string, path: string, body?: unknown) => {
    const response = await client.request(path, { method, body: body === undefined ? undefined : JSON.stringify(body) })
    return { status: response.status, json: await response.json() as Record<string, unknown> }
  }

  beforeAll(async () => {
    await resetDatabase()
    await startServer()
    client = await loggedIn()
    await send('PUT', '/api/erp/settings', {
      name: 'Steuten IT Solutions', street: 'Musterweg 1', postcode: '48143', city: 'Münster', country: 'DE', email: 'info@example.org',
      vatId: 'DE463748776', iban: 'DE89 3704 0044 0532 0130 00', smallBusiness: true, paymentDays: 21,
    })
  }, 60000)
  afterAll(stopServer)

  it('keeps terms with one default', async () => {
    // Without any term the settings' period applies.
    expect((await send('GET', '/api/erp/payment-terms')).json).toMatchObject({ terms: [], settingsDays: 21 })
    const first = await send('POST', '/api/erp/payment-terms', { name: '14 Tage netto', paymentDays: 14, isDefault: true })
    expect(first.status).toBe(200)
    const second = await send('POST', '/api/erp/payment-terms', { name: '2 % Skonto', paymentDays: 30, skontoPercent: '2', skontoDays: '7', isDefault: false })
    skontoTermId = second.json.id as number
    expect((await send('POST', '/api/erp/payment-terms', { name: 'Zu lang', paymentDays: 7, skontoPercent: '2', skontoDays: '10' })).json.statusMessage)
      .toBe('Die Skontofrist darf nicht länger als das Zahlungsziel sein.')
    // Making the second the default takes the mark from the first.
    expect((await send('PUT', `/api/erp/payment-terms/${skontoTermId}`, { name: '2 % Skonto', paymentDays: 30, skontoPercent: '2', skontoDays: '7', isDefault: true })).status).toBe(200)
    const defaults = await sql('SELECT id FROM payment_terms WHERE is_default = 1') as { id: number }[]
    expect(defaults).toEqual([{ id: skontoTermId }])
    expect((await send('PUT', `/api/erp/payment-terms/${first.json.id as number}`, { name: '14 Tage netto', paymentDays: 14, isDefault: true })).status).toBe(200)
  })

  it('gives a customer its own term and copies it into new invoices', async () => {
    customerId = (await send('POST', '/api/erp/customers', { kind: 'business', name: 'Verein e. V.', street: 'Weg 2', postcode: '10115', city: 'Berlin', paymentTermId: skontoTermId })).json.id as number
    plainId = (await send('POST', '/api/erp/customers', { kind: 'business', name: 'Andere AG', street: 'Weg 3', postcode: '10115', city: 'Berlin' })).json.id as number
    expect((await send('POST', '/api/erp/customers', { kind: 'business', name: 'X', street: 'W', postcode: '10115', city: 'B', paymentTermId: 999 })).json.statusMessage).toBe('Unbekannte Zahlungsbedingung.')

    // Without a payment period the draft takes the customer's term, with its Skonto.
    const own = await send('POST', '/api/erp/invoices', { customerId, deliveryDate: '2026-12-01', lines: [LINE] })
    const [row] = await sql('SELECT payment_days AS days, skonto_bp AS bp, skonto_days AS skontoDays FROM invoices WHERE id = ?', [own.json.id]) as Record<string, unknown>[]
    expect(row).toEqual({ days: 30, bp: 200, skontoDays: 7 })
    // A customer without its own term gets the default.
    const plain = await send('POST', '/api/erp/invoices', { customerId: plainId, deliveryDate: '2026-12-01', lines: [LINE] })
    const [plainRow] = await sql('SELECT payment_days AS days, skonto_bp AS bp FROM invoices WHERE id = ?', [plain.json.id]) as Record<string, unknown>[]
    expect(plainRow).toEqual({ days: 14, bp: null })
    // The form sends its fields; an empty Skonto removes it.
    expect((await send('PUT', `/api/erp/invoices/${own.json.id as number}`, { customerId, deliveryDate: '2026-12-01', paymentDays: 30, skontoPercent: '3', skontoDays: '10', lines: [LINE] })).status).toBe(200)
    const [changed] = await sql('SELECT skonto_bp AS bp, skonto_days AS skontoDays FROM invoices WHERE id = ?', [own.json.id]) as Record<string, unknown>[]
    expect(changed).toEqual({ bp: 300, skontoDays: 10 })

    // Claude's drafts follow the same rule.
    const [user] = await sql("SELECT id FROM users WHERE username = 'christian'") as { id: number }[]
    const writer = await accessToken(user!.id, 'erp:read erp:draft')
    const viaMcp = (await callTool(writer, 'create_invoice_draft', { customerId, deliveryDate: '2026-12-01', lines: [{ name: 'Wartung', quantity: 1, unit: 'LS', price: 100, vatRate: 0 }] })).structuredContent!
    const [mcpRow] = await sql('SELECT payment_days AS days, skonto_bp AS bp FROM invoices WHERE id = ?', [viaMcp.id]) as Record<string, unknown>[]
    expect(mcpRow).toEqual({ days: 30, bp: 200 })
  })

  it('prints the Skonto and accepts a payment with Skonto deducted', async () => {
    const draft = await send('POST', '/api/erp/invoices', { customerId, deliveryDate: '2026-12-01', lines: [LINE] })
    const id = draft.json.id as number
    expect((await send('POST', `/api/erp/invoices/${id}/finalize`)).status).toBe(200)
    const xml = await (await client.request(`/api/erp/invoices/${id}/xml`)).text()
    expect(xml).toContain('#SKONTO#TAGE=7#PROZENT=2.00#')

    const invoice = (await send('GET', `/api/erp/invoices/${id}`)).json.invoice as InvoiceDetail
    expect(invoice).toMatchObject({ skontoBp: 200, skontoDays: 7, grossCents: 60000 })
    // 2 % of 600 € = 12 €: too much Skonto is refused, the right amount settles the invoice.
    expect((await send('POST', `/api/erp/invoices/${id}/payments`, { paidOn: '2026-12-05', amount: '588,00', skonto: '13,00' })).json.statusMessage).toContain('höher als die angebotenen')
    expect((await send('POST', `/api/erp/invoices/${id}/payments`, { paidOn: '2026-12-05', amount: '588,00', skonto: '12,00' })).status).toBe(200)
    const paid = (await send('GET', `/api/erp/invoices/${id}`)).json.invoice as InvoiceDetail
    expect(paid).toMatchObject({ state: 'paid', paidCents: 58800, skontoPaidCents: 1200 })
    expect(paid.payments[0]).toMatchObject({ amountCents: 58800, skontoCents: 1200, skontoTaxCents: 0 })
    // Stored by VAT rate for the reports (§ 17 UStG); a small business has only 0 %.
    expect(await sql('SELECT vat_rate, net_cents, tax_cents FROM invoice_payment_skonto')).toEqual([{ vat_rate: 0, net_cents: 1200, tax_cents: 0 }])
    const report = (await send('GET', '/api/erp/report?year=2026')).json as { report: { totals: Record<string, number> } }
    expect(report.report.totals).toMatchObject({ skontoNet: 1200, skontoTax: 0 })

    // An invoice without Skonto refuses it.
    const other = await send('POST', '/api/erp/invoices', { customerId: plainId, deliveryDate: '2026-12-01', lines: [LINE] })
    await send('POST', `/api/erp/invoices/${other.json.id as number}/finalize`)
    expect((await send('POST', `/api/erp/invoices/${other.json.id as number}/payments`, { paidOn: '2026-12-05', amount: '588,00', skonto: '12,00' })).json.statusMessage).toBe('Diese Rechnung bietet kein Skonto.')
  })
})
