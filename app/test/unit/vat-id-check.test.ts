import { describe, expect, it } from 'vitest'
import { addressDiffers, checkSummary, needsVatIdCheck, queryBzst, readAnswer, utcOf } from '../../server/lib/erp/vatIdCheck'

describe('needsVatIdCheck', () => {
  it('checks business customers with a VAT id of another EU state', () => {
    expect(needsVatIdCheck({ kind: 'business', vatId: 'ATU12345678' })).toBe(true)
    // Greece's VAT ids start with EL.
    expect(needsVatIdCheck({ kind: 'business', vatId: 'EL123456789' })).toBe(true)
    expect(needsVatIdCheck({ kind: 'business', vatId: 'DE123456789' })).toBe(false)
    expect(needsVatIdCheck({ kind: 'business', vatId: 'CHE123456789' })).toBe(false)
    expect(needsVatIdCheck({ kind: 'business', vatId: null })).toBe(false)
    expect(needsVatIdCheck({ kind: 'private', vatId: 'ATU12345678' })).toBe(false)
  })
})

describe('readAnswer', () => {
  it('reads a qualified confirmation', () => {
    expect(readAnswer({ id: '9c0d3c2479d5af1b', anfrageZeitpunkt: '2026-12-16T20:39:39.440614778+01:00', status: 'evatr-0000', ergFirmenname: 'A', ergStrasse: 'B', ergPlz: 'D', ergOrt: 'A' })).toEqual({
      outcome: 'valid', status: 'evatr-0000', message: 'Die USt-IdNr. ist gültig.', resultName: 'A', resultStreet: 'B', resultPostcode: 'D', resultCity: 'A',
      validFrom: null, validUntil: null, queryId: '9c0d3c2479d5af1b', queriedAt: '2026-12-16 19:39:39',
    })
  })

  it('tells invalid ids from failed queries', () => {
    expect(readAnswer({ status: 'evatr-2001' })).toMatchObject({ outcome: 'invalid', message: 'Die USt-IdNr. ist nicht vergeben.' })
    expect(readAnswer({ status: 'evatr-2006', gueltigAb: '2020-01-01', gueltigBis: '2025-06-30' })).toMatchObject({ outcome: 'invalid', validFrom: '2020-01-01', validUntil: '2025-06-30' })
    expect(readAnswer({ status: 'evatr-0012' }).outcome).toBe('invalid')
    // A problem with the own id says nothing about the customer's.
    expect(readAnswer({ status: 'evatr-2005' })).toMatchObject({ outcome: 'failed', message: expect.stringContaining('eigene USt-IdNr.') })
    expect(readAnswer({ status: 'evatr-0011' }).outcome).toBe('failed')
    expect(readAnswer({ status: 'evatr-9999' })).toMatchObject({ outcome: 'failed', message: expect.stringContaining('evatr-9999') })
    expect(readAnswer('nonsense')).toMatchObject({ outcome: 'failed', status: null, queryId: null })
    // Only the letters A to D count as field results.
    expect(readAnswer({ status: 'evatr-0000', ergFirmenname: 'X' }).resultName).toBeNull()
  })

  it('converts the BZSt time to UTC', () => {
    expect(utcOf('2026-07-01T09:00:00.123456789+02:00')).toBe('2026-07-01 07:00:00')
    expect(utcOf('later')).toBeNull()
    expect(utcOf(5)).toBeNull()
  })
})

describe('queryBzst', () => {
  const query = { vatId: 'ATU12345678', requesterVatId: 'DE463748776', name: 'Kompanie GmbH', street: '', postcode: '1010', city: 'Wien' }

  it('posts the qualified query and leaves empty fields out', async () => {
    let sent: { url: string, init: RequestInit } | null = null
    const fake = (async (url: string, init: RequestInit) => {
      sent = { url, init }
      return new Response(JSON.stringify({ id: 'x1', status: 'evatr-0000', ergFirmenname: 'A', ergOrt: 'A', ergPlz: 'A', ergStrasse: 'C' }), { status: 200 })
    }) as unknown as typeof fetch
    const answer = await queryBzst(query, 'https://bzst.test/abfrage', fake)
    expect(answer).toMatchObject({ outcome: 'valid', queryId: 'x1', resultStreet: 'C' })
    expect(sent!.url).toBe('https://bzst.test/abfrage')
    expect(sent!.init.method).toBe('POST')
    expect(JSON.parse(sent!.init.body as string)).toEqual({ anfragendeUstid: 'DE463748776', angefragteUstid: 'ATU12345678', firmenname: 'Kompanie GmbH', ort: 'Wien', plz: '1010' })
  })

  it('reads error answers and never throws', async () => {
    const notIssued = (async () => new Response(JSON.stringify({ status: 'evatr-2001' }), { status: 404 })) as unknown as typeof fetch
    expect((await queryBzst(query, 'https://bzst.test', notIssued)).outcome).toBe('invalid')
    const html = (async () => new Response('<html>Wartung</html>', { status: 502 })) as unknown as typeof fetch
    expect(await queryBzst(query, 'https://bzst.test', html)).toMatchObject({ outcome: 'failed', message: expect.stringContaining('nicht erreichbar') })
    const offline = (async () => { throw new TypeError('fetch failed') }) as unknown as typeof fetch
    const original = console.error
    console.error = () => {}
    try {
      expect((await queryBzst(query, 'https://bzst.test', offline)).outcome).toBe('failed')
    }
    finally {
      console.error = original
    }
  })
})

describe('checkSummary and addressDiffers', () => {
  it('describes a check for the invoice history', () => {
    expect(checkSummary({ vatId: 'ATU1', outcome: 'valid', message: 'ok', queryId: 'q1', resultName: 'A', resultCity: 'D' })).toBe('ATU1 gültig (Abfrage q1, Name A, Ort D)')
    expect(checkSummary({ vatId: 'ATU1', outcome: 'failed', message: 'Das BZSt ist gerade nicht erreichbar.', queryId: null, resultName: null, resultCity: null }))
      .toBe('ATU1 nicht geprüft: Das BZSt ist gerade nicht erreichbar.')
  })

  it('flags a differing name or address only', () => {
    expect(addressDiffers({ resultName: 'A', resultStreet: 'D', resultPostcode: 'C', resultCity: 'A' })).toBe(false)
    expect(addressDiffers({ resultName: 'B', resultStreet: null, resultPostcode: null, resultCity: 'A' })).toBe(true)
  })
})
