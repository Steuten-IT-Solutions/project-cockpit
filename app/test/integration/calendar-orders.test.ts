import { execFileSync } from 'node:child_process'
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import type { Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createPool } from 'mysql2/promise'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Crypto, deriveAppKey } from '../../server/lib/crypto'
import { MicrosoftGraph } from '../../server/lib/graph/microsoft'
import type { CalendarEventOrder } from '../../shared/types/calendar'
import type { ConfirmationView, OrderAppointment } from '../../shared/types/erp'
import { CLIENT, type FakeMicrosoft, fakeMicrosoft, OBJECT, TENANT } from '../fakes/microsoft'
import { serveMicrosoft } from '../fakes/microsoft-server'
import { Client, loggedIn } from './client'
import { APP_KEY, databaseUrl, resetDatabase, sql, startServer, stopServer } from './setup'

// An appointment with a private customer: the order is sent from the calendar and confirmed by link.

const MAILBOX = 'christian@example.org'
const dir = mkdtempSync(join(tmpdir(), 'cockpit-orders-'))
const mails = join(dir, 'mails')
const sendmail = join(dir, 'sendmail')
/** The day in `days` days at 09:00 UTC, as Graph writes it. */
const at = (days: number, hour = '09') => `${new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)}T${hour}:00:00.0000000`

