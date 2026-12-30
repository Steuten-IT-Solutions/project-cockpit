import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type Client, loggedIn } from './client'
import { accessToken, callTool, toolNames } from './mcp-tools'
import { resetDatabase, sql, startServer, stopServer } from './setup'

// The page "Jahresabschluss": the EÜR from invoices, VAT payments and assets, the account filled
// in for several invoices at once, and amounts by hand.

interface Row { key: string, line: number, cents: number, items: { label: string, entryId: number | null }[] }
interface Euer { result: { rows: Row[], profitCents: number, depositsCents: number, withdrawalsCents: number } | null, unknownAccounts: { id: number }[], hints: string[] }

describe('annual profit statement', () => {
  let client: Client
  const send = async (method: string, path: string, body?: unknown) => {
    const response = await client.request(path, { method, body: body === undefined ? undefined : JSON.stringify(body) })
    return { status: response.status, json: await response.json() as Record<string, unknown> }
  }
  const euer = async (year = 2026) => (await send('GET', `/api/erp/euer?year=${year}`)).json.euer as Euer
  const row = (e: Euer, key: string) => e.result!.rows.find(r => r.key === key)
  let n = 0
  const invoice = async (paidOn: string | null, gross: number, more: { category?: string, kind?: string, paidFrom?: string, issueDate?: string } = {}) => {
    n++
    const result = await sql(`INSERT INTO incoming_invoices (supplier_id, status, kind, number, issue_date, net_cents, tax_cents, gross_cents, currency,
      category, paid_on, paid_from, format, file_name, file_type, file_sha256, created_at, updated_at)
      VALUES (1, ?, ?, ?, ?, ?, 0, ?, 'EUR', ?, ?, ?, 'other', 'r.pdf', 'application/pdf', ?, NOW(), NOW())`,
    [paidOn === null ? 'open' : 'paid', more.kind ?? 'invoice', `E-${n}`, more.issueDate ?? '2026-07-01', gross, gross, more.category ?? 'hosting', paidOn, more.paidFrom ?? null, String(n).padStart(64, 'e')]) as { insertId: number }
    return result.insertId
  }

  beforeAll(async () => {
    await resetDatabase()
    await startServer()
    client = await loggedIn()
    await sql(`INSERT INTO suppliers (id, name, country, created_at) VALUES (1, 'Strato', 'DE', NOW())`)
  }, 60000)
  afterAll(stopServer)

  it('sums the year up and fills in the paying account for several invoices', async () => {
    const hosting = await invoice('2026-07-05', 3000)
    const fee = await invoice('2026-08-05', 2600, { category: 'other' })
    const known = await invoice('2026-09-05', 1000, { paidFrom: 'business' })
    const open = await invoice(null, 9999)
    await invoice('2025-12-05', 7777)
    await sql(`INSERT INTO vat_payments (period, paid_on, amount_cents, paid_from, created_at) VALUES ('2026-11', '2026-12-10', 2405, 'business', NOW())`)

    const before = await euer()
    expect(row(before, 'it')).toMatchObject({ line: 51, cents: 4000 })
    expect(row(before, 'vatPaid')).toMatchObject({ line: 59, cents: 2405 })
    expect(before.result!.profitCents).toBe(-(4000 + 2600 + 2405))
    expect(before.unknownAccounts.map(i => i.id)).toEqual([hosting, fee])

    expect((await send('POST', '/api/erp/euer/paid-from', { ids: [], paidFrom: 'private' })).status).toBe(422)
    expect((await send('POST', '/api/erp/euer/paid-from', { ids: [hosting], paidFrom: 'cash' })).status).toBe(422)
    // Neither an account chosen before nor an open invoice is touched.
    expect((await send('POST', '/api/erp/euer/paid-from', { ids: [hosting, known, open], paidFrom: 'private' })).json.message).toContain('einer Rechnung')
    const after = await euer()
    expect(after.unknownAccounts.map(i => i.id)).toEqual([fee])
    expect(after.result!.depositsCents).toBe(3000)
    expect(after.result!.profitCents).toBe(before.result!.profitCents)

    expect((await send('PUT', `/api/erp/euer/invoices/${fee}`, { line: 'gwg' })).status).toBe(422)
    expect((await send('PUT', `/api/erp/euer/invoices/${fee}`, { line: 'fees' })).status).toBe(200)
    expect(row(await euer(), 'fees')).toMatchObject({ line: 50, cents: 2600 })
    expect((await send('PUT', `/api/erp/euer/invoices/${fee}`, { line: '' })).status).toBe(200)
    expect(row(await euer(), 'other')).toMatchObject({ cents: 2600 })
  })

  it('adds and removes an amount by hand', async () => {
    expect((await send('POST', '/api/erp/euer/entries', { year: 2026, line: 'withdrawals', label: 'Umbuchung', amount: 'x' })).status).toBe(422)
    expect((await send('POST', '/api/erp/euer/entries', { year: 2026, line: 'withdrawals', label: 'Umbuchung', amount: '1.000,00' })).status).toBe(200)
    const entry = row(await euer(), 'withdrawals')!
    expect(entry.cents).toBe(100000)
    expect((await send('DELETE', `/api/erp/euer/entries/${entry.items[0]!.entryId}`)).status).toBe(200)
    expect((await euer()).result!.withdrawalsCents).toBe(0)
  })

  it('works over MCP', async () => {
    const [user] = await sql("SELECT id FROM users WHERE username = 'christian'") as { id: number }[]
    const read = await accessToken(user!.id, 'erp:read')
    const drafts = await accessToken(user!.id, 'erp:read erp:draft')
    expect(await toolNames(read)).toContain('get_euer')
    expect(await toolNames(read)).not.toContain('set_paid_from')
    const answer = (await callTool(read, 'get_euer', { year: 2026 })).structuredContent as unknown as Euer
    const ids = answer.unknownAccounts.map(i => i.id)
    expect(ids).toHaveLength(1)
    expect((await callTool(drafts, 'set_paid_from', { ids, paidFrom: 'business' })).structuredContent).toMatchObject({ updated: 1 })
    expect((await euer()).unknownAccounts).toEqual([])
    expect((await callTool(drafts, 'add_euer_entry', { year: 2026, line: 'homeOffice', label: '10 Tage', amount: 60 })).structuredContent).toMatchObject({ created: 'euer_entry', amountCents: 6000 })
    expect(row(await euer(), 'homeOffice')).toMatchObject({ line: 67, cents: 6000 })
  })
})
