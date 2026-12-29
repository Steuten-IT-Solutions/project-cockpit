import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type Client, loggedIn } from './client'
import { BASE, resetDatabase, sql, startServer, stopServer } from './setup'

// Sending the VAT return over ELSTER: privacy confirmation first, settings, the certificate
// (stored encrypted), and what happens without ERiC on the server (as in CI): a clear message,
// nothing stored. ERiC itself is checked by hand, its licence keeps it out of the repository.

const SETTINGS = {
  name: 'Steuten IT Solutions', ownerName: 'Christian Steuten', contactName: 'Christian Steuten', street: 'Musterweg 1', postcode: '48143', city: 'Münster', country: 'DE',
  email: 'info@example.org', vatId: 'DE463748776', taxNumber: '337/5000/1234', iban: 'DE89 3704 0044 0532 0130 00', smallBusiness: true, paymentDays: 14,
}

describe('ELSTER', () => {
  let client: Client
  const send = async (method: string, path: string, body?: unknown) => {
    const response = await client.request(path, { method, body: body === undefined ? undefined : JSON.stringify(body) })
    return { status: response.status, json: await response.json() as Record<string, unknown> }
  }
  const state = async () => (await send('GET', '/api/erp/vat/elster?year=2026')).json as { settings: Record<string, unknown>, missing: string[], missingTest: string[], transmissions: unknown[] }

  beforeAll(async () => {
    await resetDatabase()
    await startServer()
    client = await loggedIn()
    expect((await send('PUT', '/api/erp/settings', SETTINGS)).status).toBe(200)
    const us = (await sql(`INSERT INTO suppliers (name, country, created_at) VALUES ('Vercel Inc.', 'US', NOW())`) as { insertId: number }).insertId
    await sql(`INSERT INTO incoming_invoices (supplier_id, status, kind, number, issue_date, net_cents, tax_cents, gross_cents, currency,
      category, format, file_name, file_type, file_sha256, created_at, updated_at)
      VALUES (?, 'paid', 'invoice', 'V-1', '2026-11-27', 1800, 0, 1800, 'EUR', 'hosting', 'other', 'r.pdf', 'application/pdf', ?, NOW(), NOW())`, [us, '1'.padStart(64, '0')])
  }, 60000)
  afterAll(stopServer)

  it('asks for the privacy confirmation and the settings before anything is sent', async () => {
    const before = await state()
    expect(before.settings).toMatchObject({ privacyConfirmed: false, certificateName: null })
    expect(before.missing).toEqual(['Datenschutzhinweise bestätigen', 'Hersteller-ID eintragen', 'Finanzamt auswählen'])
    expect((await send('POST', '/api/erp/vat/elster/check', { period: '2026-11', test: true })).json.statusMessage).toContain('Datenschutzhinweise bestätigen')

    expect((await send('POST', '/api/erp/vat/elster/privacy')).status).toBe(200)
    expect((await send('PUT', '/api/erp/vat/elster', { taxOffice: '5337', manufacturerId: '123', economicId: '' })).json.statusMessage).toBe('Die Hersteller-ID hat fünf Ziffern.')
    expect((await send('PUT', '/api/erp/vat/elster', { taxOffice: '5337', manufacturerId: '12345', economicId: 'de 463748776-00001' })).status).toBe(200)
    const after = await state()
    expect(after.settings).toMatchObject({ privacyConfirmed: true, taxOffice: '5337', manufacturerId: '12345', economicId: 'DE463748776' })
    expect(after.missing).toEqual([])
  })

  it('stores the certificate encrypted and never hands it out', async () => {
    const pfx = Buffer.from([0x30, 0x82, 0x01, 0x00, 0x02, 0x01, 0x03, 0x42])
    const upload = async (data: Buffer) => {
      const body = new FormData()
      body.append('certificate', new Blob([new Uint8Array(data)]), 'christian.pfx')
      return fetch(`${BASE}/api/erp/vat/elster/certificate`, { method: 'POST', body, headers: { cookie: client.cookie, 'x-csrf-token': client.csrf } })
    }
    expect((await (await upload(Buffer.from('not a certificate'))).json() as { statusMessage: string }).statusMessage).toBe('Das ist keine Zertifikatsdatei (.pfx).')
    expect((await upload(pfx)).status).toBe(200)
    const stored = (await sql('SELECT certificate FROM elster_settings') as { certificate: string }[])[0]!.certificate
    expect(stored).not.toContain(pfx.toString('base64'))
    expect(JSON.stringify(await state())).not.toContain(stored)
    expect((await state()).settings.certificateName).toBe('christian.pfx')
  })

  it('refuses months that cannot be sent and explains a missing ERiC', async () => {
    expect((await send('POST', '/api/erp/vat/elster/send', { period: '2026-11', pin: '', test: true })).json.statusMessage).toBe('Bitte die PIN des Zertifikats eingeben.')
    expect((await send('POST', '/api/erp/vat/elster/check', { period: '2026-10', test: true })).json.statusMessage).toBe('Für diesen Monat gibt es nichts zu melden.')
    expect((await send('POST', '/api/erp/vat/elster/check', { period: '2025-11', test: true })).json.statusMessage).toBe('Für 2025 kann das ERP noch keine Voranmeldung schreiben.')
    // CI has no ERiC (and ERIC_HOME points nowhere): the answer says how to install it.
    const check = await send('POST', '/api/erp/vat/elster/check', { period: '2026-11', test: true })
    expect(check.status).toBe(422)
    expect(check.json.statusMessage).toBe('ERiC ist auf dem Server nicht eingerichtet (cockpit-setup eric).')
    expect((await send('POST', '/api/erp/vat/elster/send', { period: '2026-11', pin: '123456', test: true })).json.statusMessage).toBe('ERiC ist auf dem Server nicht eingerichtet (cockpit-setup eric).')
    expect((await sql('SELECT COUNT(*) AS n FROM vat_transmissions') as { n: number }[])[0]!.n).toBe(0)
  })

  it('hands out the data sent in a transmission as XML', async () => {
    const result = await sql(`INSERT INTO vat_transmissions (period, test, ok, ticket, fields_json, xml, protocol, messages, vat_return_id, created_by, created_at)
      VALUES ('2026-11', 1, 1, 't1', '{}', '<Elster>gesendet</Elster>', NULL, NULL, NULL, NULL, NOW())`) as { insertId: number }
    const response = await client.request(`/api/erp/vat/elster/transmissions/${result.insertId}/xml`)
    expect(response.status).toBe(200)
    expect(response.headers.get('content-disposition')).toContain('ustva-2026-11-test.xml')
    expect(await response.text()).toBe('<Elster>gesendet</Elster>')
    expect((await client.request('/api/erp/vat/elster/transmissions/999999/xml')).status).toBe(404)
    // Without a protocol, only the XML is offered; the protocol route answers 404.
    expect((await client.request(`/api/erp/vat/elster/transmissions/${result.insertId}`)).status).toBe(404)
  })
})
