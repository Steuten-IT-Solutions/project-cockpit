import { describe, expect, it } from 'vitest'
import { describeItems, describeLines, describeText, shortName } from '../../server/lib/erp/describe'

// Item tables as "pdftotext -layout" prints them, in the layouts of the suppliers seen so far.
const table = (...lines: string[]) => lines.join('\n')

describe('what was bought, from the text of an invoice', () => {
  it('reads a shop invoice and leaves out postage and search words', () => {
    expect(describeText(table(
      'Beschreibung                                     Menge   Stückpreis   USt. %   Zwischensumme',
      '                                                         (ohne USt.)           (inkl. USt.)',
      'ACME 256GB Externe SSD, USB 3.2 Portable SSD mit     1      49,91 €      19%         59,39 €',
      'Typ-C/A',
      'ASIN: B000000000',
      'Versandkosten                                               0,00 €      19%          0,00 €',
      '                                              Gesamtpreis    59,39 €',
      'USt. %     Zwischensumme     USt.',
    ))).toBe('ACME 256GB Externe SSD')
  })

  it('names the dearest items first and leaves out what cost nothing', () => {
    expect(describeText(table(
      'Beschreibung                      Menge   Preis pro Einheit    Betrag',
      'Observability Plus                    1              0,00 $    0,00 $',
      'Function Invocations (Qty. 66179)     1              0,01 $    0,01 $',
      '27.08.2026–26.09.2026',
      'Pro                                   1             20,00 $   20,00 $',
      '                                      Zwischensumme           20,01 $',
    ))).toBe('Pro, Function Invocations')
  })

  it('takes the plan of a credit note, not its period or an unused rest', () => {
    expect(describeText(table(
      'Description                                   Qty   Unit price   Tax    Amount',
      '1 × Max plan - 5x (at €90.00 / month)                            19%     €0.00',
      'Oct 15–Nov 15, 2026                                                   (on €90.00)',
      'Subtotal                                                                 €0.00',
    ))).toBe('Max plan - 5x')
    expect(describeText(table(
      'Description                              Qty   Unit price   Tax   Amount',
      'Max plan - 5x                              1       €90.00   19%   €90.00',
      'Unused time on Claude Pro after 15 Jul     1                19%   -€5.45',
      'Total                                                             €84.55',
    ))).toBe('Max plan - 5x')
  })

  it('uses the contract where the item is only a basic fee', () => {
    expect(describeText(table(
      'Pos. Die Leistungen im Überblick   Tarif              Einheiten   Betrag (EUR)   MwSt.',
      'Vertrag: 123456 - Webhosting Standard',
      '1   Grundgebühr                    6,00 EUR je Monat     1 Mon.           6,00   19,0 %',
      '2   Rabatt                         Rabatt auf Grundgebühr                -3,00   19,0 %',
      'Zwischensumme Netto (19,0 %)                                         2,52 EUR',
    ))).toBe('Webhosting Standard')
  })

  it('adds a discount to its item and the domain to its name', () => {
    expect(describeText(table(
      ' Pos.   Artikelbezeichnung                 EUR   Brutto',
      ' ======================================================',
      '   1    VPS Linux M (a12.de):              EUR    -7,00',
      '        1 Monat(e) im Voraus (vom 26.11.2026 bis 25.12.2026),',
      '        Preis/Monat: EUR -7,00 in Summe EUR -7,00 USt.: 19,00%',
      '   2    VPS Linux M (a12.de):              EUR    10,00',
      '   3    Domain .de:                        EUR     1,20',
      '        Domain: example.de',
      ' Umsatzsteuer (19,00%)                     EUR     0,67',
    ))).toBe('VPS Linux M, Domain .de example.de')
  })

  it('finds a name above its amounts, also when it is broken by a hyphen', () => {
    expect(describeText(table(
      'Beschreibung                Einzelpreis   Menge   Einheit   Gesamtpreis',
      'Verstellbare PC-',
      'Halterung ohne Bohren           42,01€     1,00   Stk.           49,99€',
      'Tischgestell E7',
      '                               294,11€     1,00   Stk.          349,99€',
      'Zwischensumme Netto                                             336,12€',
    ))).toBe('Tischgestell E7, Verstellbare PC-Halterung ohne Bohren')
  })

  it('says nothing without a table', () => {
    expect(describeText('')).toBeNull()
    expect(describeText('Rechnung Nr. 4711\nGesamtbetrag 172,50')).toBeNull()
  })
})

describe('describeLines', () => {
  it('describes an e-invoice and shortens long lists', () => {
    expect(describeLines([{ name: 'Microsoft 365 Business Standard', netCents: 1274 }])).toBe('Microsoft 365 Business Standard')
    expect(describeLines([])).toBeNull()
    expect(describeItems(['Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon'].map((name, k) => ({ name, cents: 100 - k })))).toBe('Alpha, Beta, Gamma und 2 weitere')
  })
  it('keeps names short', () => {
    expect(shortName('Kabel, 3m')).toBe('Kabel, 3m')
    expect(shortName(`${'Wort '.repeat(40)}`).length).toBeLessThanOrEqual(70)
  })
})
