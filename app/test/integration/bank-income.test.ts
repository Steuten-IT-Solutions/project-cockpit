import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type Client, loggedIn } from './client'
import { accessToken, callTool, toolNames } from './mcp-tools'
import { BASE, resetDatabase, sql, startServer, stopServer } from './setup'

// Money coming in on the business account, assigned to the invoice a customer paid.

const IBAN = 'DE75512108001245126199'
const credit = (date: string, amount: string, name: string, purpose: string) => `<Ntry><Amt Ccy="EUR">${amount}</Amt><CdtDbtInd>CRDT</CdtDbtInd><Sts><Cd>BOOK</Cd></Sts>
  <BookgDt><Dt>${date}</Dt></BookgDt><NtryDtls><TxDtls><RltdPties><Dbtr><Pty><Nm>${name}</Nm></Pty></Dbtr><DbtrAcct><Id><IBAN>DE89370400440532013000</IBAN></Id></DbtrAcct></RltdPties>
  <RmtInf><Ustrd>${purpose}</Ustrd></RmtInf></TxDtls></NtryDtls></Ntry>`
const file = (entries: string) => `<?xml version="1.0"?><Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.08"><BkToCstmrStmt><Stmt><Acct><Id><IBAN>${IBAN}</IBAN></Id></Acct>${entries}</Stmt></BkToCstmrStmt></Document>`

interface Row { id: number, amountCents: number, status: string, invoiceId: number | null, incomeSuggestion: { invoiceId: number, skontoCents: number, reasons: string[] } | null }

