import { execFileSync } from 'node:child_process'
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ConfirmationView, ContractWithdrawal, SignatureDetail, SignatureSummary } from '../../shared/types/erp'
import { Client, loggedIn } from './client'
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
    // The range of its own; the order discarded in the test before used up the first number.
    const { number } = await find(id)
    expect(number).toMatch(/^AU-\d{4}-0002$/)
    const order = await pdfText(`/api/erp/signatures/${id}/file?part=order`)
    expect(order).toMatch(/Auftrag AU-\d{4}-0002.*Laptop einrichten.*90,00 € je Stunde.*§ 19 UStG.*14 Tagen/)
    expect(order).not.toContain('nicht verlangt')
    expect((await send('POST', `/api/erp/signatures/${id}/sign`, { ...SIGN, delivery: 'email' })).json.statusMessage).toContain('zuerst per E-Mail')
    expect((await send('POST', `/api/erp/signatures/${id}/send`, { to: 'erika@example.org' })).json.message).toBe('Unterlagen an erika@example.org gesendet.')
    const papers = readFileSync(mails, 'utf8').split('----\n').at(-2)!
    for (const name of [`${number}.pdf`, 'AGB_', 'Widerrufsbelehrung.pdf']) expect(papers).toContain(name)
    expect((await send('POST', `/api/erp/signatures/${id}/sign`, { ...SIGN, delivery: 'email', receiptStrokes: [] })).status).toBe(422)
    const signed = await send('POST', `/api/erp/signatures/${id}/sign`, { ...SIGN, delivery: 'email', earlyStart: true })
    expect(signed.json.message).toBe('Unterschrieben. Die Kopie ging an erika@example.org.')
    expect(readFileSync(mails, 'utf8').split('----\n').at(-2)!).toContain(`${number}_unterschrieben.pdf`)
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

  const lastMail = () => readFileSync(mails, 'utf8').split('----\n')
  /** The link in the newest mail that has one (text parts are quoted-printable or base64). */
  const linkToken = () => {
    for (const mail of lastMail().reverse()) {
      const texts = [mail.replace(/=\r?\n/g, '').replace(/=3D/g, '='), ...mail.split(/\r?\n\r?\n/).map(part => Buffer.from(part, 'base64').toString())]
      for (const text of texts) {
        const found = /bestaetigen\?token=([\w-]{43})/.exec(text)
        if (found) return found[1]!
      }
    }
    throw new Error('no link')
  }

  it('agrees on an hourly rate by link, once per company', async () => {
    const id = (await send('POST', '/api/erp/signatures', { customerId: company, kind: 'rate', price: '90,00 € je Stunde' })).json.id
    expect(await find(id)).toMatchObject({ kind: 'rate', subject: 'Beratung und IT-Support', withdrawal: false })
    expect((await send('POST', `/api/erp/signatures/${id}/link`, { to: 'nope' })).status).toBe(422)
    expect((await send('POST', `/api/erp/signatures/${id}/link`, { to: 'chef@example.org' })).json.message).toContain('chef@example.org')
    const old = linkToken()
    expect((await send('POST', `/api/erp/signatures/${id}/link`, { to: 'chef@example.org' })).status).toBe(200)
    const token = linkToken()
    expect(token).not.toBe(old)
    // The customer has no login; an old or made-up link opens nothing.
    const guest = new Client()
    await guest.session()
    expect((await guest.request(`/api/confirm?token=${old}`)).status).toBe(404)
    expect((await guest.request(`/api/confirm/file?part=order&token=${old}`)).status).toBe(404)
    expect((await guest.request(`/api/erp/signatures/${id}`)).status).toBe(401)
    expect((await guest.json<{ confirmation: ConfirmationView }>(`/api/confirm?token=${token}`)).confirmation).toMatchObject({ kind: 'rate', price: '90,00 € je Stunde', signedAt: null })
    expect((await guest.request(`/bestaetigen?token=${token}`)).status).toBe(200)
    expect((await guest.post('/api/confirm', { token, signerName: '' })).status).toBe(422)
    expect((await guest.post('/api/confirm', { token, signerName: 'Karl Chef' })).status).toBe(200)
    expect((await guest.post('/api/confirm', { token, signerName: 'Karl Chef' })).status).toBe(422)
    expect(await find(id)).toMatchObject({ channel: 'link', signerName: 'Karl Chef', place: null, termsFuture: true })
    expect((await find(id)).copySentAt).not.toBeNull()
    const text = await pdfText(`/api/erp/signatures/${id}/file?part=signed`)
    expect(text).toMatch(/Stundensatz 90,00 € je Stunde.*auf die Minute genau.*verpflichtet mich nicht.*Elektronisch bestätigt von Karl Chef.*chef@example\.org.*1\. Geltung/)
    expect(text).not.toContain('Widerruf')
    expect((await send('POST', `/api/erp/signatures/${id}/link`, { to: 'chef@example.org' })).status).toBe(422)
  })

  it('lets a private customer order by link and withdraw online', async () => {
    const id = (await send('POST', '/api/erp/signatures', { customerId: person, kind: 'job', subject: 'Drucker einrichten', price: '90,00 € je Stunde' })).json.id
    const { number } = await find(id)
    expect((await send('POST', `/api/erp/signatures/${id}/link`, { to: 'erika@example.org' })).status).toBe(200)
    const papers = lastMail().at(-2)!
    for (const name of [`${number}.pdf`, 'AGB_', 'Widerrufsbelehrung.pdf']) expect(papers).toContain(name)
    const token = linkToken()
    const guest = new Client()
    await guest.session()
    const notice = execFileSync('pdftotext', ['-layout', '-', '-'], { input: Buffer.from(await (await guest.request(`/api/confirm/file?part=withdrawal&token=${token}`)).arrayBuffer()) }).toString().replace(/\s+/g, ' ')
    expect(notice).toMatch(/auch online unter http:\/\/[^ ]+\/widerruf ausüben/)
    expect((await guest.post('/api/confirm', { token, signerName: 'Erika Muster', earlyStart: true })).status).toBe(200)
    expect(await pdfText(`/api/erp/signatures/${id}/file?part=signed`)).toMatch(/Ich verlange ausdrücklich.*Elektronisch bestätigt von Erika Muster/)
    // The copy leads back to the order, where it can be withdrawn; sent again it names the withdrawal page.
    const parts = () => lastMail().at(-2)!.split(/\r?\n\r?\n/).map(part => Buffer.from(part, 'base64').toString()).join('\n')
    const sendCopy = () => send('POST', `/api/erp/signatures/${id}/send`, { to: 'erika@example.org' })
    const copy = lastMail().map(mail => mail.split(/\r?\n\r?\n/).map(part => Buffer.from(part, 'base64').toString()).join('\n')).find(mail => mail.includes('vielen Dank für Ihre Bestätigung') && mail.includes('Ihren Auftrag jederzeit ansehen'))!
    expect(copy).toContain(`/bestaetigen?token=${token}`)
    expect(copy).toContain('ansehen und auch widerrufen')
    expect(copy).toContain(`Anbei erhalten Sie Auftrag ${number} mit allen Anlagen`)
    expect((await client.json<{ hits: unknown[] }>(`/api/erp/search?q=${number}`)).hits[0]).toMatchObject({ kind: 'job', title: number, to: `/erp/order?id=${id}` })
    expect((await sendCopy()).status).toBe(200)
    expect(parts()).toMatch(/Hier können Sie den Vertrag widerrufen:\s+http\S+\/widerruf\s/)
    expect((await guest.request(`/widerruf?token=${token}`)).status).toBe(200)
    expect((await guest.post('/api/withdrawal', { token, name: 'Erika Muster', contract: 'Auftrag', email: 'x' })).status).toBe(422)
    const done = await guest.post('/api/withdrawal', { token, name: 'Erika Muster', contract: `Auftrag ${number}`, email: 'erika@example.org' })
    expect(await done.json()).toMatchObject({ receipt: true })
    expect((await find(id)).withdrawnAt).not.toBeNull()
    expect((await sendCopy()).status).toBe(200)
    expect(parts()).not.toContain('Hier können Sie den Vertrag widerrufen')
    // Without the link it is taken as well, but has to be matched by hand.
    expect((await guest.post('/api/withdrawal', { name: 'Erika', contract: 'Laptop', email: 'erika@example.org' })).status).toBe(200)
    const { withdrawals } = await client.json<{ withdrawals: ContractWithdrawal[] }>('/api/erp/signatures')
    expect(withdrawals.map(w => w.signatureId)).toEqual([null, id])
    expect(withdrawals.every(w => w.confirmedAt !== null)).toBe(true)
  })

  it('closes an expired link', async () => {
    const id = (await send('POST', '/api/erp/signatures', { customerId: company, kind: 'terms' })).json.id
    await send('POST', `/api/erp/signatures/${id}/link`, { to: 'chef@example.org' })
    const token = linkToken()
    await sql("UPDATE signatures SET link_expires_at = '2020-01-01 00:00:00' WHERE id = ?", [id])
    const guest = new Client()
    await guest.session()
    expect((await guest.request(`/api/confirm?token=${token}`)).status).toBe(404)
    expect((await guest.post('/api/confirm', { token, signerName: 'Karl' })).status).toBe(422)
    expect((await find(id)).signedAt).toBeNull()
  })

  it('offers the MCP tools', async () => {
    const [user] = await sql("SELECT id FROM users WHERE username = 'christian'") as { id: number }[]
    const reader = await accessToken(user!.id)
    const writer = await accessToken(user!.id, 'erp:read erp:draft')
    expect(await toolNames(reader)).not.toContain('prepare_signature')
    const list = (await callTool(reader, 'list_signatures', { customerId: person })).structuredContent!.signatures as SignatureSummary[]
    expect(list).toHaveLength(4)
    expect((await callTool(reader, 'get_document', { kind: 'signature_pdf', id: list.find(s => s.kind === 'terms')!.id })).content.map(c => c.text ?? '').join(' ')).toContain('Vereinbarung')
    expect((await callTool(writer, 'prepare_signature', { customerId: company, kind: 'job' })).content[0]!.text).toContain('beschreibe')
    expect((await callTool(writer, 'prepare_signature', { customerId: company, kind: 'job', subject: 'WLAN', price: '90 €' })).structuredContent).toMatchObject({ created: 'signature' })
    expect((await callTool(writer, 'prepare_signature', { customerId: company, kind: 'rate', price: '90 € je Stunde' })).structuredContent).toMatchObject({ created: 'signature' })
  })
})
