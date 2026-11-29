import { X509Certificate } from 'node:crypto'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createPool, type Pool } from 'mysql2/promise'
import { Crypto, deriveAppKey } from '../../server/lib/crypto'
import { InvoiceEngine } from '../../server/lib/erp/engine'
import { fetchIncomingMail } from '../../server/lib/erp/mailbox'
import { MailError } from '../../server/lib/erp/mail'
import { MicrosoftGraph } from '../../server/lib/graph/microsoft'
import { switchingSender } from '../../server/lib/graph/send'
import type { GraphSettings } from '../../shared/types/erp'
import { CLIENT, type FakeMicrosoft, fakeMicrosoft, OBJECT, TENANT } from '../fakes/microsoft'
import { type Client, loggedIn } from './client'
import { APP_KEY, databaseUrl, resetDatabase, startServer, stopServer } from './setup'

// Microsoft 365 through Graph against MariaDB and a fake Microsoft (test/fakes/microsoft.ts):
// certificate, sign-in, fetching the mailbox, sending, and the automatic renewal.

const MAILBOX = 'eingangsrechnung@example.org'
const NOW = '2026-11-29 10:00:00'

function mail(subject: string, attachment: Buffer | null): Buffer {
  const head = ['From: Lieferant <rechnung@lieferant.example>', 'To: eingangsrechnung@example.org', `Subject: ${subject}`, 'Message-ID: <' + subject.replace(/\W/g, '') + '@lieferant.example>', 'MIME-Version: 1.0']
  if (attachment === null) return Buffer.from([...head, 'Content-Type: text/plain', '', 'Hallo'].join('\r\n'))
  return Buffer.from([...head, 'Content-Type: multipart/mixed; boundary="b"', '', '--b', 'Content-Type: text/plain', '', 'Anbei', '--b',
    'Content-Type: image/png', 'Content-Transfer-Encoding: base64', 'Content-Disposition: attachment; filename="beleg.png"', '',
    attachment.toString('base64').replace(/.{76}/g, '$&\r\n'), '--b--', ''].join('\r\n'))
}

