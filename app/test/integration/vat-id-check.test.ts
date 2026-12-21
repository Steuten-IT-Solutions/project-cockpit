import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { InvoiceDetail, VatIdCheck } from '../../shared/types/erp'
import { type Client, loggedIn } from './client'
import { accessToken, callTool } from './mcp-tools'
import { resetDatabase, sql, startServer, stopServer } from './setup'

// The BZSt check of EU customers' VAT ids: by hand on the customer's page and automatically
// before finalizing an invoice. A small fake of the BZSt's eVatR interface answers here.

const SETTINGS = {
  name: 'Steuten IT Solutions', ownerName: 'Christian Steuten', street: 'Musterweg 1', postcode: '48143', city: 'Münster', country: 'DE',
  email: 'info@example.org', vatId: 'DE463748776', iban: 'DE89 3704 0044 0532 0130 00', smallBusiness: true, paymentDays: 14,
  mailFrom: 'Steuten IT Solutions <rechnung@example.org>', mailText: 'Anbei {dokument} {nummer} über {betrag}.',
}
const LINE = { name: 'App-Lizenz', description: null, quantity: '1', unit: 'C62', price: '500,00', vatRate: 0 }

// Answers like the BZSt (status codes and HTTP codes from /app/v1/info/statusmeldungen).
const ANSWERS: Record<string, { http: number, body: Record<string, string> }> = {
  ATU11111111: { http: 200, body: { status: 'evatr-0000', ergFirmenname: 'A', ergStrasse: 'A', ergPlz: 'A', ergOrt: 'A' } },
  ATU22222222: { http: 200, body: { status: 'evatr-0000', ergFirmenname: 'B', ergStrasse: 'D', ergPlz: 'D', ergOrt: 'A' } },
  ATU99999999: { http: 404, body: { status: 'evatr-2001' } },
  ATU55555555: { http: 503, body: { status: 'evatr-0011' } },
}