describe('orders for appointments', () => {
  let client: Client
  let fake: FakeMicrosoft
  let microsoft: Server
  let person = 0
  let company = 0
  const send = async (method: string, path: string, body?: unknown) => {
    const response = await client.request(path, { method, body: body === undefined ? undefined : JSON.stringify(body) })
    return { status: response.status, json: await response.json() as Record<string, unknown> }
  }
  const state = (id: string) => client.json<CalendarEventOrder>(`/api/calendar/event-order?id=${id}`)
  /** All mails as text, the base64 parts decoded (not the attached PDFs). */
  const mailText = () => readFileSync(mails, 'utf8').replace(/\r/g, '').split(/\n\n|\n--[^\n]*\n/)
    .map(p => (/^[\w+/=\n]+$/.test(p) ? Buffer.from(p, 'base64').toString() : p)).filter(p => !p.startsWith('%PDF')).join('\n')
  const ORDER = { subject: 'Laptop einrichten', price: '90,00 € je Stunde', to: 'erika@example.org' }

  beforeAll(async () => {
    writeFileSync(sendmail, `#!/bin/sh\ncat >> "${mails}"\n`)
    chmodSync(sendmail, 0o755)
    await resetDatabase()
    fake = fakeMicrosoft(MAILBOX, [])
    const { origin, server } = await serveMicrosoft(fake)
    microsoft = server
    const pool = createPool({ uri: databaseUrl, dateStrings: true, timezone: 'Z' })
    const graph = new MicrosoftGraph(pool, new Crypto(deriveAppKey(APP_KEY)), { login: origin, api: origin })
    const now = new Date().toISOString().slice(0, 19).replace('T', ' ')
    await graph.save({ tenantId: TENANT, clientId: CLIENT, appObjectId: OBJECT, mailbox: null, fetchEnabled: false, sendEnabled: false }, now)
    fake.upload((await graph.certificatePem((await graph.createCertificate(new Date(), now)).id))!)
    await pool.end()
    await sql('UPDATE users SET email = ?', [MAILBOX])
    for (const [id, days] of [['soon', 3], ['late', 60], ['past', -2], ['company', 3], ['a', 30], ['b', 31], ['c', 32], ['d', 33]] as const) {
      fake.events.set(id, { id, subject: 'Laptop einrichten', start: { dateTime: at(days), timeZone: 'UTC' }, end: { dateTime: at(days, '10'), timeZone: 'UTC' }, showAs: 'busy', sensitivity: 'normal' })
    }
    await startServer({ NUXT_MAIL_SENDMAIL: sendmail, NUXT_ERP_PHP_DIR: join(import.meta.dirname, '../../..'), NUXT_MAIL_GRAPH_LOGIN: origin, NUXT_MAIL_GRAPH_API: origin })
    client = await loggedIn()
    await send('PUT', '/api/erp/settings', { name: 'Steuten IT Solutions', ownerName: 'Christian Steuten', street: 'Musterweg 1', postcode: '48143', city: 'Münster', country: 'DE', email: 'info@example.org',
      vatId: 'DE463748776', iban: 'DE89 3704 0044 0532 0130 00', smallBusiness: true, paymentDays: 14, mailFrom: 'Steuten IT Solutions <info@example.org>', termsText: '# 1. Geltung\nDiese Bedingungen gelten.' })
    company = (await send('POST', '/api/erp/customers', { kind: 'business', name: 'Kunde GmbH', street: 'Weg 2', postcode: '10115', city: 'Berlin' })).json.id as number
    person = (await send('POST', '/api/erp/customers', { kind: 'private', name: 'Erika Muster', street: 'Weg 4', postcode: '10115', city: 'Berlin', email: 'erika@example.org' })).json.id as number
    for (const id of ['soon', 'late', 'past', 'company', 'a', 'b', 'c', 'd']) expect((await send('PUT', `/api/calendar/event-customer?id=${id}`, { customerId: id === 'company' ? company : person })).status).toBe(200)
  }, 60000)
  afterAll(async () => {
    await stopServer()
    microsoft.close()
  })

  it('offers it only for private customers and appointments to come', async () => {
    expect(await state('company')).toMatchObject({ consumer: false, order: null })
    expect((await send('POST', '/api/calendar/event-order?id=company', ORDER)).json.statusMessage).toContain('Nur Privatkunden')
    expect((await send('POST', '/api/calendar/event-order?id=past', ORDER)).json.statusMessage).toContain('vorbei')
    expect((await send('POST', '/api/calendar/event-order?id=gone', ORDER)).json.statusMessage).toContain('nicht mehr')
    expect(await state('soon')).toEqual({ consumer: true, email: 'erika@example.org', agreedRate: null, articles: [], defaultArticleId: null, order: null, named: false, others: [], orders: [] })
    // The articles can be chosen with their price; only one is the default, proposed first.
    const articles = []
    for (const name of ['Beratung', 'IT-Support']) articles.push((await send('POST', '/api/erp/catalog', { name, unit: 'HUR', price: '160', vatRate: 0, isDefault: true })).json.id)
    expect((await client.json<{ item: { isDefault: boolean } }>(`/api/erp/catalog/${articles[0]}`)).item.isDefault).toBe(false)
    expect(await state('soon')).toMatchObject({ defaultArticleId: articles[1], articles: [
      { id: articles[0], name: 'Beratung' },
      { id: articles[1], name: 'IT-Support', price: 'IT-Support: 160,00\u00a0€ je Stunde, abgerechnet auf die Minute genau', source: 'standard' },
    ] })
    // A refused address leaves nothing behind.
    expect((await send('POST', '/api/calendar/event-order?id=soon', { ...ORDER, to: 'x' })).status).toBe(422)
    expect((await state('soon')).order).toBeNull()
  })

  it('sends the order with the appointment and shows the confirmation', async () => {
    expect((await send('POST', '/api/calendar/event-order?id=soon', ORDER)).status).toBe(200)
    const start = at(3).slice(0, 19).replace('T', ' ')
    expect((await state('soon')).order).toMatchObject({ kind: 'job', number: expect.stringMatching(/^AU-\d{4}-0001$/), appointmentStart: start, appointmentAllDay: false, signedAt: null, linkSentTo: 'erika@example.org' })
    expect((await send('POST', '/api/calendar/event-order?id=soon', ORDER)).json.statusMessage).toContain('schon einen Auftrag')
    const text = mailText()
    expect(/der Termin am \d\d\.\d\d\.\d{4} um 1[01]:00 Uhr ist für Sie reserviert/.test(text)).toBe(true)
    expect(text).toContain('kann die Widerrufsfrist noch laufen')
    const token = [...text.matchAll(/token=([\w-]{43})/g)].at(-1)![1]!
    const guest = new Client()
    await guest.session()
    const { confirmation } = await guest.json<{ confirmation: ConfirmationView }>(`/api/confirm?token=${token}`)
    expect(confirmation).toMatchObject({ appointmentEarly: true, appointment: expect.stringMatching(/ um 1[01]:00 Uhr$/) })
    expect((await guest.post('/api/confirm', { token, signerName: 'Erika Muster', earlyStart: false })).status).toBe(200)
    const order = (await state('soon')).order!
    expect(order).toMatchObject({ signerName: 'Erika Muster', earlyStart: false })
    expect(mailText()).toContain('Verschiebe ihn oder kläre das mit dem Kunden')
    const pdf = Buffer.from(await (await client.request(`/api/erp/signatures/${order.id}/file?part=signed`)).arrayBuffer())
    const printed = execFileSync('pdftotext', ['-layout', '-', '-'], { input: pdf }).toString()
    expect(printed).toMatch(/Termin\s+\d\d\.\d\d\.\d{4} um 1[01]:00 Uhr/)
    expect(printed.replace(/\s+/g, ' ')).toContain('Dieser Vertrag wurde elektronisch geschlossen und ist ohne Unterschrift gültig.')
  })
  it('leaves out the early start when the appointment is far away, and starts again after discarding', async () => {
    expect((await send('POST', '/api/calendar/event-order?id=late', ORDER)).status).toBe(200)
    const first = (await state('late')).order!
    const token = [...mailText().matchAll(/token=([\w-]{43})/g)].at(-1)![1]!
    const guest = new Client()
    await guest.session()
    expect((await guest.json<{ confirmation: ConfirmationView }>(`/api/confirm?token=${token}`)).confirmation.appointmentEarly).toBe(false)
    expect((await send('DELETE', `/api/erp/signatures/${first.id}`)).status).toBe(200)
    expect((await state('late')).order).toBeNull()
    expect((await send('POST', '/api/calendar/event-order?id=late', ORDER)).status).toBe(200)
    expect((await send('DELETE', `/api/erp/signatures/${(await state('late')).order!.id}`)).status).toBe(200)
  })

  it('prepares an order to sign on site, without an e-mail', async () => {
    const before = readFileSync(mails, 'utf8').length
    const { status, json } = await send('POST', '/api/calendar/event-order?id=late', { ...ORDER, to: '', onsite: true })
    expect(status).toBe(200)
    expect((await state('late')).order).toMatchObject({ id: json.id, linkSentAt: null, signedAt: null, withdrawal: true })
    expect(readFileSync(mails, 'utf8').length).toBe(before)
    const ink = [[[100, 500], [900, 300], [1500, 700]]]
    const signed = { signerName: 'Erika Muster', place: 'Berlin', strokes: ink, receiptStrokes: ink, earlyStart: true }
    // By e-mail only if the papers went out before.
    expect((await send('POST', `/api/erp/signatures/${json.id}/sign`, { ...signed, delivery: 'email' })).status).toBe(422)
    expect((await send('POST', `/api/erp/signatures/${json.id}/sign`, { ...signed, delivery: 'paper' })).status).toBe(200)
    expect((await state('late')).order).toMatchObject({ channel: 'onsite', signerName: 'Erika Muster', earlyStart: true })
  })

  const lastToken = () => [...mailText().matchAll(/token=([\w-]{43})/g)].at(-1)![1]!
  const effects = async (id: string) => (await client.json<{ orders: { effect: string }[] }>(`/api/calendar/event-orders?id=${id}`)).orders.map(o => o.effect)
  const guest = async () => {
    const g = new Client()
    await g.session()
    return g
  }

  it('keeps an open order until its last appointment is deleted', async () => {
    expect((await send('POST', '/api/calendar/event-order?id=a', ORDER)).status).toBe(200)
    const order = (await state('a')).order!
    const first = lastToken()
    // The follow-up appointment belongs to the same order; nothing new is mailed.
    const before = readFileSync(mails, 'utf8').length
    expect((await state('b')).orders[0]).toMatchObject({ id: order.id })
    expect((await send('PUT', '/api/calendar/event-order?id=b', { orderId: order.id })).json.message).toContain('gehört jetzt zu Auftrag AU-')
    expect(readFileSync(mails, 'utf8').length).toBe(before)
    expect(await state('a')).toMatchObject({ named: true, order: { appointmentCount: 2 }, others: [{ start: at(31).slice(0, 19).replace('T', ' ') }], orders: [] })
    expect(await state('b')).toMatchObject({ named: false, order: { id: order.id }, others: [{ start: order.appointmentStart }] })
    expect((await send('PUT', '/api/calendar/event-order?id=company', { orderId: order.id })).json.statusMessage).toContain('Nur Privatkunden')
    // The page of the order lists both, and the customer's page the order.
    const listed = async () => (await client.json<{ appointments: OrderAppointment[] }>(`/api/erp/signatures/${order.id}/appointments`)).appointments
    expect(await listed()).toMatchObject([{ named: true, state: 'there' }, { named: false, state: 'there' }])
    expect((await client.json<{ orders: { id: number }[] }>(`/api/erp/customers/${person}`)).orders.map(o => o.id)).toContain(order.id)
    // Taken off and added again.
    expect((await send('DELETE', '/api/calendar/event-order?id=b')).status).toBe(200)
    expect((await state('b')).order).toBeNull()
    expect((await send('DELETE', '/api/calendar/event-order?id=a')).json.statusMessage).toContain('einzige Termin')
    expect((await send('PUT', '/api/calendar/event-order?id=b', { orderId: order.id })).status).toBe(200)
    // The one the order names goes: it names the next one, and the old link stops working.
    expect(await effects('a')).toEqual(['rename'])
    expect((await send('DELETE', '/api/calendar/event?id=a')).json.message).toContain('nennt jetzt den nächsten Termin')
    expect(await state('b')).toMatchObject({ named: true, others: [], order: { id: order.id, appointmentStart: at(31).slice(0, 19).replace('T', ' '), linkSentAt: null } })
    expect((await (await guest()).request(`/api/confirm?token=${first}`)).status).toBe(404)
    // The last one goes: so does the order.
    expect((await send('POST', `/api/erp/signatures/${order.id}/link`, { to: 'erika@example.org' })).status).toBe(200)
    const second = lastToken()
    expect(await effects('b')).toEqual(['discard'])
    expect((await send('DELETE', '/api/calendar/event?id=b')).json.message).toContain('wurde verworfen')
    expect((await (await guest()).request(`/api/confirm?token=${second}`)).status).toBe(404)
    expect((await client.request(`/api/erp/signatures/${order.id}`)).status).toBe(404)
  })

  it('refuses to confirm when the appointment was moved or deleted in Outlook', async () => {
    expect((await send('POST', '/api/calendar/event-order?id=c', ORDER)).status).toBe(200)
    const order = (await state('c')).order!
    const g = await guest()
    const asked = async (token: string) => (await g.json<{ confirmation: ConfirmationView }>(`/api/confirm?token=${token}`)).confirmation.appointmentState
    const confirm = (token: string) => g.post('/api/confirm', { token, signerName: 'Erika Muster', earlyStart: false })
    const old = lastToken()
    expect(await asked(old)).toBe('ok')
    const c = fake.events.get('c')!
    fake.events.set('c', { ...c, start: { dateTime: at(32, '12'), timeZone: 'UTC' }, end: { dateTime: at(32, '13'), timeZone: 'UTC' } })
    expect(await asked(old)).toBe('moved')
    expect((await confirm(old)).status).toBe(422)
    // A new link names the new time.
    expect((await send('POST', `/api/erp/signatures/${order.id}/link`, { to: 'erika@example.org' })).status).toBe(200)
    expect((await state('c')).order).toMatchObject({ id: order.id, appointmentStart: at(32, '12').slice(0, 19).replace('T', ' ') })
    const token = lastToken()
    expect(await asked(token)).toBe('ok')
    fake.events.delete('c')
    expect(await asked(token)).toBe('gone')
    expect((await confirm(token)).status).toBe(422)
    expect((await send('POST', `/api/erp/signatures/${order.id}/link`, { to: 'erika@example.org' })).json.statusMessage).toContain('gibt es nicht mehr')
    // Confirmed, the order stays although its appointment goes.
    fake.events.set('c', { ...c, start: { dateTime: at(32, '12'), timeZone: 'UTC' }, end: { dateTime: at(32, '13'), timeZone: 'UTC' } })
    expect((await confirm(token)).status).toBe(200)
    expect((await send('PUT', '/api/calendar/event-order?id=d', { orderId: order.id })).status).toBe(200)
    expect(await effects('d')).toEqual([])
    expect((await send('DELETE', '/api/calendar/event?id=d')).json.message).toBe('Termin gelöscht.')
    expect(await effects('c')).toEqual(['contract'])
    expect((await send('DELETE', '/api/calendar/event?id=c')).json.message).toContain('gilt weiter')
    expect((await client.request(`/api/erp/signatures/${order.id}`)).status).toBe(200)
    expect(await asked(token)).toBe('ok')
  })
})
