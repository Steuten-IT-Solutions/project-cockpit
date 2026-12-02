import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type Client, loggedIn } from './client'
import { accessToken, callTool, toolNames } from './mcp-tools'
import { resetDatabase, sql, startServer, stopServer } from './setup'

// The sales tools of the MCP server read what the pages show, with the user's roles.

const LINE = { name: 'Beratung', description: 'Vor Ort', quantity: '1,5', unit: 'HUR', price: '90,00', vatRate: 0 }

describe('MCP sales tools', () => {
  let client: Client
  let token = ''
  let customerId = 0
  let invoiceId = 0
  const send = async (method: string, path: string, body?: unknown) => {
    const response = await client.request(path, { method, body: body === undefined ? undefined : JSON.stringify(body) })
    return response.json() as Promise<Record<string, unknown>>
  }

  beforeAll(async () => {
    await resetDatabase()
    await startServer()
    client = await loggedIn()
    await send('PUT', '/api/erp/settings', {
      name: 'Steuten IT Solutions', street: 'Musterweg 1', postcode: '48143', city: 'Münster', country: 'DE', email: 'info@example.org',
      iban: 'DE89 3704 0044 0532 0130 00', smallBusiness: true, paymentDays: 14,
    })
    customerId = (await send('POST', '/api/erp/customers', { kind: 'business', name: 'Kunde GmbH', contactName: 'Erika Kunde', street: 'Weg 2', postcode: '10115', city: 'Berlin', email: 'kunde@example.org' })).id as number
    await send('POST', '/api/erp/customers', { kind: 'business', name: 'Andere AG', street: 'Weg 3', postcode: '20095', city: 'Hamburg' })
    await send('POST', '/api/erp/catalog', { name: 'Stunde', unit: 'HUR', price: '90', vatRate: 0 })
    invoiceId = (await send('POST', '/api/erp/invoices', { customerId, deliveryDate: '2026-11-20', paymentDays: 14, note: 'Danke', lines: [LINE] })).id as number
    await send('POST', '/api/erp/sales', { kind: 'quote', customerId, lines: [LINE] })
    await send('POST', '/api/erp/time', { workDate: '2026-11-30', customerId, description: 'Fehlersuche Server', quantity: '2', unit: 'HUR', price: '90', vatRate: 0 })
    await send('POST', '/api/erp/subscriptions', { customerId, name: 'Wartung', intervalMonths: 12, nextDate: '2027-01-01', lines: [LINE] })
    const [user] = await sql("SELECT id FROM users WHERE username = 'christian'") as { id: number }[]
    token = await accessToken(user!.id)
  }, 60000)
  afterAll(stopServer)

  it('lists invoices with filters, sums and euro texts', async () => {
    const all = (await callTool(token, 'list_invoices')).structuredContent!
    expect(all).toMatchObject({ total: 1, count: 1, sums: { grossCents: 13500, grossEur: '135,00 €' } })
    expect(all.invoices[0]).toMatchObject({ id: invoiceId, state: 'draft', stateLabel: 'Entwurf', customerName: 'Kunde GmbH', grossCents: 13500 })
    expect((await callTool(token, 'list_invoices', { state: 'paid' })).structuredContent!.total).toBe(0)
    expect((await callTool(token, 'list_invoices', { query: 'kunde' })).structuredContent!.total).toBe(1)
    expect((await callTool(token, 'list_invoices', { query: 'andere' })).structuredContent!.total).toBe(0)
    const wrong = await callTool(token, 'list_invoices', { state: 'lost' })
    expect(wrong.isError).toBe(true)
    expect(wrong.content[0]!.text).toContain('state muss einer dieser Werte sein')
  })

  it('shows one invoice with its lines', async () => {
    const invoice = (await callTool(token, 'get_invoice', { id: invoiceId })).structuredContent!
    expect(invoice).toMatchObject({ id: invoiceId, note: 'Danke', lines: [{ name: 'Beratung', quantity: 1.5, unitLabel: 'Std.', netCents: 13500, netEur: '135,00 €' }] })
    expect(invoice).not.toHaveProperty('hash')
    expect((await callTool(token, 'get_invoice', { id: 999 })).isError).toBe(true)
    expect((await callTool(token, 'get_invoice', {})).content[0]!.text).toBe('Gib id oder number an.')
  })

  it('reads quotes, customers, articles, time and subscriptions', async () => {
    const documents = (await callTool(token, 'list_sales_documents', { kind: 'quote' })).structuredContent!
    expect(documents.documents[0]).toMatchObject({ kind: 'quote', status: 'draft', statusLabel: 'Entwurf', customerName: 'Kunde GmbH' })
    expect((await callTool(token, 'get_sales_document', { id: documents.documents[0].id })).structuredContent!.lines).toHaveLength(1)

    const customers = (await callTool(token, 'list_customers', { query: 'berlin' })).structuredContent!
    expect(customers.customers.map((c: { name: string }) => c.name)).toEqual(['Kunde GmbH'])
    const customer = (await callTool(token, 'get_customer', { id: customerId })).structuredContent!
    expect(customer).toMatchObject({ name: 'Kunde GmbH', invoices: [{ id: invoiceId, state: 'draft' }], subscriptions: [{ name: 'Wartung' }] })
    expect(customer.salesDocuments).toHaveLength(1)

    expect((await callTool(token, 'list_articles')).structuredContent!.articles[0]).toMatchObject({ name: 'Stunde', unitPriceCents: 9000, unitLabel: 'Std.' })
    const time = (await callTool(token, 'list_time_entries', { from: '2026-11-01', billed: false })).structuredContent!
    expect(time).toMatchObject({ total: 1, sums: { hours: 2, netCents: 18000 }, entries: [{ description: 'Fehlersuche Server', quantity: 2 }] })
    const subscriptions = (await callTool(token, 'list_subscriptions')).structuredContent!
    expect(subscriptions.subscriptions[0]).toMatchObject({ name: 'Wartung', intervalLabel: 'jährlich', netCents: 13500 })
  })

  it('has the overview and the search', async () => {
    expect((await callTool(token, 'erp_overview')).structuredContent).toMatchObject({ drafts: 1, unpaid: { count: 0 } })
    const hits = (await callTool(token, 'erp_search', { query: 'Kunde GmbH' })).structuredContent!.hits as { kind: string, id: number | null }[]
    expect(hits).toContainEqual(expect.objectContaining({ kind: 'customer', id: customerId }))
  })

  it('gives a purchasing user no sales tools', async () => {
    await sql("INSERT INTO users (username, roles, password_hash, totp_secret_enc, created_at) VALUES ('einkauf', 'purchasing', 'x', 'x', UTC_TIMESTAMP())")
    const [buyer] = await sql("SELECT id FROM users WHERE username = 'einkauf'") as { id: number }[]
    const buyerToken = await accessToken(buyer!.id)
    const names = await toolNames(buyerToken)
    expect(names).toContain('erp_overview')
    expect(names).not.toContain('list_invoices')
    // Not in its list, so the call is refused like an unknown tool.
    await expect(callTool(buyerToken, 'list_invoices')).rejects.toThrow('Unknown tool: list_invoices')
    expect((await callTool(buyerToken, 'erp_search', { query: 'Kunde' })).structuredContent!.hits).toEqual([])
  })
})
