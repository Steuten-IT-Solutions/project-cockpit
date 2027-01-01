import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type Client, loggedIn } from './client'
import { accessToken, callTool, toolNames } from './mcp-tools'
import { resetDatabase, sql, startServer, stopServer } from './setup'

// The draft tools: only on connections allowed to create drafts, with the checks of the forms.

const LINE = { name: 'Beratung', quantity: 1.5, unit: 'HUR', price: 90, vatRate: 0 }

describe('MCP draft tools', () => {
  let client: Client
  let reader = ''
  let writer = ''
  let customerId = 0
  const send = async (method: string, path: string, body?: unknown) => {
    const response = await client.request(path, { method, body: body === undefined ? undefined : JSON.stringify(body) })
    return response.json() as Promise<Record<string, unknown>>
  }

  beforeAll(async () => {
    await resetDatabase()
    await startServer({ NUXT_ERP_PHP_DIR: join(import.meta.dirname, '../../..') })
    client = await loggedIn()
    await send('PUT', '/api/erp/settings', {
      name: 'Steuten IT Solutions', street: 'Musterweg 1', postcode: '48143', city: 'Münster', country: 'DE', email: 'info@example.org',
      vatId: 'DE463748776', iban: 'DE89 3704 0044 0532 0130 00', smallBusiness: true, paymentDays: 14,
    })
    customerId = (await send('POST', '/api/erp/customers', { kind: 'business', name: 'Kunde GmbH', street: 'Weg 2', postcode: '10115', city: 'Berlin' })).id as number
    const [user] = await sql("SELECT id FROM users WHERE username = 'christian'") as { id: number }[]
    reader = await accessToken(user!.id)
    writer = await accessToken(user!.id, 'erp:read erp:draft')
  }, 60000)
  afterAll(stopServer)

  it('offers the draft tools only when the connection allows drafts', async () => {
    expect(await toolNames(reader)).not.toContain('create_invoice_draft')
    expect(await toolNames(writer)).toEqual(expect.arrayContaining(['create_invoice_draft', 'create_sales_draft', 'add_time_entry', 'create_customer']))
    await expect(callTool(reader, 'create_invoice_draft', { customerId, deliveryDate: '2026-12-01', lines: [LINE] })).rejects.toThrow('Unknown tool')
  })

  it('creates an invoice draft with the checks of the form', async () => {
    const answer = (await callTool(writer, 'create_invoice_draft', { customerId, deliveryDate: '2026-12-01', note: 'Per Claude', lines: [LINE] })).structuredContent!
    expect(answer).toMatchObject({ created: 'invoice_draft', grossCents: 13500, grossEur: '135,00\u00A0€' })
    expect(answer.page).toBe(`/erp/invoice?id=${answer.id}`)
    const invoice = (await callTool(writer, 'get_invoice', { id: answer.id })).structuredContent!
    expect(invoice).toMatchObject({ state: 'draft', number: null, note: 'Per Claude', lines: [{ quantity: 1.5, netCents: 13500 }] })

    const taxed = await callTool(writer, 'create_invoice_draft', { customerId, deliveryDate: '2026-12-01', lines: [{ ...LINE, vatRate: 19 }] })
    expect(taxed.isError).toBe(true)
    expect(taxed.content[0]!.text).toContain('Kleinunternehmer')
    expect((await callTool(writer, 'create_invoice_draft', { customerId: 999, deliveryDate: '2026-12-01', lines: [LINE] })).content[0]!.text).toBe('Bitte einen Kunden wählen.')
  })

  it('drafts corrections and cancellations of a finalized invoice', async () => {
    const invoiceId = (await send('POST', '/api/erp/invoices', { customerId, deliveryDate: '2026-12-01', lines: [{ name: 'Support', quantity: '2', unit: 'HUR', price: '90', vatRate: 0 }] })).id as number
    const draft = (args: Record<string, unknown>) => callTool(writer, 'create_credit_draft', { invoiceId, ...args })
    expect((await draft({ kind: 'cancellation' })).content[0]!.text).toContain('Nur festgeschriebene')
    await send('POST', `/api/erp/invoices/${invoiceId}/finalize`)
    expect((await draft({ kind: 'correction' })).content[0]!.text).toContain('lines fehlt')
    expect((await draft({ kind: 'correction', lines: [{ ...LINE, quantity: 3 }] })).content[0]!.text).toContain('höher als')
    const correction = (await draft({ kind: 'correction', reason: 'zu viel', lines: [{ ...LINE, quantity: 0.5 }] })).structuredContent!
    expect(correction).toMatchObject({ created: 'correction_draft', grossCents: 4500 })
    expect((await callTool(writer, 'get_invoice', { id: correction.id })).structuredContent).toMatchObject({ state: 'draft', type: '381', correction: true, precedingNumber: expect.stringMatching(/^R-/), note: 'zu viel' })
    expect((await draft({ kind: 'cancellation' })).structuredContent).toMatchObject({ created: 'cancellation_draft' })
  })

  it('creates quotes, orders, time entries and customers', async () => {
    const quote = (await callTool(writer, 'create_sales_draft', { kind: 'quote', customerId, validUntil: '2026-12-31', lines: [LINE] })).structuredContent!
    expect(quote).toMatchObject({ created: 'quote_draft', netCents: 13500 })
    expect((await callTool(writer, 'create_sales_draft', { kind: 'order', customerId, lines: [LINE] })).structuredContent).toMatchObject({ created: 'order_draft' })
    expect((await callTool(writer, 'create_sales_draft', { customerId, lines: [LINE] })).content[0]!.text).toContain('kind fehlt')

    const time = (await callTool(writer, 'add_time_entry', { workDate: '2026-12-01', customerId, description: 'Server', quantity: 0.25, unit: 'HUR', price: 90, vatRate: 0 })).structuredContent!
    expect(time).toMatchObject({ created: 'time_entry' })
    const [entry] = await sql('SELECT quantity_milli FROM time_entries WHERE id = ?', [time.id]) as { quantity_milli: number }[]
    expect(entry!.quantity_milli).toBe(250)
    const clocked = (await callTool(writer, 'add_time_entry', { workDate: '2026-12-01', customerId, description: 'Server', startTime: '14:00', endTime: '14:20', unit: 'HUR', price: 90, vatRate: 0 })).structuredContent!
    const [exact] = await sql('SELECT quantity_milli FROM time_entries WHERE id = ?', [clocked.id]) as { quantity_milli: number }[]
    expect(exact!.quantity_milli).toBe(333)

    const customer = (await callTool(writer, 'create_customer', { kind: 'private', name: 'Erika Muster', street: 'Weg 1', postcode: '48143', city: 'Münster' })).structuredContent!
    expect(customer).toMatchObject({ created: 'customer', name: 'Erika Muster' })
    expect((await callTool(writer, 'create_customer', { kind: 'private', name: 'X', street: 'W', postcode: '123', city: 'Y' })).content[0]!.text).toBe('Eine deutsche PLZ hat fünf Ziffern.')
  })
})
