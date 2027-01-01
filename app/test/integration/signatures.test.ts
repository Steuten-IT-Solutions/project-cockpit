import { execFileSync } from 'node:child_process'
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { SignatureDetail, SignatureSummary } from '../../shared/types/erp'
import { type Client, loggedIn } from './client'
import { accessToken, callTool, toolNames } from './mcp-tools'
import { resetDatabase, sql, startServer, stopServer } from './setup'

// Signing on site end to end: prepare, send the papers, sign, PDF with everything.

const dir = mkdtempSync(join(tmpdir(), 'cockpit-sign-'))
const mails = join(dir, 'mails')
const sendmail = join(dir, 'sendmail')
const LINE = { name: 'Beratung', description: '', quantity: '2', unit: 'HUR', price: '90,00', vatRate: 0 }
const INK = [[[200, 600], [700, 200], [1200, 800], [2000, 400]], [[2400, 300]]]
const SIGN = { signerName: 'Erika Muster', place: 'Berlin', strokes: INK, receiptStrokes: INK }

describe('signatures on site', () => {
  let client: Client
  let company = 0
  let person = 0
  const send = async (method: string, path: string, body?: unknown) => {
    const response = await client.request(path, { method, body: body === undefined ? undefined : JSON.stringify(body) })
    return { status: response.status, json: await response.json() as Record<string, unknown> }
  }
  const pdfText = async (path: string) => {
    const response = await client.request(path)
    expect(response.status).toBe(200)
    return execFileSync('pdftotext', ['-layout', '-', '-'], { input: Buffer.from(await response.arrayBuffer()) }).toString().replace(/\s+/g, ' ')
  }
  const find = async (id: unknown) => (await client.json<{ signature: SignatureDetail }>(`/api/erp/signatures/${id}`)).signature
  const quoteFor = async (customerId: number) => {
    const id = (await send('POST', '/api/erp/sales', { kind: 'quote', customerId, lines: [LINE] })).json.id as number
    expect((await send('POST', `/api/erp/sales/${id}/issue`)).status).toBe(200)
    return id
  }

  beforeAll(async () => {
    writeFileSync(sendmail, `#!/bin/sh\ncat >> "${mails}"\necho "----" >> "${mails}"\n`)
    chmodSync(sendmail, 0o755)
    await resetDatabase()
    await startServer({ NUXT_MAIL_SENDMAIL: sendmail, NUXT_ERP_PHP_DIR: join(import.meta.dirname, '../../..') })
    client = await loggedIn()
    await send('PUT', '/api/erp/settings', { name: 'Steuten IT Solutions', ownerName: 'Christian Steuten', street: 'Musterweg 1', postcode: '48143', city: 'Münster', country: 'DE', email: 'info@example.org',
      vatId: 'DE463748776', iban: 'DE89 3704 0044 0532 0130 00', smallBusiness: true, paymentDays: 14, mailFrom: 'Steuten IT Solutions <info@example.org>', termsText: '# 1. Geltung\nDiese Bedingungen gelten.' })
    company = (await send('POST', '/api/erp/customers', { kind: 'business', name: 'Kunde GmbH', street: 'Weg 2', postcode: '10115', city: 'Berlin' })).json.id as number
    person = (await send('POST', '/api/erp/customers', { kind: 'private', name: 'Erika Muster', street: 'Weg 4', postcode: '10115', city: 'Berlin', email: 'erika@example.org' })).json.id as number
  }, 60000)
  afterAll(stopServer)

  it('accepts a quote with the signature of a company and then never changes it', async () => {
    const draft = (await send('POST', '/api/erp/sales', { kind: 'quote', customerId: company, lines: [LINE] })).json.id
    expect((await send('POST', '/api/erp/signatures', { documentId: draft })).json.statusMessage).toContain('zuerst aus')
    const quote = await quoteFor(company)
    const id = (await send('POST', '/api/erp/signatures', { documentId: quote })).json.id
    expect(await find(id)).toMatchObject({ kind: 'document', withdrawal: false, signedAt: null, customerId: company })
    expect((await client.request(`/api/erp/signatures/${id}/file?part=signed`)).status).toBe(404)
    expect((await send('POST', `/api/erp/signatures/${id}/sign`, { ...SIGN, strokes: [[[5, 5]]] })).status).toBe(422)
    expect((await send('POST', `/api/erp/signatures/${id}/sign`, { ...SIGN, termsFuture: true })).status).toBe(200)
    expect((await client.json<{ document: { status: string } }>(`/api/erp/sales/${quote}`)).document.status).toBe('accepted')
    const text = await pdfText(`/api/erp/signatures/${id}/file?part=signed`)
    expect(text).toMatch(/Angebot.*Ich nehme das Angebot A-\d{4}-0001.*künftige Aufträge.*Erika Muster · Berlin.*1\. Geltung/)
    expect(text).not.toContain('Widerruf')
    expect((await send('POST', `/api/erp/signatures/${id}/sign`, SIGN)).json.statusMessage).toBe('Hier wurde schon unterschrieben.')
    expect((await send('DELETE', `/api/erp/signatures/${id}`)).status).toBe(422)
    await expect(sql('UPDATE signatures SET place = \'x\' WHERE id = ?', [id])).rejects.toThrow()
    await expect(sql('DELETE FROM signatures WHERE id = ?', [id])).rejects.toThrow()
    // The next one knows that these terms already count for future orders.
    const next = (await send('POST', '/api/erp/signatures', { customerId: company, kind: 'job', subject: 'Drucker', price: '90 €' })).json.id
    expect((await find(next)).termsAgreedAt).not.toBeNull()
    expect((await send('DELETE', `/api/erp/signatures/${next}`)).status).toBe(200)
  })

  it('gives a private customer the papers before an order without a quote', async () => {
    const id = (await send('POST', '/api/erp/signatures', { customerId: person, kind: 'job', subject: 'Laptop einrichten', price: '90,00 € je Stunde' })).json.id
    expect(await find(id)).toMatchObject({ withdrawal: true, papersSentAt: null })
    const order = await pdfText(`/api/erp/signatures/${id}/file?part=order`)
    expect(order).toMatch(/Laptop einrichten.*90,00 € je Stunde.*§ 19 UStG.*14 Tagen/)
    expect(order).not.toContain('nicht verlangt')
    expect((await send('POST', `/api/erp/signatures/${id}/sign`, { ...SIGN, delivery: 'email' })).json.statusMessage).toContain('zuerst per E-Mail')
    expect((await send('POST', `/api/erp/signatures/${id}/send`, { to: 'erika@example.org' })).json.message).toBe('Unterlagen an erika@example.org gesendet.')
    const papers = readFileSync(mails, 'utf8').split('----\n').at(-2)!
    for (const name of ['Auftrag.pdf', 'AGB_', 'Widerrufsbelehrung.pdf']) expect(papers).toContain(name)
    expect((await send('POST', `/api/erp/signatures/${id}/sign`, { ...SIGN, delivery: 'email', receiptStrokes: [] })).status).toBe(422)
    const signed = await send('POST', `/api/erp/signatures/${id}/sign`, { ...SIGN, delivery: 'email', earlyStart: true })
    expect(signed.json.message).toBe('Unterschrieben. Die Kopie ging an erika@example.org.')
    expect(readFileSync(mails, 'utf8').split('----\n').at(-2)!).toContain(`Auftrag_unterschrieben_${id}.pdf`)
    const text = await pdfText(`/api/erp/signatures/${id}/file?part=signed`)
    expect(text).toMatch(/Ich verlange ausdrücklich.*Empfang der Widerrufsbelehrung.*per E-Mail erhalten.*Muster-Widerrufsformular/)
    expect(await find(id)).toMatchObject({ earlyStart: true, termsFuture: false, delivery: 'email' })
    expect((await find(id)).copySentAt).not.toBeNull()
  })

  it('takes paper, and the terms alone without a withdrawal notice', async () => {
    const quote = await quoteFor(person)
    const id = (await send('POST', '/api/erp/signatures', { documentId: quote })).json.id
    expect((await send('POST', `/api/erp/signatures/${id}/sign`, { ...SIGN, delivery: 'paper' })).json.message).toBe('Unterschrieben und gespeichert.')
    expect(await pdfText(`/api/erp/signatures/${id}/file?part=signed`)).toMatch(/nicht verlangt.*auf Papier erhalten/)
    const terms = (await send('POST', '/api/erp/signatures', { customerId: person, kind: 'terms' })).json.id
    expect((await send('POST', `/api/erp/signatures/${terms}/sign`, SIGN)).status).toBe(200)
    expect(await find(terms)).toMatchObject({ withdrawal: false, termsFuture: true })
  })

  it('offers the MCP tools', async () => {
    const [user] = await sql("SELECT id FROM users WHERE username = 'christian'") as { id: number }[]
    const reader = await accessToken(user!.id)
    const writer = await accessToken(user!.id, 'erp:read erp:draft')
    expect(await toolNames(reader)).not.toContain('prepare_signature')
    const list = (await callTool(reader, 'list_signatures', { customerId: person })).structuredContent!.signatures as SignatureSummary[]
    expect(list).toHaveLength(3)
    expect((await callTool(reader, 'get_document', { kind: 'signature_pdf', id: list[0]!.id })).content.map(c => c.text ?? '').join(' ')).toContain('Vereinbarung')
    expect((await callTool(writer, 'prepare_signature', { customerId: company, kind: 'job' })).content[0]!.text).toContain('beschreibe')
    expect((await callTool(writer, 'prepare_signature', { customerId: company, kind: 'job', subject: 'WLAN', price: '90 €' })).structuredContent).toMatchObject({ created: 'signature' })
  })
})