describe('Zahlungseingänge', () => {
  let client: Client
  const send = async (method: string, path: string, body?: unknown) => {
    const response = await client.request(path, { method, body: body === undefined ? undefined : JSON.stringify(body) })
    return { status: response.status, json: await response.json() as Record<string, unknown> }
  }
  const booking = async (amountCents: number) => ((await send('GET', '/api/erp/bank')).json.transactions as Row[]).find(t => t.amountCents === amountCents)!
  const match = (id: number, outgoingId: number) => send('POST', `/api/erp/bank/${id}/match`, { outgoingId })
  const payments = (invoiceId: number) => sql('SELECT CAST(paid_on AS CHAR) AS paidOn, amount_cents AS amount, skonto_cents AS skonto FROM invoice_payments WHERE invoice_id = ? ORDER BY id', [invoiceId]) as unknown as Promise<{ paidOn: string, amount: number, skonto: number }[]>

  beforeAll(async () => {
    await resetDatabase()
    await startServer()
    client = await loggedIn()
    await sql(`INSERT INTO company_settings (id, name, street, postcode, city, country, iban, small_business, payment_days, updated_at)
      VALUES (1, 'Muster IT', 'Weg 1', '48143', 'Münster', 'DE', ?, 1, 14, NOW())`, [IBAN])
    await sql(`INSERT INTO customers (id, kind, name, street, postcode, city, country, created_at) VALUES (1, 'business', 'Verein Musterstadt e. V.', 'Weg 2', '10115', 'Berlin', 'DE', NOW())`)
    const add = async (id: number, gross: number, skontoBp: number | null) => {
      await sql(`INSERT INTO invoices (id, type, status, number, customer_id, issue_date, delivery_date, due_date, payment_days, skonto_bp, skonto_days, net_cents, tax_cents, gross_cents, created_at, updated_at)
        VALUES (?, '380', 'draft', ?, 1, '2026-12-01', '2026-11-30', '2026-12-15', 14, ?, ?, ?, 0, ?, NOW(), NOW())`, [id, `RE-2026-000${id}`, skontoBp, skontoBp === null ? null : 7, gross, gross])
      await sql(`INSERT INTO invoice_lines (invoice_id, position, name, quantity_milli, unit, unit_price_cents, vat_rate) VALUES (?, 1, 'Wartung', 1000, 'C62', ?, 0)`, [id, gross])
      await sql(`UPDATE invoices SET status = 'final' WHERE id = ?`, [id])
    }
    await add(1, 15000, null)
    await add(2, 20000, 200)
    await add(3, 30000, null)
    const form = new FormData()
    form.append('file', new Blob([file(credit('2026-12-10', '150.00', 'Verein Musterstadt', 'RE-2026-0001') + credit('2026-12-05', '196.00', 'Verein Musterstadt', 'RE 2026-0002')
      + credit('2026-12-12', '100.00', 'Verein Musterstadt', 'Anzahlung RE-2026-0003') + credit('2026-12-13', '7.00', 'Unbekannt', 'x'))]), 'k.xml')
    const upload = await fetch(`${BASE}/api/erp/bank`, { method: 'POST', body: form, headers: { 'cookie': client.cookie, 'x-csrf-token': client.csrf } })
    expect(((await upload.json()) as { message: string }).message).toContain('4 Buchungen')
  }, 60000)
  afterAll(stopServer)

  it('suggests the invoice, records the payment and takes it back', async () => {
    const t = await booking(15000)
    expect(t.incomeSuggestion).toMatchObject({ invoiceId: 1, skontoCents: 0 })
    expect((await match(t.id, 1)).json.message).toContain('damit bezahlt')
    expect(await booking(15000)).toMatchObject({ status: 'matched', invoiceId: 1 })
    expect(await payments(1)).toEqual([{ paidOn: '2026-12-10', amount: 15000, skonto: 0 }])
    // The payment belongs to the booking now.
    const [p] = await sql('SELECT id FROM invoice_payments WHERE invoice_id = 1') as unknown as { id: number }[]
    expect((await send('DELETE', `/api/erp/invoices/1/payments/${p!.id}`)).json.statusMessage).toContain('Kontoauszug')
    expect((await match((await booking(700)).id, 1)).json.statusMessage).toContain('schon bezahlt')
    expect((await send('POST', `/api/erp/bank/${t.id}/unmatch`, {})).status).toBe(200)
    expect(await payments(1)).toEqual([])
    expect(await booking(15000)).toMatchObject({ status: 'open', invoiceId: null })
  })

  it('links a payment entered by hand instead of counting it twice', async () => {
    expect((await send('POST', '/api/erp/invoices/1/payments', { paidOn: '2026-12-08', amount: '150,00' })).status).toBe(200)
    const t = await booking(15000)
    expect(t.incomeSuggestion?.reasons).toContain('Zahlung schon von Hand erfasst')
    expect((await match(t.id, 1)).json.message).toContain('nur einmal')
    expect(await payments(1)).toEqual([{ paidOn: '2026-12-10', amount: 15000, skonto: 0 }])
    await send('POST', `/api/erp/bank/${t.id}/unmatch`, {})
    expect(await payments(1)).toHaveLength(1)
  })

  it('takes the Skonto and part payments', async () => {
    const t = await booking(19600)
    expect(t.incomeSuggestion).toMatchObject({ invoiceId: 2, skontoCents: 400 })
    expect((await match(t.id, 2)).json.message).toContain('Skonto')
    expect(await payments(2)).toEqual([{ paidOn: '2026-12-05', amount: 19600, skonto: 400 }])
    expect((await match((await booking(10000)).id, 3)).json.message).toContain('200,00')
    const { euer } = (await send('GET', '/api/erp/euer?year=2026')).json as unknown as { euer: { result: { incomeCents: number } } }
    expect(euer.result.incomeCents).toBe(15000 + 19600 + 10000)
  })

  it('works over MCP', async () => {
    const [user] = await sql("SELECT id FROM users WHERE username = 'christian'") as unknown as { id: number }[]
    const token = await accessToken(user!.id, 'erp:read')
    expect(await toolNames(token)).toContain('list_bank_transactions')
    const answer = (await callTool(token, 'list_bank_transactions', { status: 'matched', direction: 'in' })).structuredContent as { total: number, items: { invoice: { number: string } }[] }
    expect(answer.total).toBe(2)
    expect(answer.items[0]!.invoice.number).toBe('RE-2026-0003')
  })
})