describe('Microsoft Graph', () => {
  let pool: Pool
  let fake: FakeMicrosoft
  let graph: MicrosoftGraph
  const crypto = new Crypto(deriveAppKey(APP_KEY))

  beforeAll(async () => {
    await resetDatabase()
    pool = createPool({ uri: databaseUrl, dateStrings: true, timezone: 'Z' })
    fake = fakeMicrosoft(MAILBOX, ['rechnung@example.org'])
    graph = new MicrosoftGraph(pool, crypto, { login: 'https://login.test', api: 'https://graph.test' }, fake.fetch)
  })
  afterAll(async () => {
    await pool.end()
  })

  it('makes a certificate that works once it is uploaded at Microsoft', async () => {
    await graph.save({ tenantId: TENANT, clientId: CLIENT, appObjectId: OBJECT, mailbox: MAILBOX, fetchEnabled: false, sendEnabled: false }, NOW)
    const made = await graph.createCertificate(new Date(), NOW)
    expect(made.status).toBe('pending')
    await expect(graph.test(NOW)).rejects.toThrow('Microsoft kennt dieses Zertifikat oder die App nicht')
    // The private key is stored encrypted, never in plain text.
    const [rows] = await pool.query('SELECT private_key AS k FROM graph_certificates') as unknown as [{ k: string }[]]
    expect(rows[0]!.k).not.toContain('PRIVATE KEY')
    fake.upload((await graph.certificatePem(made.id))!)
    expect(await graph.test(NOW)).toBe(`Anmeldung bei Microsoft erfolgreich. Posteingang von ${MAILBOX}: 0 E-Mail(s).`)
    expect((await graph.settings()).certificates.map(c => [c.status, c.lastUsedAt])).toEqual([['active', NOW]])
  })

  it('fetches the mailbox through Graph instead of IMAP and moves the messages', async () => {
    const photo = Buffer.concat([Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]), Buffer.alloc(60_000, 7)])
    fake.messages.push({ id: 'm1', folder: 'inbox-id', mime: mail('Rechnung 1', photo) }, { id: 'm2', folder: 'inbox-id', mime: mail('Hallo', null) })
    const engine = new InvoiceEngine('php', join(import.meta.dirname, '../../..'))
    // Off: no IMAP set up either, so nothing is fetched.
    expect(await fetchIncomingMail(pool, crypto, engine, NOW, undefined, graph)).toBeNull()
    await graph.save({ tenantId: TENANT, clientId: CLIENT, appObjectId: OBJECT, mailbox: MAILBOX, fetchEnabled: true, sendEnabled: false }, NOW)
    expect(await fetchIncomingMail(pool, crypto, engine, NOW, undefined, graph)).toEqual({ messages: 2, booked: 0, waiting: 1, ignored: 0 })
    expect(fake.messages.map(m => m.folder)).toEqual(['folder-Verarbeitet', 'folder-Ohne Rechnung'])
    expect(fake.messages.map(m => m.isRead)).toEqual([true, true])
    const [files] = await pool.query('SELECT file_name AS name, sender, status FROM incoming_mail_files') as unknown as [{ name: string, sender: string, status: string }[]]
    expect(files).toEqual([{ name: 'beleg.png', sender: 'Lieferant <rechnung@lieferant.example>', status: 'new' }])
    // The folders exist now and are not created again.
    const creates = fake.calls.filter(c => c === `POST /v1.0/users/${encodeURIComponent(MAILBOX)}/mailFolders`).length
    expect(await fetchIncomingMail(pool, crypto, engine, NOW, undefined, graph)).toEqual({ messages: 0, booked: 0, waiting: 0, ignored: 0 })
    expect(fake.calls.filter(c => c === `POST /v1.0/users/${encodeURIComponent(MAILBOX)}/mailFolders`)).toHaveLength(creates)
  })

  it('sends through Graph when switched on, else through the fallback', async () => {
    const viaServer: string[] = []
    const send = switchingSender(graph, async (m) => { viaServer.push(m.to) }, () => NOW)
    const message = { from: 'Steuten IT Solutions <rechnung@example.org>', to: 'kunde@example.org', subject: 'Rechnung RE-1', text: 'Anbei', attachments: [{ filename: 'RE-1.pdf', contentType: 'application/pdf', content: Buffer.from('%PDF-1.4') }] }
    await send(message)
    expect(viaServer).toEqual(['kunde@example.org'])
    await graph.save({ tenantId: TENANT, clientId: CLIENT, appObjectId: OBJECT, mailbox: MAILBOX, fetchEnabled: true, sendEnabled: true }, NOW)
    await send(message)
    expect(viaServer).toHaveLength(1)
    expect(fake.sent).toHaveLength(1)
    expect(fake.sent[0]!.from).toBe('rechnung@example.org')
    expect(fake.sent[0]!.mime).toContain('From: Steuten IT Solutions <rechnung@example.org>')
    expect(fake.sent[0]!.mime).toContain('filename="RE-1.pdf"')
    // A sender the app may not use: a clear message instead of a silent failure.
    const refused = await send({ ...message, from: 'info@example.org' }).catch((e: unknown) => e)
    expect(refused).toBeInstanceOf(MailError)
    expect((refused as Error).message).toContain('Versand über Microsoft 365 als info@example.org fehlgeschlagen')
  })

  it('renews the certificate before it runs out and removes the old one afterwards', async () => {
    const active = async () => (await graph.settings()).certificates
    expect(await graph.renew(new Date(), NOW)).toBeNull() // a year left: nothing to do
    // 20 days left: a new certificate is added at Microsoft, proven with the current one.
    await pool.query(`UPDATE graph_certificates SET not_after = DATE_ADD(UTC_TIMESTAMP(), INTERVAL 20 DAY) WHERE status = 'active'`)
    expect(await graph.renew(new Date(), NOW)).toBe('Microsoft: Zertifikat erneuert')
    expect(fake.keys.size).toBe(2)
    expect((await active()).map(c => [c.status, c.addedByCockpit])).toEqual([['active', true], ['retiring', false]])
    // Next run: the new one signs in, the old one (uploaded by hand, key id unknown) is retired.
    expect(await graph.renew(new Date(), NOW)).toBe('Microsoft: altes Zertifikat entfernt')
    expect((await active()).map(c => c.status)).toEqual(['active'])
    // A year later the same again; this time the old one was added by the cockpit and is removed at Microsoft.
    await pool.query(`UPDATE graph_certificates SET not_after = DATE_ADD(UTC_TIMESTAMP(), INTERVAL 5 DAY) WHERE status = 'active'`)
    const before = new Set(fake.keys.keys())
    expect(await graph.renew(new Date(), NOW)).toBe('Microsoft: Zertifikat erneuert')
    expect(await graph.renew(new Date(), NOW)).toBe('Microsoft: altes Zertifikat entfernt')
    expect(fake.keys.size).toBe(2) // the hand-uploaded one stays until it runs out; the replaced one is gone
    expect([...before].filter(k => fake.keys.has(k))).toHaveLength(1)
    // And the client still signs in.
    expect(await graph.test(NOW)).toContain('Anmeldung bei Microsoft erfolgreich')
  })
})

describe('Microsoft 365 settings page', () => {
  let client: Client
  beforeAll(async () => {
    await resetDatabase()
    await startServer()
    client = await loggedIn()
  })
  afterAll(() => stopServer())

  const send = async (method: string, path: string, body?: unknown) => {
    const response = await client.request(path, { method, body: body === undefined ? undefined : JSON.stringify(body) })
    return { status: response.status, json: await response.json() as Record<string, unknown> }
  }

  it('makes a certificate to download and refuses switching on before it works', async () => {
    const ids = { tenantId: TENANT, clientId: CLIENT, appObjectId: OBJECT, mailbox: MAILBOX }
    expect((await send('PUT', '/api/erp/graph', { ...ids, tenantId: 'nope' })).json.statusMessage).toContain('Mandanten-ID')
    expect((await send('PUT', '/api/erp/graph', ids)).status).toBe(200)
    const made = await send('POST', '/api/erp/graph/certificate')
    const id = (made.json.certificate as { id: number }).id
    const download = await client.request(`/api/erp/graph/certificate/${id}`)
    expect(download.headers.get('content-type')).toBe('application/pkix-cert')
    const der = Buffer.from(await download.arrayBuffer())
    expect(new X509Certificate(der).subject).toBe('CN=Steuten IT Solutions Cockpit')
    expect((await send('PUT', '/api/erp/graph', { ...ids, sendEnabled: true })).json.statusMessage).toContain('teste die Verbindung')
    const settings = await client.json<GraphSettings>('/api/erp/graph')
    expect(settings).toMatchObject({ ...ids, sendEnabled: false, fetchEnabled: false })
    expect(JSON.stringify(settings)).not.toContain('PRIVATE')
  })
})
