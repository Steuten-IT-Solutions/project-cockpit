import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type Client, loggedIn } from './client'
import { accessToken, callTool, toolNames } from './mcp-tools'
import { BASE, resetDatabase, sql, startServer, stopServer } from './setup'

// The page "Umsatzsteuer": § 13b months from incoming invoices, the case set by hand, the
// official rates and filed returns that cannot be changed afterwards.

interface VatAnswer {
  vat: {
    months: { period: string, missingRates: string[], fields: Record<string, number>, filed: unknown[], changedSinceFiling: boolean }[]
    review: { invoice: { id: number } }[]
    foreign: { invoice: { id: number }, suggestion: { vatCase: string, sure: boolean } }[]
    rates: { currency: string, period: string, rate: number | null, source: string | null }[]
  }
}

describe('VAT return', () => {
  let client: Client
  const send = async (method: string, path: string, body?: unknown) => {
    const response = await client.request(path, { method, body: body === undefined ? undefined : JSON.stringify(body) })
    return { status: response.status, json: await response.json() as Record<string, unknown> }
  }
  const vat = async (year: number) => (await send('GET', `/api/erp/vat?year=${year}`)).json as unknown as VatAnswer
  let n = 0
  const invoice = async (supplierId: number, issueDate: string, net: number, tax: number, more: { currency?: string, originalNet?: number, kind?: string, category?: string } = {}) => {
    n++
    const result = await sql(`INSERT INTO incoming_invoices (supplier_id, status, kind, number, issue_date, net_cents, tax_cents, gross_cents, currency,
      original_net_cents, category, format, file_name, file_type, file_sha256, created_at, updated_at)
      VALUES (?, 'paid', ?, ?, ?, ?, ?, ?, ?, ?, ?, 'other', 'r.pdf', 'application/pdf', ?, NOW(), NOW())`,
    [supplierId, more.kind ?? 'invoice', `R-${n}`, issueDate, net, tax, net + tax, more.currency ?? 'EUR', more.originalNet ?? null, more.category ?? 'hosting', String(n).padStart(64, '0')]) as { insertId: number }
    return result.insertId
  }

  beforeAll(async () => {
    await resetDatabase()
    await startServer()
    client = await loggedIn()
  }, 60000)
  afterAll(stopServer)

  it('computes the § 13b months and records a filed return', async () => {
    const us = (await sql(`INSERT INTO suppliers (name, country, created_at) VALUES ('Vercel Inc.', 'US', NOW())`) as { insertId: number }).insertId
    const ie = (await sql(`INSERT INTO suppliers (name, country, created_at) VALUES ('Irish Ltd', 'IE', NOW())`) as { insertId: number }).insertId
    const de = (await sql(`INSERT INTO suppliers (name, country, created_at) VALUES ('STRATO GmbH', 'DE', NOW())`) as { insertId: number }).insertId
    // The official rate is typed in first, so the page does not ask the ECB in the test.
    expect((await send('PUT', '/api/erp/vat/rates', { currency: 'USD', period: '2025-11', rate: '1,1560' })).status).toBe(200)
    expect((await send('PUT', '/api/erp/vat/rates', { currency: 'USD', period: '2025-11', rate: 'x' })).json.statusMessage).toContain('Kurs als Zahl')
    const vercel = await invoice(us, '2025-11-27', 1847, 0, { currency: 'USD', originalNet: 2000 })
    await invoice(ie, '2025-11-03', 10000, 0, { category: 'software' })
    await invoice(de, '2025-11-30', 1420, 270)
    await invoice(us, '2025-10-01', 5000, 0, { category: 'hardware' })

    const first = await vat(2025)
    expect(first.vat.months.map(m => m.period)).toEqual(['2025-11'])
    // 20,00 USD / 1,156 = 17,30 €; EU: 100,00 €.
    expect(first.vat.months[0]!.fields).toEqual({ kz46: 100, kz47: 1900, kz84: 17, kz85: 329, kz83: 2229 })
    expect(first.vat.rates).toEqual([{ currency: 'USD', period: '2025-11', rate: 1.156, source: 'manual' }])
    expect(first.vat.review).toHaveLength(3)

    // The hardware from the US was a service after all.
    const hardwareId = (await sql(`SELECT id FROM incoming_invoices WHERE issue_date = '2025-10-01'`) as { id: number }[])[0]!.id
    expect((await send('PUT', `/api/erp/vat/invoices/${hardwareId}`, { vatCase: 'foreign' })).status).toBe(200)
    expect((await send('PUT', `/api/erp/vat/invoices/${hardwareId}`, { vatCase: 'other' })).status).toBe(422)
    expect((await vat(2025)).vat.months.map(m => m.period)).toEqual(['2025-10', '2025-11'])

    expect((await send('POST', '/api/erp/vat/returns', { period: '2025-11', filedOn: '2025-12-09' })).json.message).toBe('Voranmeldung November 2025 als abgegeben vermerkt.')
    expect((await send('POST', '/api/erp/vat/returns', { period: '2025-09', filedOn: '2025-12-09' })).json.statusMessage).toBe('Für diesen Monat gibt es nichts zu melden.')
    expect((await vat(2025)).vat.months.find(m => m.period === '2025-11')).toMatchObject({ changedSinceFiling: false })

    // Setting Vercel's invoice to "none" changes November after filing: a correction is due.
    expect((await send('PUT', `/api/erp/vat/invoices/${vercel}`, { vatCase: 'none' })).status).toBe(200)
    const changed = (await vat(2025)).vat.months.find(m => m.period === '2025-11')!
    expect(changed).toMatchObject({ changedSinceFiling: true, fields: { kz84: 0, kz83: 1900 } })
    expect((await send('POST', '/api/erp/vat/returns', { period: '2025-11', filedOn: '2025-12-10' })).json.message).toBe('Berichtigte Voranmeldung November 2025 als abgegeben vermerkt.')

    // Claude reads the same months over MCP, with the unit in each Kennzahl's name.
    const [user] = await sql("SELECT id FROM users WHERE username = 'christian'") as { id: number }[]
    const token = await accessToken(user!.id, 'erp:read')
    expect(await toolNames(token)).toContain('get_vat_return')
    const mcp = (await callTool(token, 'get_vat_return', { year: 2025 })).structuredContent as { months: Record<string, unknown>[] }
    expect(mcp.months.find(m => m.period === '2025-11')).toMatchObject({ kz46Euro: 100, kz47Cents: 1900, kz84Euro: 0, kz83Cents: 1900, changedSinceFiling: false, label: 'November 2025' })
    expect((mcp.months.find(m => m.period === '2025-11')!.filed as { corrected: boolean, kz85Cents: number }[]).map(f => [f.corrected, f.kz85Cents])).toEqual([[false, 329], [true, 0]])

    // Paying: November was filed twice, last with Kz 83 = 19,00 €.
    const pay = (body: Record<string, unknown>) => send('POST', '/api/erp/vat/payments', { period: '2025-11', paidOn: '2025-12-12', amount: '10,00', paidFrom: 'business', ...body })
    expect((await pay({})).json.message).toBe('Zahlung von 10,00\u00a0€ für November 2025 vermerkt.')
    expect((await pay({ period: '2025-09' })).json.statusMessage).toBe('Für diesen Monat gibt es keine Voranmeldung.')
    expect((await pay({ paidOn: '2025-10-31' })).json.statusMessage).toBe('Die Zahlung kann nicht vor dem Monat selbst liegen.')
    expect((await pay({ paidFrom: 'cash' })).status).toBe(422)
    const half = (await vat(2025)).vat.months.find(m => m.period === '2025-11') as unknown as { payment: Record<string, number>, payments: { id: number }[] }
    expect(half.payment).toEqual({ dueCents: 1900, paidCents: 1000, openCents: 900 })
    const drafts = await accessToken(user!.id, 'erp:read erp:draft')
    expect(await toolNames(token)).not.toContain('record_vat_payment')
    expect(await toolNames(drafts)).toContain('record_vat_payment')
    expect((await callTool(drafts, 'record_vat_payment', { period: '2025-11', paidOn: '2025-12-15', amount: 9, paidFrom: 'private' })).structuredContent).toMatchObject({ created: 'vat_payment', amountCents: 900 })
    expect((await callTool(drafts, 'record_vat_payment', { period: '2025-09', paidOn: '2025-12-15', amount: 9, paidFrom: 'private' })).isError).toBe(true)
    const paid = (await callTool(token, 'get_vat_return', { year: 2025 })).structuredContent as { months: Record<string, unknown>[] }
    expect(paid.months.find(m => m.period === '2025-11')).toMatchObject({ dueCents: 1900, paidCents: 1900, openCents: 0 })
    // A transfer confirmation attached to a payment noted by hand, handed out as uploaded.
    const upload = (fields: Record<string, string>, data: Buffer, name = 'ueberweisung.pdf') => {
      const body = new FormData()
      for (const [k, v] of Object.entries(fields)) body.append(k, v)
      body.append('file', new Blob([new Uint8Array(data)]), name)
      return fetch(`${BASE}/api/erp/vat/payments/receipt`, { method: 'POST', body, headers: { cookie: client.cookie, 'x-csrf-token': client.csrf } })
    }
    const pdf = Buffer.from('%PDF-1.4\n% confirmation\n')
    const paymentId = String(half.payments[0]!.id)
    expect((await upload({ paymentId }, Buffer.from('not a receipt'))).status).toBe(422)
    expect(await (await upload({ paymentId }, pdf)).json()).toEqual({ message: 'Überweisungsbestätigung angehängt.' })
    expect((await upload({ paymentId: '999999' }, pdf)).status).toBe(422)
    const receipt = await client.request(`/api/erp/vat/payments/${paymentId}/receipt`)
    expect(receipt.headers.get('content-type')).toContain('application/pdf')
    expect(Buffer.from(await receipt.arrayBuffer())).toEqual(pdf)
    const withReceipt = (await vat(2025)).vat.months.find(m => m.period === '2025-11') as unknown as { payments: { id: number, receiptName: string | null }[] }
    expect(withReceipt.payments.find(p => p.id === half.payments[0]!.id)?.receiptName).toBe('ueberweisung.pdf')

    expect((await send('DELETE', `/api/erp/vat/payments/${half.payments[0]!.id}`)).json.message).toBe('Zahlung entfernt.')
    expect((await send('DELETE', `/api/erp/vat/payments/${half.payments[0]!.id}`)).status).toBe(422)
    expect(((await vat(2025)).vat.months.find(m => m.period === '2025-11') as unknown as { payment: Record<string, number> }).payment.openCents).toBe(1000)

    // Filed returns are kept as filed.
    await expect(sql('UPDATE vat_returns SET filed_on = ?', ['2025-12-11'])).rejects.toThrow()
    await expect(sql('DELETE FROM vat_returns')).rejects.toThrow()
  })

  it('computes the tax of a dollar invoice before the debit, and does not take unknown euros for "no VAT"', async () => {
    expect((await send('PUT', '/api/erp/vat/rates', { currency: 'USD', period: '2024-12', rate: '1,0000' })).status).toBe(200)
    const us = (await sql(`INSERT INTO suppliers (name, country, created_at) VALUES ('Early Inc.', 'US', NOW())`) as { insertId: number }).insertId
    await sql(`UPDATE incoming_invoices SET status = 'open' WHERE id = ?`, [await invoice(us, '2024-12-28', 0, 0, { currency: 'USD', originalNet: 2000 })])
    const charged = await invoice(us, '2024-12-27', 0, 0, { currency: 'USD', originalNet: 2000 })
    await sql(`UPDATE incoming_invoices SET status = 'open', original_tax_cents = 380 WHERE id = ?`, [charged])
    const { vat: year } = await vat(2024)
    // Only the invoice without VAT counts: 20,00 USD at the official rate.
    expect(year.months.map(m => [m.period, m.fields.kz84, m.fields.kz85])).toEqual([['2024-12', 20, 380]])
    expect(year.review.map(r => r.invoice.id)).toContain(charged)
  })

  it('proposes the case chosen before for the supplier and for a credit note\'s invoice', async () => {
    const google = (await sql(`INSERT INTO suppliers (name, country, created_at) VALUES ('Google Commerce Limited', NULL, NOW())`) as { insertId: number }).insertId
    const august = await invoice(google, '2023-08-30', 9000, 1710, { category: 'software' })
    const september = await invoice(google, '2023-09-30', 9000, 1710, { category: 'software' })
    // Without a country and with VAT on the invoice, the ERP asks instead of hiding it.
    expect((await vat(2023)).vat.review.map(r => r.invoice.id)).toEqual([august, september])
    expect((await send('PUT', `/api/erp/vat/invoices/${august}`, { vatCase: 'eu' })).status).toBe(200)
    // September follows August's choice, without asking again.
    let year = (await vat(2023)).vat
    expect(year.months.map(m => [m.period, m.fields.kz46, m.fields.kz47])).toEqual([['2023-08', 90, 1710], ['2023-09', 90, 1710]])
    expect(year.review).toEqual([])
    // A credit note follows its own invoice (August, Abs. 1), not the supplier's latest choice (September, none).
    await send('PUT', `/api/erp/vat/invoices/${september}`, { vatCase: 'none' })
    const credit = await invoice(google, '2023-10-05', 0, 1710, { kind: 'credit', category: 'software' })
    await sql('UPDATE incoming_invoices SET related_incoming_id = ? WHERE id = ?', [august, credit])
    year = (await vat(2023)).vat
    expect(year.foreign.find(f => f.invoice.id === credit)?.suggestion).toMatchObject({ vatCase: 'eu', sure: true })
    expect(year.months.map(m => m.period)).toEqual(['2023-08', '2023-10'])
  })
})
