import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import mysql from 'mysql2/promise'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { yearDepreciation } from '../../server/lib/erp/assets'
import { type Client, loggedIn } from './client'
import { accessToken, callTool, toolNames } from './mcp-tools'
import { databaseUrl, resetDatabase, sql, startServer, stopServer } from './setup'

// The page "Anlagen": assets from incoming invoices and from private property, their
// depreciation per year and what the EÜR takes from them (yearDepreciation).

describe('fixed assets', () => {
  let client: Client
  const send = async (method: string, path: string, body?: unknown) => {
    const response = await client.request(path, { method, body: body === undefined ? undefined : JSON.stringify(body) })
    return { status: response.status, json: await response.json() as Record<string, unknown> }
  }
  let n = 0
  const invoice = async (supplierId: number, issueDate: string, net: number, tax: number, more: { kind?: string, category?: string, status?: string } = {}) => {
    n++
    const result = await sql(`INSERT INTO incoming_invoices (supplier_id, status, kind, number, issue_date, net_cents, tax_cents, gross_cents, currency,
      category, format, file_name, file_type, file_sha256, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'EUR', ?, 'other', 'r.pdf', 'application/pdf', ?, NOW(), NOW())`,
    [supplierId, more.status ?? 'paid', more.kind ?? 'invoice', `A-${n}`, issueDate, net, tax, net + tax, more.category ?? 'hardware', String(n).padStart(64, 'a')]) as { insertId: number }
    return result.insertId
  }
  const form = (more: Record<string, unknown> = {}) => ({
    name: 'Laptop', kind: 'tangible', origin: 'purchase', incomingInvoiceId: '', acquiredOn: '2026-07-01', cost: '1.499,00', net: '1.259,66',
    method: 'digital', usefulLife: '', privateShare: '', disposedOn: '', disposalKind: '', proceeds: '', note: '', ...more,
  })

  beforeAll(async () => {
    await resetDatabase()
    await startServer()
    client = await loggedIn()
  }, 60000)
  afterAll(stopServer)

  it('takes over an invoice, computes the year and keeps the EÜR from counting it twice', async () => {
    const supplier = (await sql(`INSERT INTO suppliers (name, country, created_at) VALUES ('Cyberport GmbH', 'DE', NOW())`) as { insertId: number }).insertId
    const laptop = await invoice(supplier, '2026-07-01', 125966, 23934)
    const cable = await invoice(supplier, '2026-07-02', 2000, 380)
    const credit = await invoice(supplier, '2026-07-03', 30000, 5700, { kind: 'credit' })

    // Only invoices over 250 € net are offered, with the suggested method.
    const before = (await send('GET', '/api/erp/assets?year=2026')).json as { candidates: { id: number, suggestion: string }[] }
    expect(before.candidates.map(c => c.id)).toEqual([laptop])
    expect(before.candidates[0]!.suggestion).toBe('digital')

    expect((await send('POST', '/api/erp/assets', form({ incomingInvoiceId: String(credit) }))).json.statusMessage).toContain('Gutschrift')
    expect((await send('POST', '/api/erp/assets', form({ incomingInvoiceId: String(laptop), cost: '1.500,00' }))).json.statusMessage).toContain('mehr als die Rechnung')
    expect((await send('POST', '/api/erp/assets', form({ method: 'gwg' }))).json.statusMessage).toContain('800 € netto')
    const created = await send('POST', '/api/erp/assets', form({ incomingInvoiceId: String(laptop), privateShare: '10' }))
    expect(created.status).toBe(200)
    const laptopAsset = created.json.id as number

    // A monitor from private property, brought in when the business started.
    const monitor = await send('POST', '/api/erp/assets', form({ name: 'Monitor', origin: 'contribution', acquiredOn: '2026-06-01', cost: '300,00', net: '300,00', method: 'gwg' }))
    expect(monitor.status).toBe(200)
    // A desk, written off over 13 years from July.
    expect((await send('POST', '/api/erp/assets', form({ name: 'Schreibtisch', acquiredOn: '2026-07-15', cost: '1.560,00', net: '1.560,00', method: 'linear', usefulLife: '13' }))).status).toBe(200)

    const year = (await send('GET', '/api/erp/assets?year=2026')).json as { depreciation: { totals: Record<string, number>, assets: unknown[] }, candidates: unknown[] }
    expect(year.depreciation.assets).toHaveLength(3)
    // Desk: 1.560 € × 6 / 156 months = 60 €.
    expect(year.depreciation.totals).toEqual({ tangibleCents: 149900 + 6000, intangibleCents: 0, gwgCents: 30000, poolCents: 0, disposalBookCents: 0, proceedsCents: 0, privateUseCents: 14990, bookEndCents: 150000 })
    expect(year.candidates).toEqual([])

    const pool = mysql.createPool({ uri: databaseUrl })
    try {
      const euer = await yearDepreciation(pool, 2026)
      expect(euer.capitalized).toEqual([{ incomingInvoiceId: laptop, cents: 149900 }])
      expect(euer.capitalized.some(c => c.incomingInvoiceId === cable)).toBe(false)
      expect((await yearDepreciation(pool, 2027)).totals.tangibleCents).toBe(12000)
    }
    finally {
      await pool.end()
    }

    // Sold in 2027: the laptop leaves with its proceeds.
    expect((await send('PUT', `/api/erp/assets/${laptopAsset}`, form({ incomingInvoiceId: String(laptop), disposedOn: '2027-03-01', disposalKind: 'sold', proceeds: '400' }))).status).toBe(200)
    const detail = (await send('GET', `/api/erp/assets/${laptopAsset}`)).json as { schedule: { year: number, proceedsCents: number }[], invoice: { id: number } }
    expect(detail.invoice.id).toBe(laptop)
    expect(detail.schedule.map(y => [y.year, y.proceedsCents])).toEqual([[2026, 0], [2027, 40000]])

    // The export for the tax adviser carries the Anlagenverzeichnis of the year.
    const zipFile = join(mkdtempSync(join(tmpdir(), 'assets-')), 'export.zip')
    writeFileSync(zipFile, Buffer.from(await (await client.request('/api/erp/export?from=2026-01-01&to=2026-12-31')).arrayBuffer()))
    const list = execFileSync('unzip', ['-p', zipFile, 'anlagenverzeichnis.csv']).toString()
    expect(list).toContain('Schreibtisch')
    expect(list).toContain('Aus Privatbesitz eingelegt')

    expect((await send('DELETE', `/api/erp/assets/${laptopAsset}`)).status).toBe(200)
    expect((await send('GET', `/api/erp/assets/${laptopAsset}`)).status).toBe(404)
    expect((await send('GET', '/api/erp/assets?year=2026')).json.candidates).toHaveLength(1)
  })

  it('lists and adds assets over MCP', async () => {
    const [user] = await sql("SELECT id FROM users WHERE username = 'christian'") as { id: number }[]
    const read = await accessToken(user!.id, 'erp:read')
    const drafts = await accessToken(user!.id, 'erp:read erp:draft')
    expect(await toolNames(read)).toContain('list_assets')
    expect(await toolNames(read)).not.toContain('create_asset')
    expect(await toolNames(drafts)).toContain('create_asset')

    const stand = { name: 'vivo Monitorständer', kind: 'tangible', origin: 'contribution', acquiredOn: '2026-06-01', cost: 60.06, net: 60.06, method: 'gwg', note: 'Einlage' }
    expect((await callTool(drafts, 'create_asset', { ...stand, method: 'linear' })).isError).toBe(true)
    const created = await callTool(drafts, 'create_asset', stand)
    expect(created.structuredContent).toMatchObject({ created: 'asset', costCents: 6006, costEur: '60,06\u00a0€' })
    const list = (await callTool(read, 'list_assets', { year: 2026 })).structuredContent as { assets: { name: string }[], totals: { gwgCents: number } }
    expect(list.assets.map(a => a.name)).toContain('vivo Monitorständer')
    expect(list.totals.gwgCents).toBeGreaterThanOrEqual(6006)
  })
})
