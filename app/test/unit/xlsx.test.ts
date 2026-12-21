import { describe, expect, it } from 'vitest'
import { isTaxOffice, noInvoiceReason } from '../../server/lib/erp/bankMatch'
import { readRevolutCsv } from '../../server/lib/erp/revolutCsv'
import { unzip } from '../../server/lib/erp/unzip'
import { isXlsx, xlsxAsCsv, xlsxRows } from '../../server/lib/erp/xlsx'
import { zip } from '../../server/lib/erp/zip'

/** A minimal workbook like Revolut's "Excel" statement: whole CSV lines in column A, as shared strings. */
function workbook(rows: string[][]): Buffer {
  const strings: string[] = []
  const index = (s: string) => (strings.includes(s) ? strings.indexOf(s) : strings.push(s) - 1)
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;')
  const sheetRows = rows.map((r, i) => `<row r="${i + 1}">${r.map((v, j) => `<c r="${String.fromCharCode(65 + j)}${i + 1}" t="s"><v>${index(v)}</v></c>`).join('')}</row>`).join('')
  const ns = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"'
  return zip([
    { name: 'xl/workbook.xml', content: Buffer.from(`<workbook ${ns} xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="in" sheetId="1" r:id="rId1"/></sheets></workbook>`) },
    { name: 'xl/_rels/workbook.xml.rels', content: Buffer.from('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="worksheet" Target="worksheets/sheet1.xml"/></Relationships>') },
    { name: 'xl/sharedStrings.xml', content: Buffer.from(`<sst ${ns}>${strings.map(s => `<si><t>${esc(s)}</t></si>`).join('')}</sst>`) },
    { name: 'xl/worksheets/sheet1.xml', content: Buffer.from(`<worksheet ${ns}><sheetData>${sheetRows}</sheetData></worksheet>`) },
  ])
}

const HEADER = 'Art,Produkt,Datum des Beginns,Datum des Abschlusses,Beschreibung,Betrag,GebÃ¼hr,WÃ¤hrung,Status,Kontostand'

describe('xlsx', () => {
  it('reads CSV lines from column A, as Revolut writes them', () => {
    const file = workbook([[HEADER], ['Transfer,Pro,2026-12-18 21:45:37,2026-12-18 21:45:38,To Finanzamt Neuss,-3.28,0.00,EUR,ABGESCHLOSSEN,96.72']])
    expect(isXlsx(unzip(file))).toBe(true)
    const s = readRevolutCsv(xlsxAsCsv(file))
    expect(s.products).toEqual(['pro'])
    expect(s.bookings.map(b => [b.bookingDate, b.amountCents, b.counterpartyName])).toEqual([['2026-12-18', -328, 'To Finanzamt Neuss']])
  })

  it('reads real columns and quotes them as CSV', () => {
    const file = workbook([['a', 'b, c'], ['1', 'x & y']])
    expect(xlsxRows(file)).toEqual([['a', 'b, c'], ['1', 'x & y']])
    expect(xlsxAsCsv(file)).toBe('a,"b, c"\n1,x & y')
  })
})

describe('tax office payments', () => {
  it('needs no invoice', () => {
    const b = { counterpartyName: 'To Finanzamt Neuss', counterpartyIban: null, purpose: 'To Finanzamt Neuss', bookingText: 'Transfer · Pro' }
    expect(isTaxOffice(b)).toBe(true)
    expect(noInvoiceReason(b, { ibans: [], names: [] })).toContain('Finanzamt')
    expect(noInvoiceReason({ ...b, counterpartyName: 'Hetzner', purpose: 'Hetzner' }, { ibans: [], names: [] })).toBeNull()
  })
})
