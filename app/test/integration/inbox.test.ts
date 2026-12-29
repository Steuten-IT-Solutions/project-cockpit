import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type Client, loggedIn } from './client'
import { accessToken, callTool, toolNames } from './mcp-tools'
import { BASE, resetDatabase, sql, startServer, stopServer } from './setup'

// The Ablage end to end (server/lib/erp/drop.ts): each file goes where its own page would put
// it, unknown files are refused, and the MCP tools do the same.

const BUSINESS_IBAN = 'DE75512108001245126199'
const statement = readFileSync(join(import.meta.dirname, '../unit/fixtures/camt053-v02.xml'), 'utf8')
const businessStatement = statement.replace('DE02120300000000202051', BUSINESS_IBAN)
const receipt = Buffer.from('%PDF-1.4\n% Beleg aus der Ablage\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n')

describe('Ablage', () => {
  let client: Client
  const drop = async (content: string | Buffer, name: string, fields: Record<string, string> = {}) => {
    const form = new FormData()
    form.append('file', new Blob([content]), name)
    for (const [key, value] of Object.entries(fields)) form.append(key, value)
    const response = await fetch(`${BASE}/api/erp/inbox`, { method: 'POST', body: form, headers: { 'cookie': client.cookie, 'x-csrf-token': client.csrf } })
    return { status: response.status, json: await response.json() as Record<string, unknown> }
  }

  beforeAll(async () => {
    await resetDatabase()
    await startServer()
    client = await loggedIn()
    await sql(`INSERT INTO company_settings (id, name, street, postcode, city, country, iban, small_business, payment_days, updated_at)
      VALUES (1, 'Steuten IT Solutions', 'Weg 1', '48143', 'Münster', 'DE', ?, 1, 14, NOW())`, [BUSINESS_IBAN])
  }, 60000)
  afterAll(stopServer)

  it('needs a login (without one, the CSRF check answers first)', async () => {
    expect((await fetch(`${BASE}/api/erp/inbox`, { method: 'POST' })).status).toBe(403)
  })

  it('reads a statement of the business account at once', async () => {
    const result = await drop(businessStatement, 'auszug.xml')
    expect(result.status).toBe(200)
    expect(result.json).toMatchObject({ area: 'bank', done: true, link: '/erp/bank' })
    expect(result.json.message).toContain('Geschäftskonto')
    expect((await sql('SELECT COUNT(*) AS n FROM bank_files') as { n: number }[])[0]!.n).toBe(1)
  })

  it('stores nothing of a private statement and sends it to its page', async () => {
    const result = await drop(statement, 'privat.xml')
    expect(result.json).toMatchObject({ area: 'bank', done: false, next: 'bank-assign' })
    expect((await sql("SELECT COUNT(*) AS n FROM bank_transactions WHERE account_kind = 'private'") as { n: number }[])[0]!.n).toBe(0)
  })

  it('keeps a receipt to be entered under Eingangsrechnungen, once', async () => {
    const result = await drop(receipt, 'tankquittung.pdf')
    expect(result.json).toMatchObject({ area: 'incoming', done: false, next: 'incoming-enter' })
    const [file] = await sql("SELECT id, sender, status FROM incoming_mail_files WHERE file_name = 'tankquittung.pdf'") as { id: number, sender: string, status: string }[]
    expect(file).toMatchObject({ sender: 'Ablage', status: 'new' })
    expect(result.json.link).toBe(`/erp/incoming?erfassen=${file!.id}`)
    expect((await drop(receipt, 'nochmal.pdf')).json.message).toContain('wartet schon')
    const page = await client.request('/api/erp/incoming')
    expect(((await page.json()) as { mailFiles: { id: number }[] }).mailFiles.map(m => m.id)).toContain(file!.id)
  })

  it('enters an XRechnung in UBL syntax at once', async () => {
    const result = await drop(readFileSync(join(import.meta.dirname, '../../../tests/fixtures/ubl-invoice.xml')), 'xrechnung.xml')
    expect(result.status).toBe(200)
    expect(result.json).toMatchObject({ area: 'incoming', done: true })
    const [invoice] = await sql(`SELECT i.id, i.number, i.format, i.gross_cents AS gross, s.name FROM incoming_invoices i JOIN suppliers s ON s.id = i.supplier_id
      WHERE i.file_name = 'xrechnung.xml'`) as { id: number }[]
    expect(invoice).toMatchObject({ number: 'UBL-2026-17', format: 'ubl-xml', gross: 2380, name: 'Muster Cloud GmbH' })
    const detail = await (await client.request(`/api/erp/incoming/${invoice!.id}`)).json() as { parsed: { lines: { name: string }[] } }
    expect(detail.parsed.lines[0]!.name).toBe('Cloud-Lizenz')
  })

  it('refuses files it does not know, and XML that is no e-invoice', async () => {
    const unknown = await drop('Einkaufsliste', 'notiz.txt')
    expect(unknown.status).toBe(422)
    expect(unknown.json.statusMessage).toContain('keinem Bereich')
    expect((await drop('<?xml version="1.0"?><Vertrag/>', 'vertrag.xml')).json.statusMessage).toContain('weder eine E-Rechnung')
    expect((await sql("SELECT COUNT(*) AS n FROM incoming_mail_files WHERE file_name IN ('notiz.txt', 'vertrag.xml')") as { n: number }[])[0]!.n).toBe(0)
  })

  it('offers the same to Claude: drop_file and list_waiting_files', async () => {
    const [user] = await sql("SELECT id FROM users WHERE username = 'christian'") as { id: number }[]
    const reader = await accessToken(user!.id)
    const writer = await accessToken(user!.id, 'erp:read erp:draft')
    expect(await toolNames(reader)).toContain('list_waiting_files')
    expect(await toolNames(reader)).not.toContain('drop_file')
    const other = Buffer.from('%PDF-1.4\n% Beleg von Claude\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n')
    const dropped = await callTool(writer, 'drop_file', { name: 'parken.pdf', contentBase64: other.toString('base64') })
    expect(dropped.structuredContent).toMatchObject({ area: 'incoming', next: 'incoming-enter' })
    const waiting = (await callTool(reader, 'list_waiting_files')).structuredContent!
    expect(waiting.files.map((f: { fileName: string }) => f.fileName)).toEqual(expect.arrayContaining(['tankquittung.pdf', 'parken.pdf']))
    const id = waiting.files.find((f: { fileName: string }) => f.fileName === 'parken.pdf').id
    expect((await callTool(reader, 'get_document', { kind: 'waiting_file', id })).structuredContent).toMatchObject({ name: 'parken.pdf', mimeType: 'application/pdf' })
    expect((await callTool(writer, 'drop_file', { name: 'x.txt', contentBase64: Buffer.from('hallo').toString('base64') })).isError).toBe(true)
  })
})
