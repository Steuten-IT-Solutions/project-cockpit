import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type Client, loggedIn } from './client'
import { accessToken, callTool, toolNames } from './mcp-tools'
import { resetDatabase, sql, startServer, stopServer } from './setup'

// Articles and their price lists: the pages' routes and the MCP tools, which need their own
// scope (erp:catalog) because they change existing records.

describe('price lists and article tools', () => {
  let client: Client
  let drafts = ''
  let catalog = ''
  let customerId = 0
  let otherId = 0
  let articleId = 0
  const send = async (method: string, path: string, body?: unknown) => {
    const response = await client.request(path, { method, body: body === undefined ? undefined : JSON.stringify(body) })
    return { status: response.status, body: await response.json() as Record<string, unknown> }
  }

  beforeAll(async () => {
    await resetDatabase()
    await startServer()
    client = await loggedIn()
    await send('PUT', '/api/erp/settings', {
      name: 'Steuten IT Solutions', street: 'Musterweg 1', postcode: '48143', city: 'Münster', country: 'DE', email: 'info@example.org',
      iban: 'DE89 3704 0044 0532 0130 00', smallBusiness: true, paymentDays: 14,
    })
    customerId = (await send('POST', '/api/erp/customers', { kind: 'business', name: 'Kunde GmbH', street: 'Weg 2', postcode: '10115', city: 'Berlin' })).body.id as number
    otherId = (await send('POST', '/api/erp/customers', { kind: 'business', name: 'Andere AG', street: 'Weg 3', postcode: '10115', city: 'Berlin' })).body.id as number
    articleId = (await send('POST', '/api/erp/catalog', { name: 'Wartung jährlich', unit: 'LS', price: '100,00', vatRate: 0, intervalMonths: 12 })).body.id as number
    const [user] = await sql("SELECT id FROM users WHERE username = 'christian'") as { id: number }[]
    drafts = await accessToken(user!.id, 'erp:read erp:draft')
    catalog = await accessToken(user!.id, 'erp:read erp:catalog')
  }, 60000)
  afterAll(stopServer)

  it('keeps prices per article and customer with dates', async () => {
    const general = await send('POST', `/api/erp/catalog/${articleId}/prices`, { price: '90,00', validFrom: '2027-01-01' })
    expect(general.status).toBe(200)
    const own = await send('POST', `/api/erp/catalog/${articleId}/prices`, { price: '80,00', customerId, validUntil: '2027-12-31', note: 'Treuepreis' })
    expect(own.status).toBe(200)
    expect((await send('POST', `/api/erp/catalog/${articleId}/prices`, { price: '1', validFrom: '2027-02-01', validUntil: '2027-01-01' })).status).toBe(422)

    const page = (await send('GET', `/api/erp/catalog/${articleId}`)).body
    expect(page.prices).toEqual([
      expect.objectContaining({ customerId: null, unitPriceCents: 9000, validFrom: '2027-01-01', validUntil: null }),
      expect.objectContaining({ customerId, customerName: 'Kunde GmbH', unitPriceCents: 8000, validUntil: '2027-12-31', note: 'Treuepreis' }),
    ])
    expect(page.customers).toEqual(expect.arrayContaining([{ id: customerId, name: 'Kunde GmbH' }]))

    // The editors get the price lists with the catalog.
    const form = (await send('GET', '/api/erp/invoices/form')).body as { catalog: { id: number, prices: unknown[] }[] }
    expect(form.catalog.find(c => c.id === articleId)!.prices).toHaveLength(2)

    const ownId = own.body.id as number
    expect((await send('PUT', `/api/erp/catalog/${articleId}/prices/${ownId}`, { price: '75,00', customerId, validUntil: '2028-12-31' })).status).toBe(200)
    const [row] = await sql("SELECT unit_price_cents, DATE_FORMAT(valid_until, '%Y-%m-%d') AS valid_until FROM catalog_prices WHERE id = ?", [ownId]) as { unit_price_cents: number, valid_until: string }[]
    expect(row).toEqual({ unit_price_cents: 7500, valid_until: '2028-12-31' })
    expect((await send('DELETE', `/api/erp/catalog/${articleId}/prices/${general.body.id as number}`)).status).toBe(200)
    expect((await send('DELETE', `/api/erp/catalog/${articleId}/prices/${general.body.id as number}`)).status).toBe(422)
  })

  it('offers the article tools only with the catalog scope', async () => {
    expect(await toolNames(drafts)).not.toContain('update_article')
    expect(await toolNames(catalog)).toEqual(expect.arrayContaining(['create_article', 'update_article', 'add_article_price', 'update_article_price', 'delete_article_price']))
    expect(await toolNames(catalog)).not.toContain('create_invoice_draft')
    await expect(callTool(drafts, 'update_article', { articleId, price: 1 })).rejects.toThrow('Unknown tool')
  })

  it('creates and changes articles and prices through MCP', async () => {
    const created = (await callTool(catalog, 'create_article', { name: 'Beratung', unit: 'HUR', price: 160, vatRate: 0 })).structuredContent!
    expect(created).toMatchObject({ created: 'article', name: 'Beratung', unitPriceCents: 16000 })
    expect((await callTool(catalog, 'create_article', { name: 'X', unit: 'HUR', price: 1, vatRate: 19 })).content[0]!.text).toContain('Kleinunternehmer')

    // Only the given fields change.
    const updated = (await callTool(catalog, 'update_article', { articleId, name: 'Wartung Kompanie App jährlich', description: 'Updates' })).structuredContent!
    expect(updated).toMatchObject({ updated: 'article', unitPriceCents: 10000 })
    const [article] = await sql('SELECT name, description, unit_price_cents, interval_months FROM catalog_items WHERE id = ?', [articleId]) as Record<string, unknown>[]
    expect(article).toEqual({ name: 'Wartung Kompanie App jährlich', description: 'Updates', unit_price_cents: 10000, interval_months: 12 })

    const price = (await callTool(catalog, 'add_article_price', { articleId, customerId: otherId, price: 50.5, validUntil: '2027-06-30' })).structuredContent!
    expect(price).toMatchObject({ created: 'article_price', unitPriceCents: 5050 })
    const listed = (await callTool(catalog, 'list_articles', { customerId: otherId, date: '2027-01-15', query: 'Wartung' })).structuredContent as { articles: Record<string, unknown>[] }
    expect(listed.articles[0]).toMatchObject({ effectivePriceCents: 5050, effectivePriceSource: 'customer' })
    const later = (await callTool(catalog, 'list_articles', { customerId: otherId, date: '2027-07-01', query: 'Wartung' })).structuredContent as { articles: Record<string, unknown>[] }
    expect(later.articles[0]).toMatchObject({ effectivePriceCents: 10000, effectivePriceSource: 'article' })

    expect((await callTool(catalog, 'update_article_price', { articleId, priceId: price.id, validUntil: null })).structuredContent).toMatchObject({ validUntil: null, unitPriceCents: 5050 })
    expect((await callTool(catalog, 'delete_article_price', { articleId, priceId: price.id })).structuredContent).toMatchObject({ deleted: 'article_price' })
    expect((await callTool(catalog, 'delete_article_price', { articleId, priceId: price.id })).isError).toBe(true)
    expect((await callTool(catalog, 'update_article', { articleId, archived: true })).structuredContent).toMatchObject({ archived: true })
  })
})
