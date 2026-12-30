import { randomBytes } from 'node:crypto'
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { addMonths } from '../../shared/lib/erp'
import type { AppOrder } from '../../shared/lib/appOrders'
import { type Client, loggedIn } from './client'
import { accessToken, callTool, toolNames } from './mcp-tools'
import { BASE, resetDatabase, sql, startServer, stopServer } from './setup'

// An order of the club app from the public form to customer, invoice draft and maintenance contract.

const dir = mkdtempSync(join(tmpdir(), 'cockpit-orders-'))
const mailFile = join(dir, 'mail.txt')
const form = {
  club: 'Schützenverein Musterdorf e.V.', firstName: 'Erika', lastName: 'Muster', position: 'Kassiererin', email: 'erika@example.org', phone: '0123 456',
  street: 'Dorfstraße 1', postcode: '12345', city: 'Musterdorf', platform: 'wordpress', maintenanceMonths: '1', note: 'Bitte in Grün.', website: '', authorized: 'yes', terms: 'yes',
}
type Listed = AppOrder & { proposal: { customerId: number | null, setupArticleId: number | null, maintenanceArticleId: number | null } | null }

describe('orders of the club app', () => {
  let client: Client
  let setup = 0
  let monthly = 0
  const send = async (method: string, path: string, body?: unknown) => {
    const response = await client.request(path, { method, body: body === undefined ? undefined : JSON.stringify(body) })
    return { status: response.status, body: await response.json() as Record<string, unknown> }
  }
  const submit = async (change: Record<string, string> = {}, logo: Buffer = Buffer.alloc(0)) => {
    const body = new FormData()
    for (const [name, value] of Object.entries({ ...form, ...change })) body.set(name, value)
    body.set('logo', new Blob([new Uint8Array(logo)]), 'logo.png')
    const response = await fetch(`${BASE}/_website/bestellung`, { method: 'POST', redirect: 'manual', body })
    return [response.status, response.headers.get('location')]
  }
  const orders = async () => (await send('GET', '/api/erp/app-orders')).body.orders as Listed[]
  const count = async (table: string) => (await sql(`SELECT COUNT(*) AS n FROM ${table}`) as { n: number }[])[0]!.n

  beforeAll(async () => {
    const sendmail = join(dir, 'sendmail')
    writeFileSync(sendmail, `#!/bin/sh\ncat >> '${mailFile}'\n`)
    chmodSync(sendmail, 0o755)
    await resetDatabase()
    await startServer({ NUXT_WEBSITE_HOST: '127.0.0.1:3999', NUXT_MAIL_SENDMAIL: sendmail, NUXT_WEBSITE_CONTACT_TO: 'info@example.com' })
    client = await loggedIn()
    await send('PUT', '/api/erp/settings', {
      name: 'Steuten IT Solutions', street: 'Musterweg 1', postcode: '48143', city: 'Münster', country: 'DE', email: 'info@example.org',
      iban: 'DE89 3704 0044 0532 0130 00', smallBusiness: true, paymentDays: 14,
    })
    await send('POST', '/api/erp/customer-categories', { name: 'Verein' })
    setup = (await send('POST', '/api/erp/catalog', { name: 'Einführung Kompanie App', unit: 'LS', price: '700,00', vatRate: 0 })).body.id as number
    monthly = (await send('POST', '/api/erp/catalog', { name: 'Wartung Monatlich', unit: 'LS', price: '10,00', vatRate: 0, intervalMonths: 1 })).body.id as number
  }, 60000)
  afterAll(() => {
    stopServer()
    rmSync(dir, { recursive: true, force: true })
  })

  it('stores an order, mails both sides and creates nothing else yet', async () => {
    expect(await submit()).toEqual([303, '/vereins-app/bestellen/danke/'])
    expect(await submit({ terms: '' })).toEqual([303, '/vereins-app/bestellen/fehler/'])
    expect(await submit({ website: 'x', lang: 'en' })).toEqual([303, '/en/club-app/order/thanks/'])
    const list = await orders()
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({ status: 'open', club: form.club, setupCents: 60000, maintenanceCents: 1000, proposal: { customerId: null, setupArticleId: setup, maintenanceArticleId: monthly } })
    const mail = readFileSync(mailFile, 'utf8')
    expect(mail).toContain('To: info@example.com\r\n')
    expect(mail).toContain('To: erika@example.org\r\n')
    expect([await count('customers'), await count('invoices'), await count('subscriptions')]).toEqual([0, 0, 0])
    expect((await send('GET', '/api/badges')).body).toMatchObject({ appOrders: 1 })
  })

  it('creates customer, invoice draft and maintenance contract on accepting, once', async () => {
    const [order] = await orders()
    const path = `/api/erp/app-orders/${order!.id}/accept`
    expect((await send('POST', path, { customerId: null, setupArticleId: setup })).status).toBe(422)
    // An unknown article undoes the whole step.
    expect((await send('POST', path, { customerId: null, setupArticleId: setup, maintenanceArticleId: 999 })).status).toBe(422)
    expect((await send('POST', path, { customerId: 999, setupArticleId: setup, maintenanceArticleId: monthly })).status).toBe(422)
    expect([await count('customers'), await count('invoices'), await count('subscriptions')]).toEqual([0, 0, 0])

    const answers = await Promise.all([1, 2].map(() => send('POST', path, { customerId: null, setupArticleId: setup, maintenanceArticleId: monthly })))
    expect(answers.map(a => a.status).sort()).toEqual([200, 422])
    expect([await count('customers'), await count('invoices'), await count('subscriptions')]).toEqual([1, 1, 1])

    const [customer] = await sql('SELECT c.name, c.contact_name, c.email, k.name AS category FROM customers c JOIN customer_categories k ON k.id = c.category_id') as unknown[]
    expect(customer).toEqual({ name: form.club, contact_name: 'Erika Muster', email: form.email, category: 'Verein' })
    // The agreed price counts, not the article's 700 €.
    const [invoice] = await sql('SELECT status, gross_cents, payment_days, DATE_FORMAT(delivery_date, "%Y-%m-%d") AS day FROM invoices') as { day: string }[]
    expect(invoice).toMatchObject({ status: 'draft', gross_cents: 60000, payment_days: 14 })
    const [contract] = await sql('SELECT interval_months, DATE_FORMAT(next_date, "%Y-%m-%d") AS next, maintenance, renews, active FROM subscriptions') as unknown[]
    expect(contract).toEqual({ interval_months: 1, next: addMonths(invoice!.day, 12), maintenance: 1, renews: 1, active: 1 })
    const [accepted] = await orders()
    expect(accepted).toMatchObject({ status: 'accepted', proposal: null })
    expect((await send('DELETE', `/api/erp/app-orders/${accepted!.id}`)).status).toBe(422)
    // The page renders with links to what was created.
    const html = await (await client.request('/erp/app-orders')).text()
    expect(html).toContain(`/erp/invoice?id=${accepted!.invoiceId}`)
    // Deleting the draft must still work and only loosens the link.
    expect((await send('DELETE', `/api/erp/invoices/${accepted!.invoiceId}`)).status).toBe(200)
    expect((await orders())[0]).toMatchObject({ invoiceId: null })
  })

  it('keeps logo and colors, and creates a contract that ends when no maintenance is wanted', async () => {
    // The largest logo allowed must fit through form, database and download unchanged.
    const logo = Buffer.concat([Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]), randomBytes(5 * 1024 * 1024 - 8)])
    const change = { club: 'Ohne Wartung e.V.', offer: 'both', maintenanceMonths: '0', colors: 'chosen', mainColor: '#2e6b3f', accentColor: '#c9a24a' }
    expect(await submit(change, Buffer.from('kein Bild'))).toEqual([303, '/vereins-app/bestellen/fehler/'])
    expect(await submit({ ...change, lang: 'en' }, Buffer.alloc(6 * 1024 * 1024))).toEqual([303, '/vereins-app/bestellen/fehler/'])
    expect(await submit(change, logo)).toEqual([303, '/vereins-app/bestellen/danke/'])
    const order = (await orders()).find(o => o.club === change.club)!
    expect(order).toMatchObject({ offer: 'both', setupCents: 100_000, maintenanceMonths: null, maintenanceCents: 0, mainColor: '#2e6b3f', accentColor: '#c9a24a', logoType: 'image/png' })
    expect(order).not.toHaveProperty('logo')
    const path = `/api/erp/app-orders/${order.id}`
    const download = await client.request(`${path}/logo`)
    expect(download.headers.get('content-disposition')).toBe(`attachment; filename="logo-${order.id}.png"`)
    expect(Buffer.from(await download.arrayBuffer()).equals(logo)).toBe(true)
    expect((await fetch(`${BASE}${path}/logo`, { redirect: 'manual' })).status).not.toBe(200)

    const yearly = (await send('POST', '/api/erp/catalog', { name: 'Wartung Jährlich', unit: 'LS', price: '100,00', vatRate: 0, intervalMonths: 12 })).body.id as number
    expect((await send('POST', `${path}/accept`, { customerId: null, setupArticleId: setup, maintenanceArticleId: yearly })).status).toBe(200)
    const [contract] = await sql('SELECT name, interval_months, maintenance, renews, active FROM subscriptions ORDER BY id DESC LIMIT 1') as unknown[]
    expect(contract).toEqual({ name: 'Wartung App und Webseite Ohne Wartung e.V.', interval_months: 12, maintenance: 1, renews: 0, active: 1 })
  })

  it('lets Claude read orders and note one, and rejects and deletes it', async () => {
    const [user] = await sql('SELECT id FROM users WHERE username = \'christian\'') as { id: number }[]
    const read = await accessToken(user!.id)
    const drafts = await accessToken(user!.id, 'erp:read erp:draft')
    expect(await toolNames(read)).toContain('list_app_orders')
    expect(await toolNames(read)).not.toContain('create_app_order')
    const input = { club: 'Musikverein', firstName: 'Max', lastName: 'Muster', position: 'Vorstand', email: 'max@example.org', street: 'Weg 1', postcode: '54321', city: 'Ort', platform: 'unsure', maintenanceMonths: 12 }
    expect((await callTool(drafts, 'create_app_order', { ...input, postcode: 'abc' })).isError).toBe(true)
    const created = (await callTool(drafts, 'create_app_order', input)).structuredContent!
    expect(created).toMatchObject({ created: 'app_order', maintenanceCents: 10000 })
    const listed = (await callTool(read, 'list_app_orders', { status: 'open' })).structuredContent as { orders: unknown[] }
    expect(listed.orders).toEqual([expect.objectContaining({ club: 'Musikverein', statusLabel: 'Offen', termsVersion: null })])
    // Without the mail nothing is rejected: the club must hear about it.
    const reject = `/api/erp/app-orders/${created.id as number}/reject`
    chmodSync(join(dir, 'sendmail'), 0o644)
    expect((await send('POST', reject, { reason: '' })).status).toBe(422)
    chmodSync(join(dir, 'sendmail'), 0o755)
    expect(await sql('SELECT status FROM app_orders WHERE id = ?', [created.id as number])).toEqual([{ status: 'open' }])
    expect((await send('POST', reject, { reason: 'x'.repeat(1001) })).status).toBe(422)
    writeFileSync(mailFile, '')
    expect((await send('POST', reject, { reason: 'Reason 123' })).status).toBe(200)
    const mail = readFileSync(mailFile, 'utf8')
    expect(mail).toContain('To: max@example.org\r\n')
    expect(mail).toContain('Reply-To: info@example.com\r\n')
    expect((await send('POST', `/api/erp/app-orders/${created.id as number}/reject`)).status).toBe(422)
    expect((await send('DELETE', `/api/erp/app-orders/${created.id as number}`)).status).toBe(200)
  })
})
