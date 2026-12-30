import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type Client, loggedIn } from './client'
import { accessToken, callTool, toolNames } from './mcp-tools'
import { resetDatabase, sql, startServer, stopServer } from './setup'

// Business trips with the private car: page, EÜR, export and MCP tools.

describe('Fahrten', () => {
  let client: Client
  const send = async (method: string, path: string, body?: unknown) => {
    const response = await client.request(path, { method, body: body === undefined ? undefined : JSON.stringify(body) })
    return { status: response.status, json: await response.json() as Record<string, unknown> }
  }
  const trip = { tripOn: '2026-11-05', customerId: 1, destination: 'Weg 2, Berlin', purpose: 'Einrichtung', km: '20', roundTrip: true }

  beforeAll(async () => {
    await resetDatabase()
    await startServer()
    client = await loggedIn()
    await sql(`INSERT INTO customers (id, kind, name, street, postcode, city, country, created_at) VALUES (1, 'business', 'Verein e. V.', 'Weg 2', '10115', 'Berlin', 'DE', NOW())`)
  }, 60000)
  afterAll(stopServer)

  it('records, corrects and deletes trips and counts them in the EÜR', async () => {
    expect((await send('POST', '/api/erp/trips', { ...trip, purpose: '' })).status).toBe(422)
    expect((await send('POST', '/api/erp/trips', { ...trip, customerId: 99 })).json.statusMessage).toBe('Unbekannter Kunde.')
    const first = await send('POST', '/api/erp/trips', trip)
    expect(first.json.message).toContain('12,00')
    const second = await send('POST', '/api/erp/trips', { ...trip, tripOn: '2026-11-06', customerId: null })
    await send('POST', '/api/erp/trips', { ...trip, tripOn: '2025-11-06' })
    expect((await send('PUT', `/api/erp/trips/${second.json.id as number}`, { ...trip, tripOn: '2026-11-06', customerId: null, km: '10', roundTrip: false })).status).toBe(200)
    const page = (await send('GET', '/api/erp/trips?year=2026')).json
    expect(page.totals).toEqual({ count: 2, metres: 50_000, amountCents: 1500 })
    expect((page.trips as unknown[])[1]).toMatchObject({ customerName: 'Verein e. V.', amountCents: 1200 })

    const { euer } = (await send('GET', '/api/erp/euer?year=2026')).json as unknown as { euer: { result: { expenseCents: number, depositsCents: number } } }
    expect(euer.result).toMatchObject({ expenseCents: 1500, depositsCents: 1500 })

    expect((await send('DELETE', `/api/erp/trips/${second.json.id as number}`)).status).toBe(200)
    expect((await send('DELETE', `/api/erp/trips/${second.json.id as number}`)).status).toBe(422)
  })

  it('is in the export', async () => {
    const response = await client.request('/api/erp/export?from=2026-01-01&to=2026-12-31')
    expect(response.status).toBe(200)
    const file = join(tmpdir(), `trips-${process.pid}.zip`)
    writeFileSync(file, Buffer.from(await response.arrayBuffer()))
    const list = execFileSync('unzip', ['-p', file, 'fahrten.csv']).toString()
    expect(list).toContain('05.11.2026;Verein e. V.;')
    expect(list).toContain(';40,00;0,30;12,00')
    expect(list).not.toContain('2025')
  })

  it('works over MCP', async () => {
    const [user] = await sql("SELECT id FROM users WHERE username = 'christian'") as unknown as { id: number }[]
    const read = await accessToken(user!.id, 'erp:read')
    expect(await toolNames(read)).toContain('list_trips')
    expect(await toolNames(read)).not.toContain('create_trip')
    const write = await accessToken(user!.id, 'erp:read erp:draft')
    expect((await callTool(write, 'create_trip', { tripOn: '2026-11-07', destination: 'Köln', purpose: 'Termin', km: 12.5, roundTrip: true })).structuredContent).toMatchObject({ created: 'trip', amountCents: 750 })
    expect((await callTool(read, 'list_trips', { year: 2026 })).structuredContent).toMatchObject({ totals: { count: 2, amountCents: 1950 } })
  })
})
