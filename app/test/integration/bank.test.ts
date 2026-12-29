import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type Client, loggedIn } from './client'
import { BASE, resetDatabase, sql, startServer, stopServer } from './setup'

// Kontoauszüge (CAMT) end to end: the business account is stored completely, a private account
// only with the bookings assigned by hand; assigning marks the incoming invoice as paid.

const BUSINESS_IBAN = 'DE75512108001245126199'
const statement = readFileSync(join(import.meta.dirname, '../unit/fixtures/camt053-v02.xml'), 'utf8')
/** The sample statement is from a private account (DE02…); this one is from the business account. */
const businessStatement = statement.replace('DE02120300000000202051', BUSINESS_IBAN)

describe('Kontoauszüge', () => {
  let client: Client
  const send = async (method: string, path: string, body?: unknown) => {
    const response = await client.request(path, { method, body: body === undefined ? undefined : JSON.stringify(body) })
    return { status: response.status, json: await response.json() as Record<string, unknown> }
  }
  const upload = async (xml: string, name: string, assignments?: unknown) => {
    const form = new FormData()
    form.append('file', new Blob([xml], { type: 'application/xml' }), name)
    if (assignments !== undefined) form.append('assignments', JSON.stringify(assignments))
    const response = await fetch(`${BASE}/api/erp/bank`, { method: 'POST', body: form, headers: { 'cookie': client.cookie, 'x-csrf-token': client.csrf } })
    return { status: response.status, json: await response.json() as Record<string, unknown> }
  }
  const invoice = async (id: number) => (await send('GET', `/api/erp/incoming/${id}`)).json.invoice as Record<string, unknown>
  type Row = { id: number, status: string, amountCents: number, accountKind: string, incomingInvoiceId: number | null, suggestion: { invoiceId: number } | null }
  const page = async () => (await send('GET', '/api/erp/bank')).json as { transactions: Row[], files: unknown[] }

  beforeAll(async () => {
    await resetDatabase()
    await startServer()
    client = await loggedIn()
    await sql(`INSERT INTO company_settings (id, name, street, postcode, city, country, iban, small_business, payment_days, updated_at)
      VALUES (1, 'Steuten IT Solutions', 'Weg 1', '48143', 'Münster', 'DE', ?, 1, 14, NOW())`, [BUSINESS_IBAN])
    await sql(`INSERT INTO suppliers (id, name, created_at) VALUES (1, 'Hosting & Mehr GmbH', NOW()), (2, 'Anderer Laden', NOW())`)
    const add = (id: number, supplier: number, number: string, gross: number) => sql(`INSERT INTO incoming_invoices (id, supplier_id, status, number, issue_date,
      net_cents, tax_cents, gross_cents, category, format, file_name, file_type, file_sha256, created_at, updated_at)
      VALUES (?, ?, 'open', ?, '2026-11-25', ?, 0, ?, 'hosting', 'other', 'r.pdf', 'application/pdf', SHA2(?, 256), NOW(), NOW())`, [id, supplier, number, gross, gross, number])
    await add(1, 1, 'RE-2026-4711', 2380)
    await add(2, 2, 'X-77', 999)
  }, 60000)
  afterAll(stopServer)

  it('is for super users and refuses other files', async () => {
    expect((await fetch(`${BASE}/api/erp/bank`)).status).toBe(401)
    expect((await upload('<Document/>', 'x.xml')).json.statusMessage).toContain('kein Kontoauszug')
  })

  it('reads a private account in two steps and stores only what was assigned', async () => {
    const preview = await upload(statement, 'privat.xml')
    expect(preview.status).toBe(200)
    expect(preview.json).toMatchObject({ kind: 'private', stored: false, skipped: 3 })
    const bookings = preview.json.bookings as { key: string, amountCents: number, suggestion: { invoiceId: number } | null }[]
    expect(bookings).toHaveLength(1)
    expect(bookings[0]).toMatchObject({ amountCents: -2380, suggestion: { invoiceId: 1 } })
    // Nothing is stored before the assignments come.
    expect((await page()).transactions).toHaveLength(0)
    expect((await upload(statement, 'privat.xml', [{ key: 'f'.repeat(64), invoiceId: 1 }])).json.statusMessage).toContain('passen nicht')

    const saved = await upload(statement, 'privat.xml', [{ key: bookings[0]!.key, invoiceId: 1 }])
    expect(saved.status).toBe(200)
    const { transactions, files } = await page()
    expect(files).toHaveLength(0)
    expect(transactions).toHaveLength(1)
    expect(transactions[0]).toMatchObject({ status: 'matched', accountKind: 'private', incomingInvoiceId: 1 })
    expect(await invoice(1)).toMatchObject({ status: 'paid', paidOn: '2026-12-01', paidCents: null, paidFrom: 'private' })
    // Marked by the statement: changed only by undoing the assignment.
    expect((await send('POST', '/api/erp/incoming/1/paid', { paidOn: '' })).status).toBe(422)

    // Undoing drops the private booking again and opens the invoice.
    expect((await send('POST', `/api/erp/bank/${transactions[0]!.id}/unmatch`, {})).status).toBe(200)
    expect((await page()).transactions).toHaveLength(0)
    expect(await invoice(1)).toMatchObject({ status: 'open', paidOn: null, paidFrom: null })
  })

  it('stores the business account completely, once, and suggests matches', async () => {
    const first = await upload(businessStatement, 'geschaeft.xml')
    expect(first.json).toMatchObject({ kind: 'business', stored: true })
    expect(first.json.message).toContain('4 Buchungen')
    expect((await upload(businessStatement, 'geschaeft.xml')).json.statusMessage).toContain('bereits eingelesen')
    // An overlapping file with the same bookings adds none.
    const again = await upload(businessStatement.replace('<Id>STMT-1</Id>', '<Id>STMT-1b</Id>'), 'geschaeft-2.xml')
    expect(again.json.message).toContain('0 Buchungen')

    const { transactions, files } = await page()
    expect(files).toHaveLength(2)
    expect(transactions).toHaveLength(4)
    const debit = transactions.find(t => t.amountCents === -2380)!
    expect(debit).toMatchObject({ accountKind: 'business', status: 'open', suggestion: { invoiceId: 1 } })
    // The other invoice is no credit note, so a credit cannot pay it.
    const credit = transactions.find(t => t.amountCents === 15000)!
    expect((await send('POST', `/api/erp/bank/${credit.id}/match`, { invoiceId: 2 })).json.statusMessage).toContain('Gutschrift')

    expect((await send('POST', `/api/erp/bank/${debit.id}/match`, { invoiceId: 1 })).status).toBe(200)
    expect(await invoice(1)).toMatchObject({ status: 'paid', paidOn: '2026-12-01', paidFrom: 'business' })
    // A booking of 10 € pays invoice 2 of 9,99 €: the debited amount is kept.
    const ten = transactions.find(t => t.amountCents === -1000)!
    expect((await send('POST', `/api/erp/bank/${ten.id}/match`, { invoiceId: 1 })).json.statusMessage).toContain('schon einer anderen Buchung')
    expect((await send('POST', `/api/erp/bank/${ten.id}/match`, { invoiceId: 2 })).status).toBe(200)
    expect(await invoice(2)).toMatchObject({ status: 'paid', paidCents: 1000 })

    // Business bookings are never deleted: undoing opens the booking again.
    expect((await send('POST', `/api/erp/bank/${ten.id}/unmatch`, {})).status).toBe(200)
    expect((await page()).transactions.find(t => t.id === ten.id)).toMatchObject({ status: 'open', incomingInvoiceId: null })

    const twenty = transactions.find(t => t.amountCents === -2000)!
    expect((await send('POST', `/api/erp/bank/${twenty.id}/ignore`, { reason: '' })).status).toBe(422)
    expect((await send('POST', `/api/erp/bank/${twenty.id}/ignore`, { reason: 'Kontoführungsgebühr' })).status).toBe(200)
    expect((await send('POST', `/api/erp/bank/${twenty.id}/reopen`, {})).status).toBe(200)

    const download = await client.request(`/api/erp/bank/files/${(files[0] as { id: number }).id}`)
    expect(download.status).toBe(200)
    expect(await download.text()).toContain('STMT-1')
    await expect(sql('DELETE FROM bank_transactions WHERE id = ?', [debit.id])).rejects.toThrow('cannot be deleted')
    await expect(sql('UPDATE bank_transactions SET amount_cents = 1 WHERE id = ?', [debit.id])).rejects.toThrow('cannot be changed')
  })

  it('takes the euros of a dollar invoice from the booking, and gives them back when undone', async () => {
    await sql(`INSERT INTO incoming_invoices (id, supplier_id, status, number, issue_date, net_cents, tax_cents, gross_cents, currency, original_net_cents, original_tax_cents,
      category, format, file_name, file_type, file_sha256, created_at, updated_at)
      VALUES (30, 2, 'open', 'USD-1', '2026-11-28', 0, 0, 0, 'USD', 1000, 190, 'hosting', 'other', 'r.pdf', 'application/pdf', SHA2('USD-1', 256), NOW(), NOW())`)
    const ten = (await page()).transactions.find(t => t.amountCents === -1000)!
    expect((await send('POST', `/api/erp/bank/${ten.id}/match`, { invoiceId: 30 })).status).toBe(200)
    expect(await invoice(30)).toMatchObject({ status: 'paid', netCents: 840, taxCents: 160, grossCents: 1000, paidCents: null, exchangeRate: 1.19 })
    expect((await send('POST', `/api/erp/bank/${ten.id}/unmatch`, {})).status).toBe(200)
    expect(await invoice(30)).toMatchObject({ status: 'open', grossCents: 0, originalNetCents: 1000, exchangeRate: null })
    await send('POST', '/api/erp/incoming/30/discard', { reason: 'Test' })
  })

  it('sets transfers to the tax pocket aside at once', async () => {
    const pocket = `<?xml version="1.0"?><Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.08"><BkToCstmrStmt><Stmt><Acct><Id><IBAN>${BUSINESS_IBAN}</IBAN></Id></Acct>
      <Ntry><Amt Ccy="EUR">190.00</Amt><CdtDbtInd>DBIT</CdtDbtInd><Sts><Cd>BOOK</Cd></Sts><BookgDt><Dt>2026-12-04</Dt></BookgDt>
      <NtryDtls><TxDtls><RmtInf><Ustrd>To pocket EUR Umsatzsteuer</Ustrd></RmtInf></TxDtls></NtryDtls></Ntry></Stmt></BkToCstmrStmt></Document>`
    const result = await upload(pocket, 'pocket.xml')
    expect(result.json.message).toContain('1 davon brauchen keine Rechnung')
    expect((await page()).transactions.find(t => t.amountCents === -19000)).toMatchObject({ status: 'ignored' })
  })

  it('reads Revolut CSV: "Pro" is the business account, other products are private', async () => {
    const header = 'Art,Produkt,Datum des Beginns,Datum des Abschlusses,Beschreibung,Betrag,GebÃ¼hr,WÃ¤hrung,Status,Kontostand'
    await sql(`INSERT INTO incoming_invoices (id, supplier_id, status, number, issue_date, net_cents, tax_cents, gross_cents, category, format, file_name, file_type, file_sha256, created_at, updated_at)
      VALUES (3, 1, 'open', 'RE-2026-4800', '2026-12-01', 1190, 0, 1190, 'hosting', 'other', 'r.pdf', 'application/pdf', SHA2('r3', 256), NOW(), NOW())`)
    const pro = [header,
      'Kartenzahlung,Pro,2026-12-02 09:12:01,2026-12-03 11:00:00,Hosting & Mehr,-11.90,0.00,EUR,ABGESCHLOSSEN,88.10',
      'Überweisung,Pro,2026-12-06 08:00:00,2026-12-06 08:00:01,To pocket EUR Umsatzsteuer,-19.00,0.00,EUR,ABGESCHLOSSEN,69.10'].join('\n')
    const stored = await upload(pro, 'revolut.csv')
    expect(stored.json).toMatchObject({ kind: 'business', stored: true })
    expect(stored.json.message).toContain('2 Buchungen')
    expect(stored.json.message).toContain('1 davon brauchen keine Rechnung')
    const card = (await page()).transactions.find(t => t.amountCents === -1190)!
    expect(card).toMatchObject({ status: 'open', suggestion: { invoiceId: 3 } })

    // The personal account ("Aktuell") is private: shown, not stored.
    const personal = [header, 'Kartenzahlung,Aktuell,2026-12-02 09:12:01,2026-12-03 11:00:00,Supermarkt,-42.00,0.00,EUR,ABGESCHLOSSEN,10.00'].join('\n')
    const preview = await upload(personal, 'privat.csv')
    expect(preview.json).toMatchObject({ kind: 'private', stored: false, skipped: 1, bookings: [] })
    expect((await upload(`${header}\n`, 'leer.csv')).json.statusMessage).toContain('keine abgeschlossenen Buchungen')
  })

  it('sums the private deposits in the report', async () => {
    await send('POST', '/api/erp/incoming/2/paid', { paidOn: '2026-12-03', paidFrom: 'private' })
    const report = (await send('GET', '/api/erp/report?year=2026')).json.report as { totals: { privateDeposits: number } }
    expect(report.totals.privateDeposits).toBe(999)
  })
})
