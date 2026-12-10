import { describe, expect, it } from 'vitest'
import { csvCents, csvDay, csvRows, isRevolutCsv, readRevolutCsv, repairEncoding } from '../../server/lib/erp/revolutCsv'


describe('Revolut CSV helpers', () => {
  it('repairs twice encoded umlauts', () => {
    expect(repairEncoding('GebÃ¼hr,WÃ¤hrung')).toBe('Gebühr,Währung')
    expect(repairEncoding('Gebühr')).toBe('Gebühr')
  })
  it('reads amounts and dates in both notations', () => {
    expect(csvCents('-12.50')).toBe(-1250)
    expect(csvCents('-12,5')).toBe(-1250)
    expect(csvCents('1,234.56')).toBe(123456)
    expect(csvCents('1.234,56')).toBe(123456)
    expect(csvCents('1.234')).toBe(123400)
    expect(csvCents('0')).toBe(0)
    expect(csvCents('abc')).toBeNull()
    expect(csvDay('2026-12-01 10:15:30')).toBe('2026-12-01')
    expect(csvDay('1.12.2026 10:15')).toBe('2026-12-01')
    expect(csvDay('')).toBeNull()
  })
  it('splits quoted fields', () => {
    expect(csvRows('a,"b, c","d ""e"""\r\n1,2,3\n')).toEqual([['a', 'b, c', 'd "e"'], ['1', '2', '3']])
  })
})

describe('readRevolutCsv', () => {
  // The real header bytes of a German export (UTF-8 written twice), then made-up rows.
  const realHeader = Buffer.from('Art,Produkt,Datum des Beginns,Datum des Abschlusses,Beschreibung,Betrag,GebÃ¼hr,WÃ¤hrung,Status,Kontostand', 'utf8').toString('utf8')
  const csv = [realHeader,
    'Kartenzahlung,Pro,2026-12-02 09:12:01,2026-12-03 11:00:00,Hetzner Online,-23.80,0.00,EUR,ABGESCHLOSSEN,76.20',
    'Kartenzahlung,Pro,2026-12-04 09:12:01,2026-12-05 11:00:00,Anthropic,-20.00,0.37,EUR,ABGESCHLOSSEN,55.83',
    'Überweisung,Pro,2026-12-06 08:00:00,2026-12-06 08:00:01,To pocket EUR Umsatzsteuer,-19.00,0.00,EUR,ABGESCHLOSSEN,36.83',
    'Überweisung,Pocket,2026-12-06 08:00:00,2026-12-06 08:00:01,From EUR Pro,19.00,0.00,EUR,ABGESCHLOSSEN,19.00',
    'Kartenzahlung,Pro,2026-12-07 10:00:00,,Pending Shop,-5.00,0.00,EUR,AUSSTEHEND,',
    'Kartenzahlung,Pro,2026-12-08 10:00:00,2026-12-08 10:00:00,Abgelehnt,-5.00,0.00,EUR,REVERTED,',
  ].join('\n')

  it('recognizes the file by its header', () => {
    expect(isRevolutCsv(realHeader)).toBe(true)
    expect(isRevolutCsv('Type,Product,Started Date,Completed Date,Description,Amount,Fee,Currency,State,Balance')).toBe(true)
    expect(isRevolutCsv('<Document/>')).toBe(false)
    expect(isRevolutCsv('Datum,Betrag')).toBe(false)
  })

  it('reads booked rows, adds the fee and leaves the pocket itself out', () => {
    const s = readRevolutCsv(csv)
    expect(s.format).toBe('revolut-csv')
    expect(s.products).toEqual(['pro'])
    expect(s.bookings.map(b => [b.bookingDate, b.amountCents, b.counterpartyName])).toEqual([
      ['2026-12-03', -2380, 'Hetzner Online'],
      ['2026-12-05', -2037, 'Anthropic'],
      ['2026-12-06', -1900, 'To pocket EUR Umsatzsteuer'],
    ])
    expect(s.bookings[0]!.bookingText).toBe('Kartenzahlung · Pro')
    expect(s.fromDate).toBe('2026-12-03')
    expect(new Set(s.bookings.map(b => b.key)).size).toBe(3)
  })

  it('reads an empty export (only the header)', () => {
    expect(readRevolutCsv(`${realHeader}\n`).bookings).toEqual([])
  })
})