describe('VAT id check', () => {
  let client: Client
  let bzst: Server
  const requests: Record<string, unknown>[] = []
  const send = async (method: string, path: string, body?: unknown) => {
    const response = await client.request(path, { method, body: body === undefined ? undefined : JSON.stringify(body) })
    return { status: response.status, json: await response.json() as Record<string, unknown> }
  }
  const draft = async (customerId: number) => (await send('POST', '/api/erp/invoices', { customerId, projectId: '', deliveryDate: '2026-12-01', paymentDays: 14, note: null, lines: [LINE] })).json.id as number
  const customer = async (fields: Record<string, unknown>) =>
    (await send('POST', '/api/erp/customers', { kind: 'business', name: 'Kompanie Wien GmbH', street: 'Ring 1', postcode: '1010', city: 'Wien', country: 'AT', ...fields })).json.id as number

  beforeAll(async () => {
    bzst = createServer((req, res) => {
      let data = ''
      req.on('data', (chunk: Buffer) => { data += chunk.toString() })
      req.on('end', () => {
        const body = JSON.parse(data) as Record<string, string>
        requests.push(body)
        const answer = ANSWERS[body.angefragteUstid ?? ''] ?? { http: 400, body: { status: 'evatr-0012' } }
        res.writeHead(answer.http, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ id: `q${requests.length}`, anfrageZeitpunkt: '2026-12-16T20:39:38.658124146+01:00', ...answer.body }))
      })
    })
    await new Promise<void>(resolve => bzst.listen(0, '127.0.0.1', resolve))
    await resetDatabase()
    await startServer({
      NUXT_ERP_PHP_DIR: join(import.meta.dirname, '../../..'),
      NUXT_ERP_VAT_CHECK_URL: `http://127.0.0.1:${(bzst.address() as AddressInfo).port}/app/v1/abfrage`,
    })
    client = await loggedIn()
    expect((await send('PUT', '/api/erp/settings', SETTINGS)).status).toBe(200)
  }, 60000)
  afterAll(async () => {
    await stopServer()
    bzst.close()
  })

  it('checks by hand and stores every answer', async () => {
    const id = await customer({ vatId: 'ATU11111111' })
    const page = await send('GET', `/api/erp/customers/${id}`)
    expect(page.json).toMatchObject({ vatCheckable: true, vatChecks: [] })

    const checked = await send('POST', `/api/erp/customers/${id}/vat-check`)
    expect(checked.json.message).toBe('USt-IdNr. ist gültig.')
    // The qualified query: own id, customer's id, name and address.
    expect(requests.at(-1)).toEqual({ anfragendeUstid: 'DE463748776', angefragteUstid: 'ATU11111111', firmenname: 'Kompanie Wien GmbH', ort: 'Wien', strasse: 'Ring 1', plz: '1010' })

    // Not issued: refused with the BZSt's meaning, and still kept as proof.
    expect((await send('PUT', `/api/erp/customers/${id}`, { kind: 'business', name: 'Kompanie Wien GmbH', street: 'Ring 1', postcode: '1010', city: 'Wien', country: 'AT', vatId: 'ATU99999999' })).status).toBe(200)
    const refused = await send('POST', `/api/erp/customers/${id}/vat-check`)
    expect(refused).toMatchObject({ status: 422, json: { statusMessage: 'Die USt-IdNr. ist nicht vergeben.' } })
    const checks = (await send('GET', `/api/erp/customers/${id}`)).json.vatChecks as VatIdCheck[]
    expect(checks.map(c => [c.vatId, c.outcome, c.status])).toEqual([['ATU99999999', 'invalid', 'evatr-2001'], ['ATU11111111', 'valid', 'evatr-0000']])
    expect(checks[1]).toMatchObject({ resultName: 'A', resultCity: 'A', queryId: expect.stringMatching(/^q\d+$/), queriedAt: '2026-12-16 19:39:38', invoiceId: null })

    // Claude reads the same checks with the customer over MCP.
    const [user] = await sql("SELECT id FROM users WHERE username = 'christian'") as { id: number }[]
    const mcp = (await callTool(await accessToken(user!.id, 'erp:read'), 'get_customer', { id })).structuredContent as { vatCheckable: boolean, vatChecks: { vatId: string, summary: string }[] }
    expect(mcp.vatCheckable).toBe(true)
    expect(mcp.vatChecks.map(c => c.vatId)).toEqual(['ATU99999999', 'ATU11111111'])
    expect(mcp.vatChecks[1]!.summary).toContain('gültig')

    // The proof cannot be changed or removed.
    await expect(sql('UPDATE vat_id_checks SET outcome = ?', ['valid'])).rejects.toThrow()
    await expect(sql('DELETE FROM vat_id_checks')).rejects.toThrow()
  })

  it('checks before finalizing and refuses an invalid id', async () => {
    const before = requests.length
    const valid = await customer({ vatId: 'ATU11111111' })
    const ok = await draft(valid)
    const finalized = await send('POST', `/api/erp/invoices/${ok}/finalize`)
    expect(finalized.status).toBe(200)
    expect(finalized.json.message).toMatch(/^Rechnung R-\d{4}-\d{4} festgeschrieben\.$/)
    const invoice = (await send('GET', `/api/erp/invoices/${ok}`)).json.invoice as InvoiceDetail
    expect(invoice.events.map(e => e.event)).toEqual(['created', 'vat-check', 'finalized'])
    expect(invoice.events[1]!.detail).toMatch(/^ATU11111111 gültig \(Abfrage q\d+, Name A, Ort A\)$/)
    expect(((await sql('SELECT invoice_id AS i FROM vat_id_checks ORDER BY id DESC LIMIT 1')) as { i: number }[])[0]!.i).toBe(ok)

    const invalid = await customer({ vatId: 'ATU99999999' })
    const no = await draft(invalid)
    const refused = await send('POST', `/api/erp/invoices/${no}/finalize`)
    expect(refused.status).toBe(422)
    expect(refused.json.statusMessage).toBe('Die USt-IdNr. ATU99999999 des Kunden ist laut BZSt ungültig: Die USt-IdNr. ist nicht vergeben. Bitte prüf sie in den Kundendaten.')
    expect(((await send('GET', `/api/erp/invoices/${no}`)).json.invoice as InvoiceDetail).status).toBe('draft')

    // The name differs from the register: finalized, with a warning.
    const differs = await draft(await customer({ vatId: 'ATU22222222' }))
    expect((await send('POST', `/api/erp/invoices/${differs}/finalize`)).json.message).toContain('Name oder Adresse weichen vom Register ab')

    // The BZSt is down: finalizing goes on, the message says so.
    const down = await draft(await customer({ vatId: 'ATU55555555' }))
    const outage = await send('POST', `/api/erp/invoices/${down}/finalize`)
    expect(outage.status).toBe(200)
    expect(outage.json.message).toContain('konnte nicht geprüft werden')
    expect(requests.length - before).toBe(4)
  })

  it('leaves German and private customers alone', async () => {
    const before = requests.length
    const german = await customer({ country: 'DE', postcode: '10115', city: 'Berlin', vatId: 'DE123456789' })
    expect((await send('GET', `/api/erp/customers/${german}`)).json.vatCheckable).toBe(false)
    expect((await send('POST', `/api/erp/invoices/${await draft(german)}/finalize`)).status).toBe(200)
    const person = (await send('POST', '/api/erp/customers', { kind: 'private', firstName: 'Anna', lastName: 'Huber', street: 'Gasse 2', postcode: '1020', city: 'Wien', country: 'AT' })).json.id as number
    expect((await send('POST', `/api/erp/invoices/${await draft(person)}/finalize`)).status).toBe(200)
    expect((await send('POST', `/api/erp/customers/${german}/vat-check`)).json.statusMessage).toContain('anderen EU-Staaten')
    expect(requests.length).toBe(before)
  })
})
