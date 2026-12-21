import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { classifyDrop, dropFile, DropError, looksLikeStatement, mentionsIban, taxTransferPeriod } from '../../server/lib/erp/drop'
import { zip } from '../../server/lib/erp/zip'

const fixture = (name: string) => readFileSync(resolve(__dirname, 'fixtures', name))
const REVOLUT = 'Art,Produkt,Datum des Beginns,Datum des Abschlusses,Beschreibung,Betrag,GebÃ¼hr,WÃ¤hrung,Status,Kontostand\n'
  + 'Kartenzahlung,Pro,2026-12-02 09:12:01,2026-12-03 11:00:00,Hetzner Online,-23.80,0.00,EUR,ABGESCHLOSSEN,76.20'

describe('classifyDrop', () => {
  it('recognizes bank statements: CAMT XML, a ZIP of them and Revolut CSV', () => {
    expect(classifyDrop(fixture('camt053-v02.xml'), 'auszug.xml')).toBe('bank')
    expect(classifyDrop(fixture('camt052-v08.xml'), 'x')).toBe('bank')
    expect(classifyDrop(zip([{ name: 'a.xml', content: fixture('camt053-v02.xml') }]), 'auszuege.zip')).toBe('bank')
    expect(classifyDrop(Buffer.from(REVOLUT), 'account-statement.csv')).toBe('bank')
  })
  it('takes PDFs, photos and other XML as documents, by content and not by name', () => {
    expect(classifyDrop(Buffer.from('%PDF-1.7\n...'), 'auszug.csv')).toBe('document')
    expect(classifyDrop(Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 0, 0]), 'x')).toBe('document')
    expect(classifyDrop(Buffer.from('<?xml version="1.0"?><rsm:CrossIndustryInvoice/>'), 'rechnung.xml')).toBe('document')
  })
  it('points out ELSTER certificates and refuses everything else', () => {
    expect(classifyDrop(Buffer.from([0x30, 0x82, 0x0A, 0x10, 0x02, 0x01]), 'zertifikat.pfx')).toBe('certificate')
    expect(classifyDrop(Buffer.from('hello'), 'notiz.txt')).toBe('unknown')
    expect(classifyDrop(zip([{ name: 'bild.txt', content: Buffer.from('x') }]), 'a.zip')).toBe('unknown')
    expect(classifyDrop(Buffer.from([0x50, 0x4B, 0x03, 0x04, 1, 2]), 'kaputt.zip')).toBe('unknown')
  })
})

describe('taxTransferPeriod', () => {
  it('reads the month from the reference the VAT page suggests', () => {
    expect(taxTransferPeriod('Empfänger Finanzamt Neuss\nVerwendungszweck 122/5023/1234 Umsatzsteuer 08/2026\n3,28 €')).toBe('2026-08')
  })
  it('needs both the tax office and the reference', () => {
    expect(taxTransferPeriod('Rechnung Nr. 4711\nUmsatzsteuer 19 %\nNetto 10,00')).toBeNull()
    expect(taxTransferPeriod('Umsatzsteuer 08/2026')).toBeNull()
    expect(taxTransferPeriod('An Finanzamt Neuss, Einkommensteuer 2025')).toBeNull()
  })
})

describe('looksLikeStatement and mentionsIban', () => {
  it('tells a printed statement from an invoice', () => {
    expect(looksLikeStatement('Revolut Business\nKontoauszug in EUR\n01.12.2026 – 31.12.2026')).toBe(true)
    expect(looksLikeStatement('Rechnung 2026-17\nBitte überweisen; der Betrag erscheint auf Ihrem Kontoauszug.')).toBe(false)
  })
  it('finds the IBAN with or without spaces', () => {
    expect(mentionsIban('Von: DE89 3704 0044 0532 0130 00', 'DE89370400440532013000')).toBe(true)
    expect(mentionsIban('Von: LT12 3456', 'DE89370400440532013000')).toBe(false)
    expect(mentionsIban('anything', null)).toBe(false)
  })
})

describe('dropFile', () => {
  // Only the checks before anything is read or stored; the full way is in test/integration/inbox.test.ts.
  const services = {} as Parameters<typeof dropFile>[0]
  it('refuses empty, unknown and certificate files without touching the database', async () => {
    await expect(dropFile(services, ['super'], 1, { name: 'a', data: Buffer.alloc(0) })).rejects.toThrow('leer')
    await expect(dropFile(services, ['super'], 1, { name: 'a.txt', data: Buffer.from('hallo') })).rejects.toBeInstanceOf(DropError)
    await expect(dropFile(services, ['super'], 1, { name: 'z.pfx', data: Buffer.from([0x30, 0x82, 1, 2]) })).rejects.toThrow('ELSTER')
  })
  it('needs super for bank statements', async () => {
    await expect(dropFile(services, ['purchasing'], 1, { name: 'a.csv', data: Buffer.from(REVOLUT) })).rejects.toThrow('Rolle Super')
  })
  it('needs super for tax payments and sends printed statements back', async () => {
    const text = (t: string) => async () => ({ text: t, source: 'pdf' as const, problem: null })
    const pdf = Buffer.from('%PDF-1.7')
    await expect(dropFile(services, ['purchasing'], 1, { name: 'u.pdf', data: pdf }, text('Finanzamt Neuss 1/2/3 Umsatzsteuer 11/2026'))).rejects.toThrow('Rolle Super')
    await expect(dropFile(services, ['super'], 1, { name: 'k.pdf', data: pdf }, text('Kontoauszug in EUR'))).rejects.toThrow('CAMT')
  })
})
