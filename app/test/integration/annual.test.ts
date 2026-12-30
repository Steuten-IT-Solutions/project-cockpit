import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { AnnualState } from '../../shared/lib/annual'
import { type Client, loggedIn } from './client'
import { accessToken, callTool, toolNames } from './mcp-tools'
import { resetDatabase, sql, startServer, stopServer } from './setup'

// The yearly returns over ELSTER: what they contain, what stops them, and what happens without
// ERiC on the server (as in CI). ERiC itself is checked by hand, see elster.test.ts.

const SETTINGS = {
  name: 'Muster IT', ownerName: 'Erika Muster', contactName: 'Erika Muster', street: 'Musterweg 1', postcode: '48143', city: 'Münster', country: 'DE',
  email: 'info@example.org', vatId: 'DE463748776', taxNumber: '337/5000/1234', iban: 'DE89 3704 0044 0532 0130 00', smallBusiness: true, paymentDays: 14,
}

describe('yearly returns', () => {
  let client: Client
  const send = async (method: string, path: string, body?: unknown) => {
    const response = await client.request(path, { method, body: body === undefined ? undefined : JSON.stringify(body) })
    return { status: response.status, json: await response.json() as Record<string, unknown> }
  }
  const state = async (year = 2026) => (await send('GET', `/api/erp/annual?year=${year}`)).json as unknown as AnnualState

  beforeAll(async () => {
    await resetDatabase()
    await startServer()
    client = await loggedIn()
    expect((await send('PUT', '/api/erp/settings', SETTINGS)).status).toBe(200)
    await sql(`INSERT INTO suppliers (id, name, country, created_at) VALUES (1, 'Vercel Inc.', 'US', NOW())`)
    await sql(`INSERT INTO incoming_invoices (supplier_id, status, kind, number, issue_date, net_cents, tax_cents, gross_cents, currency,
      category, paid_on, format, file_name, file_type, file_sha256, created_at, updated_at)
      VALUES (1, 'paid', 'invoice', 'V-1', '2026-11-27', 1847, 0, 1847, 'EUR', 'hosting', '2026-11-28', 'other', 'r.pdf', 'application/pdf', ?, NOW(), NOW())`, ['1'.padStart(64, '0')])
  }, 60000)
  afterAll(stopServer)

  it('computes the VAT return and says what is missing', async () => {
    const s = await state()
    expect(s).toMatchObject({ supported: true, dueDate: '2027-08-02', businessType: null, hasCertificate: false })
    // 18,47 € go in as 18 €, but the tax is 19 % of the whole amount; November was not filed.
    expect(s.vat.fields).toEqual({ revenueEuro: 0, euEuro: 0, euTaxCents: 0, otherEuro: 18, otherTaxCents: 351, taxCents: 351, prepaidCents: 0, finalCents: 351 })
    expect(s.vat.blockers).toEqual(['Trag oben die Art deines Betriebs ein.'])
    expect(s.vat.hints.join(' ')).toContain('November 2026')
    expect(s.euer.problems.join(' ')).toContain('einer Rechnung')
    expect((await state(2024)).supported).toBe(false)
  })

  it('keeps the business and sends nothing while something is missing', async () => {
    expect((await send('PUT', '/api/erp/annual', { businessType: 'IT', businessStartedOn: '2999-01-01' })).status).toBe(422)
    expect((await send('PUT', '/api/erp/annual', { businessType: 'IT-Dienstleistungen', businessStartedOn: '2026-06-01' })).status).toBe(200)
    expect(await state()).toMatchObject({ businessType: 'IT-Dienstleistungen', businessStartedOn: '2026-06-01', vat: { blockers: [] } })

    const check = (body: unknown) => send('POST', '/api/erp/annual/check', body)
    expect((await check({ kind: 'income', year: 2026, test: true })).status).toBe(422)
    expect((await check({ kind: 'vat', year: 2026, test: true })).json.statusMessage).toContain('Datenschutzhinweise bestätigen')
    expect((await send('POST', '/api/erp/vat/elster/privacy')).status).toBe(200)
    expect((await send('PUT', '/api/erp/vat/elster', { taxOffice: '5337', manufacturerId: '12345', economicId: '' })).status).toBe(200)
    // Everything is there but ERiC.
    expect((await check({ kind: 'vat', year: 2026, test: true })).json.statusMessage).toBe('ERiC ist auf dem Server nicht eingerichtet (cockpit-setup eric).')
    expect((await send('POST', '/api/erp/annual/send', { kind: 'vat', year: 2026, pin: '', test: true })).json.statusMessage).toContain('PIN')
    expect((await send('POST', '/api/erp/annual/send', { kind: 'vat', year: 2026, pin: '1', test: true })).json.statusMessage).toContain('Zertifikat')
    expect((await state()).transmissions).toEqual([])
  })

  it('keeps transmissions, and a real one makes the next a correction', async () => {
    const add = (kind: string, test: number, ok: number) => sql(`INSERT INTO annual_transmissions (kind, year, test, ok, ticket, fields_json, xml, created_at) VALUES (?, 2026, ?, ?, 't1', '{}', '<Elster>x</Elster>', NOW())`, [kind, test, ok]) as unknown as Promise<{ insertId: number }>
    await add('vat', 1, 1)
    expect((await state()).vat.filed).toBe(false)
    const { insertId } = await add('vat', 0, 1)
    expect(await state()).toMatchObject({ vat: { filed: true }, euer: { filed: false } })
    const xml = await client.request(`/api/erp/annual/transmissions/${insertId}/xml`)
    expect(xml.headers.get('content-disposition')).toContain('umsatzsteuererklaerung-2026.xml')
    expect(await xml.text()).toBe('<Elster>x</Elster>')
    expect((await client.request(`/api/erp/annual/transmissions/${insertId}`)).status).toBe(404)
    await expect(sql('DELETE FROM annual_transmissions')).rejects.toThrow('cannot be deleted')
    await expect(sql('UPDATE annual_transmissions SET ok = 0')).rejects.toThrow('cannot be changed')
  })

  it('works over MCP', async () => {
    const [user] = await sql("SELECT id FROM users WHERE username = 'christian'") as { id: number }[]
    const token = await accessToken(user!.id, 'erp:read')
    expect(await toolNames(token)).toContain('get_annual_returns')
    expect((await callTool(token, 'get_annual_returns', { year: 2026 })).structuredContent).toMatchObject({ dueDate: '2027-08-02', vat: { fields: { taxCents: 351 } } })
  })
})
