import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type Client, loggedIn } from './client'
import { resetDatabase, startServer, stopServer } from './setup'

// The pages of the master data: customers, suppliers and articles, each as a list and as a
// page of its own. (The figures from invoices are unit tested in test/unit/masterData.test.ts.)

describe('master data pages', () => {
  let client: Client
  const send = async (method: string, path: string, body?: unknown) => {
    const response = await client.request(path, { method, body: body === undefined ? undefined : JSON.stringify(body) })
    return { status: response.status, json: await response.json() as Record<string, unknown> }
  }

  beforeAll(async () => {
    await resetDatabase()
    await startServer()
    client = await loggedIn()
  }, 60000)
  afterAll(stopServer)

  it('shows a customer with its figures and related records', async () => {
    const created = await send('POST', '/api/erp/customers', { kind: 'business', name: 'Kunde GmbH', street: 'Weg 2', postcode: '10115', city: 'Berlin' })
    expect(created.status).toBe(200)
    const id = created.json.id as number
    const page = await client.json<Record<string, unknown>>(`/api/erp/customers/${id}`)
    expect(page).toMatchObject({ customer: { id, name: 'Kunde GmbH' }, invoices: [], documents: [], subscriptions: [], figures: { invoices: 0, openCents: 0, overdueCents: 0, lastDate: null } })
    const list = await client.json<{ customers: { id: number, figures: unknown }[] }>('/api/erp/customers')
    expect(list.customers.find(c => c.id === id)?.figures).toEqual({ invoices: 0, openCents: 0, overdueCents: 0, lastDate: null })
    expect((await client.request('/api/erp/customers/999999')).status).toBe(404)
  })

  it('creates, edits and shows suppliers', async () => {
    const created = await send('POST', '/api/erp/suppliers', { name: 'Papier AG', iban: 'DE89 3704 0044 0532 0130 00', city: 'Köln' })
    expect(created.json).toMatchObject({ message: 'Papier AG angelegt.' })
    const id = created.json.id as number
    expect((await send('POST', '/api/erp/suppliers', { name: '' })).status).toBe(422)
    expect((await send('POST', '/api/erp/suppliers', { name: 'X', iban: 'DE00 1234' })).status).toBe(422)
    expect((await send('PUT', `/api/erp/suppliers/${id}`, { name: 'Papier AG', city: 'Bonn' })).status).toBe(200)
    const page = await client.json<Record<string, unknown>>(`/api/erp/suppliers/${id}`)
    expect(page).toMatchObject({ supplier: { id, name: 'Papier AG', city: 'Bonn', iban: null }, invoices: [], figures: { invoices: 0 } })
    const list = await client.json<{ suppliers: { id: number, name: string }[] }>('/api/erp/suppliers')
    expect(list.suppliers.map(s => s.name)).toEqual(['Papier AG'])
    expect((await client.request('/api/erp/suppliers/999999')).status).toBe(404)
  })

  it('creates and shows an article', async () => {
    const created = await send('POST', '/api/erp/catalog', { name: 'Wartung', unit: 'HUR', price: '80,00', vatRate: 0 })
    const page = await client.json<{ item: { name: string, unitPriceCents: number } }>(`/api/erp/catalog/${created.json.id as number}`)
    expect(page.item).toMatchObject({ name: 'Wartung', unitPriceCents: 8000, intervalMonths: null })
    // A rhythm for recurring invoices ("Wartung jährlich").
    const yearly = await send('POST', '/api/erp/catalog', { name: 'Wartung jährlich', unit: 'LS', price: '120', vatRate: 0, intervalMonths: 12 })
    expect((await client.json<{ item: { intervalMonths: number | null } }>(`/api/erp/catalog/${yearly.json.id as number}`)).item.intervalMonths).toBe(12)
    expect((await send('POST', '/api/erp/catalog', { name: 'X', unit: 'LS', price: '1', vatRate: 0, intervalMonths: 5 })).json.statusMessage).toBe('Unbekannter Rhythmus.')
    expect((await client.request('/api/erp/catalog/999999')).status).toBe(404)
  })

  it('serves the new pages', async () => {
    for (const path of ['/erp/customers', '/erp/customer?id=new', '/erp/suppliers', '/erp/supplier?id=new', '/erp/supplier?id=1', '/erp/articles', '/erp/article?id=new', '/erp/article?id=1']) {
      expect((await client.request(path)).status, path).toBe(200)
    }
  })
})
