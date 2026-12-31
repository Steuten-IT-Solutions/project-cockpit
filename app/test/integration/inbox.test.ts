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

  it('takes a file over the one-time link and enters it as an incoming invoice', async () => {
    const [user] = await sql("SELECT id FROM users WHERE username = 'christian'") as { id: number }[]
    const reader = await accessToken(user!.id)
    const writer = await accessToken(user!.id, 'erp:read erp:draft')
    for (const name of ['create_upload_link', 'record_incoming_invoice']) {
      expect(await toolNames(reader)).not.toContain(name)
      expect(await toolNames(writer)).toContain(name)
    }
    const send = async (authorization: string | null, content?: Buffer, name = 'kabel.pdf') => {
      const form = new FormData()
      if (content === undefined) form.append('note', 'keine Datei')
      else form.append('file', new Blob([new Uint8Array(content)]), name)
      const response = await fetch(`${BASE}/mcp/upload`, { method: 'POST', body: form, headers: authorization === null ? {} : { authorization } })
      return { status: response.status, json: await response.json() as Record<string, any> } // eslint-disable-line @typescript-eslint/no-explicit-any -- answers of several shapes
    }
    const link = async () => {
      const answer = (await callTool(writer, 'create_upload_link')).structuredContent!
      expect(answer.url).toBe(`${BASE}/mcp/upload`)
      return (answer.header as string).replace('Authorization: ', '')
    }
    // Bigger than what a model could write out as base64.
    const pdf = Buffer.concat([Buffer.from('%PDF-1.4\n% Kabel\n'), Buffer.alloc(300_000, 0x20), Buffer.from('\n%%EOF\n')])

    // Neither nothing nor the access token of the connection opens the upload, nor the upload token /mcp.
    expect((await send(null, pdf)).status).toBe(401)
    expect((await send(`Bearer ${writer}`, pdf)).status).toBe(401)
    const first = await link()
    expect((await fetch(`${BASE}/mcp`, { method: 'POST', headers: { 'authorization': first, 'content-type': 'application/json' }, body: '{}' })).status).toBe(401)
    // A request without a file does not cost the link; a file does.
    expect((await send(first)).status).toBe(422)
    const sent = await send(first, pdf)
    expect(sent).toMatchObject({ status: 200, json: { area: 'incoming', done: false, next: 'incoming-enter', waitingFileId: expect.any(Number) } })
    expect((await send(first, pdf)).status).toBe(401)
    expect((await send(await link(), Buffer.from('hallo'), 'x.txt')).json.message).toContain('keinem Bereich')
    const expired = await link()
    await sql("UPDATE oauth_tokens SET expires_at = '2026-01-01 00:00:00' WHERE kind = 'upload' AND used_at IS NULL")
    expect((await send(expired, pdf)).status).toBe(401)
    // Ending the connection ends its links.
    const revoked = await link()
    await sql("UPDATE oauth_grants g JOIN oauth_tokens t ON t.grant_id = g.id SET g.revoked_at = UTC_TIMESTAMP() WHERE t.kind = 'upload'")
    expect((await send(revoked, pdf)).status).toBe(401)

    const drafts = await accessToken(user!.id, 'erp:read erp:draft')
    const values = { fileId: sent.json.waitingFileId, supplierName: 'Kabel GmbH', number: 'K-1', description: 'Kaltgerätekabel, 3 m', issueDate: '2026-09-15', net: 8.39, tax: 1.6, category: 'hardware' }
    const refusal = async (change: Record<string, unknown>) => (await callTool(drafts, 'record_incoming_invoice', { ...values, ...change })).content[0]!.text
    expect(await refusal({ supplierId: 1 })).toContain('entweder')
    expect(await refusal({ net: 8.395 })).toContain('Nachkommastellen')
    expect(await refusal({ category: 'quatsch' })).toContain('Kategorie')
    expect(await refusal({ description: ' ' })).toContain('gekauft')
    expect(await refusal({ euroGross: 9 })).toContain('Fremdwährung')
    expect(await refusal({ fileId: 9999 })).toContain('wartet nicht')
    const entered = (await callTool(drafts, 'record_incoming_invoice', values)).structuredContent!
    expect(entered).toMatchObject({ created: 'incoming_invoice', eInvoice: false, newSupplier: true, warnings: [],
      invoice: { supplierName: 'Kabel GmbH', number: 'K-1', description: 'Kaltgerätekabel, 3 m', status: 'open', netCents: 839, taxCents: 160, grossCents: 999, fileName: 'kabel.pdf' } })
    expect((await sql('SELECT status, incoming_invoice_id AS id FROM incoming_mail_files WHERE id = ?', [values.fileId]) as unknown[])[0]).toEqual({ status: 'booked', id: entered.id })
    expect((await sql('SELECT OCTET_LENGTH(content) AS n FROM incoming_invoice_files WHERE incoming_invoice_id = ?', [entered.id]) as { n: number }[])[0]!.n).toBe(pdf.length)
    // Entered once only, and the payment follows with its own tool.
    expect(await refusal({})).toContain('wartet nicht')
    expect((await callTool(drafts, 'set_incoming_payment', { id: entered.id, paidOn: '2026-09-15', amount: 9.49, paidFrom: 'private' })).structuredContent!.after).toMatchObject({ status: 'paid', paidCents: 949 })
  })
})
