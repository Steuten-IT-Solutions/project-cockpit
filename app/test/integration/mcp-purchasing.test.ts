import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type Client, loggedIn } from './client'
import { accessToken, callTool, toolNames } from './mcp-tools'
import { BASE, resetDatabase, sql, startServer, stopServer } from './setup'

// The purchasing tools, the year report, the company data and the documents through /mcp.

describe('MCP purchasing tools', () => {
  let client: Client
  let token = ''
  let incomingId = 0

  beforeAll(async () => {
    await resetDatabase()
    await startServer()
    client = await loggedIn()
    const photo = new FormData()
    photo.append('file', new Blob([readFileSync(join(import.meta.dirname, '../../../tests/fixtures/logo.png'))], { type: 'image/png' }), 'beleg.png')
    for (const [k, v] of Object.entries({ category: 'hosting', supplierName: 'Hoster GmbH', number: 'H-1', issueDate: '2026-11-02', net: '10', tax: '1,90', iban: 'GB82 WEST 1234 5698 7654 32' })) photo.append(k, v)
    const response = await fetch(`${BASE}/api/erp/incoming`, { method: 'POST', body: photo, headers: { 'cookie': client.cookie, 'x-csrf-token': client.csrf } })
    incomingId = (await response.json() as { id: number }).id
    const [user] = await sql("SELECT id FROM users WHERE username = 'christian'") as { id: number }[]
    token = await accessToken(user!.id)
  }, 60000)
  afterAll(stopServer)

  it('lists and shows incoming invoices and suppliers', async () => {
    const list = (await callTool(token, 'list_incoming_invoices', { query: 'hoster' })).structuredContent!
    expect(list).toMatchObject({ total: 1, sums: { grossCents: 1190, grossEur: '11,90 €' }, invoices: [{ id: incomingId, supplierName: 'Hoster GmbH', categoryLabel: expect.any(String) }] })
    expect((await callTool(token, 'list_incoming_invoices', { status: 'paid' })).structuredContent!.total).toBe(0)
    const invoice = (await callTool(token, 'get_incoming_invoice', { id: incomingId })).structuredContent!
    expect(invoice).toMatchObject({ number: 'H-1', grossCents: 1190, otherIbansOfSupplier: expect.any(Array) })
    const suppliers = (await callTool(token, 'list_suppliers')).structuredContent!
    expect(suppliers.suppliers[0]).toMatchObject({ name: 'Hoster GmbH', figures: { invoices: 1, openCents: 1190 } })
    expect((await callTool(token, 'get_supplier', { id: invoice.supplierId })).structuredContent!.invoices).toHaveLength(1)
  })

  it('says what was bought: suggestions, several at once, and only where it is missing', async () => {
    const [user] = await sql("SELECT id FROM users WHERE username = 'christian'") as { id: number }[]
    const drafts = await accessToken(user!.id, 'erp:read erp:draft')
    const post = async (invoices: unknown) => {
      const response = await client.request('/api/erp/incoming/descriptions', { method: 'POST', body: JSON.stringify({ invoices }) })
      return { status: response.status, json: await response.json() as Record<string, unknown> }
    }
    const described = async () => (await callTool(token, 'get_incoming_invoice', { id: incomingId })).structuredContent!.description
    expect(await described()).toBeNull()
    // A picture without an item table gives no suggestion, but the note may say it.
    await sql("UPDATE incoming_invoices SET note = 'Webspace' WHERE id = ?", [incomingId])
    const suggestions = await client.json<{ list: { id: number, description: string }[], more: boolean }>('/api/erp/incoming/descriptions')
    expect(suggestions).toMatchObject({ more: false, list: [{ id: incomingId, supplierName: 'Hoster GmbH', description: 'Webspace' }] })
    expect((await post([])).status).toBe(422)
    expect((await post([{ id: incomingId, description: ' ' }])).status).toBe(422)

    expect(await toolNames(token)).not.toContain('describe_incoming_invoices')
    expect((await callTool(drafts, 'describe_incoming_invoices', { invoices: [{ id: incomingId, description: 'Webspace M' }] })).structuredContent).toMatchObject({ updated: 1 })
    expect(await described()).toBe('Webspace M')
    expect((await post([{ id: incomingId, description: 'Etwas anderes' }])).json.message).toContain('0 Rechnungen')
    expect(await described()).toBe('Webspace M')
    expect((await callTool(token, 'list_incoming_invoices', { query: 'webspace' })).structuredContent!.total).toBe(1)
    expect((await client.json<{ list: unknown[] }>('/api/erp/incoming/descriptions')).list).toEqual([])
  })

  it('sums costs and the year', async () => {
    const costs = (await callTool(token, 'get_costs', { year: 2026 })).structuredContent!
    expect(costs).toMatchObject({ year: 2026, totalCents: 1190, totalEur: '11,90 €' })
    expect(costs.months[10]).toMatchObject({ month: 'November', cents: 1190, eur: '11,90 €' })
    const report = (await callTool(token, 'get_report', { year: 2026 })).structuredContent!
    expect(report.totals).toMatchObject({ expensesInvoicedCents: expect.any(Number), openPayablesCents: 1190 })
    expect(report.months[0]).toMatchObject({ month: 1, monthName: 'Januar', invoicedCents: 0 })
    expect((await callTool(token, 'get_report', { year: 1999 })).isError).toBe(true)
    expect((await callTool(token, 'get_company_settings')).structuredContent).toEqual({ configured: false })
  })

  it('corrects an invoice and its payment, only with the right to write', async () => {
    const [user] = await sql("SELECT id FROM users WHERE username = 'christian'") as { id: number }[]
    const drafts = await accessToken(user!.id, 'erp:read erp:draft')
    const invoice = async () => (await callTool(token, 'get_incoming_invoice', { id: incomingId })).structuredContent!
    const refused = async (tool: string, args: Record<string, unknown>) => {
      const answer = await callTool(drafts, tool, { id: incomingId, ...args })
      expect(answer.isError).toBe(true)
      return answer.content[0]!.text
    }
    expect(await toolNames(token)).not.toContain('update_incoming_invoice')
    expect(await toolNames(token)).not.toContain('set_incoming_payment')

    // Details: what is not given stays, the gross amount follows.
    const old = await invoice()
    const changed = (await callTool(drafts, 'update_incoming_invoice', { id: incomingId, net: 5.55, tax: 1.06, dueDate: '2026-11-20', note: '' })).structuredContent!
    expect(changed).toMatchObject({ before: { grossCents: 1190 }, after: { grossCents: 661, dueDate: '2026-11-20', note: null } })
    expect(await invoice()).toMatchObject({ number: 'H-1', description: old.description, issueDate: '2026-11-02', category: 'hosting', iban: old.iban, netCents: 555, taxCents: 106 })
    expect(await refused('update_incoming_invoice', {})).toContain('mindestens eine Angabe')
    expect(await refused('update_incoming_invoice', { net: 5.555 })).toContain('Nachkommastellen')
    expect(await refused('update_incoming_invoice', { number: '' })).toContain('Rechnungsnummer')
    expect(await refused('update_incoming_invoice', { projects: [{ projectId: 999, share: 100 }] })).toContain('Projekt')

    // Payment: an open invoice needs day and account; correcting the amount keeps both.
    expect(await refused('set_incoming_payment', { amount: 6.27 })).toContain('paidOn')
    expect(await refused('set_incoming_payment', { paidOn: '2026-11-03' })).toContain('paidFrom')
    await callTool(drafts, 'set_incoming_payment', { id: incomingId, paidOn: '2026-11-03', paidFrom: 'private' })
    expect(await invoice()).toMatchObject({ status: 'paid', paidOn: '2026-11-03', paidFrom: 'private', paidCents: null })
    expect((await callTool(drafts, 'set_incoming_payment', { id: incomingId, amount: 6.27 })).structuredContent).toMatchObject({
      before: { paidCents: 661, paidOn: '2026-11-03' }, after: { status: 'paid', paidCents: 627, paidOn: '2026-11-03', paidFrom: 'private' } })
    await callTool(drafts, 'set_incoming_payment', { id: incomingId, paidOn: '2026-11-04' })
    expect(await invoice()).toMatchObject({ paidOn: '2026-11-04', paidCents: 627, netCents: 555, taxCents: 106, description: old.description })
    await callTool(drafts, 'set_incoming_payment', { id: incomingId, amount: 6.61 })
    expect(await invoice()).toMatchObject({ paidCents: null })
    await callTool(drafts, 'set_incoming_payment', { id: incomingId, paid: false })
    expect(await invoice()).toMatchObject({ status: 'open', paidOn: null, paidFrom: null })

    // An invoice in another currency keeps its own amounts and its euros when something else changes.
    await sql("UPDATE incoming_invoices SET currency = 'USD', original_net_cents = 700, original_tax_cents = 133, exchange_rate = 1.260212 WHERE id = ?", [incomingId])
    await callTool(drafts, 'update_incoming_invoice', { id: incomingId, category: 'software' })
    expect(await invoice()).toMatchObject({ category: 'software', currency: 'USD', originalGross: expect.stringMatching(/^8,33\sUSD$/), grossCents: 661 })

    await sql("UPDATE incoming_invoices SET status = 'discarded', discarded_reason = 'Test' WHERE id = ?", [incomingId])
    expect(await refused('set_incoming_payment', { paid: false })).toContain('Verworfene')
    expect(await refused('update_incoming_invoice', { note: 'x' })).toContain('Verworfene')
  })

  it('reads documents', async () => {
    const file = await callTool(token, 'get_document', { kind: 'incoming_file', id: incomingId })
    expect(file.structuredContent).toMatchObject({ name: 'beleg.png', mimeType: 'image/png' })
    expect(file.content).toContainEqual(expect.objectContaining({ type: 'image', mimeType: 'image/png' }))
    expect((await callTool(token, 'get_document', { kind: 'invoice_pdf', id: 1 })).content[0]!.text).toContain('keinen Beleg')
  })

  it('gives a sales user no purchasing tools', async () => {
    await sql("INSERT INTO users (username, roles, password_hash, totp_secret_enc, created_at) VALUES ('verkauf', 'sales', 'x', 'x', UTC_TIMESTAMP())")
    const [seller] = await sql("SELECT id FROM users WHERE username = 'verkauf'") as { id: number }[]
    const sellerToken = await accessToken(seller!.id)
    const names = await toolNames(sellerToken)
    expect(names).toEqual(expect.arrayContaining(['list_invoices', 'get_document']))
    expect(names).not.toContain('list_incoming_invoices')
    expect(names).not.toContain('get_report')
    expect((await callTool(sellerToken, 'get_document', { kind: 'incoming_file', id: incomingId })).content[0]!.text).toContain('Berechtigung')
  })
})
