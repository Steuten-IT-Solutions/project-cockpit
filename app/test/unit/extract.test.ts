import { describe, expect, it } from 'vitest'
import { amountCents, currencyOf, dateIso, extractFields } from '../../server/lib/erp/extract'

const OWN = { iban: 'DE89370400440532013000', vatId: 'DE463748776' }
const SUPPLIERS = [
  { id: 1, name: 'Hetzner Online GmbH', vatId: 'DE812871812', iban: null },
  { id: 2, name: 'Strato AG', vatId: null, iban: 'DE02120300000000202051' },
]

// Text as pdftotext -layout prints a typical German invoice.
const INVOICE = `
Muster Software GmbH · Hauptstraße 5 · 10115 Berlin
Steuten IT Solutions
Musterweg 1                                         Rechnungsnummer:      RE-2026/0815
48143 Münster                                       Rechnungsdatum:       20.11.2026
                                                    Leistungsdatum:       15.11.2026
                                                    Ihre USt-IdNr.:       DE 463 748 776
Rechnung

Pos.  Bezeichnung                Menge   Einzelpreis      Gesamt
1     Lizenz Jahresabo           1       100,00 €         100,00 €
2     Support                    2,5     40,00 €          100,00 €

                                         Summe netto       200,00 €
                                         zzgl. 19 % MwSt.   38,00 €
                                         Gesamtbetrag      238,00 €

Zahlbar innerhalb von 14 Tagen ohne Abzug.
IBAN: DE02 1203 0000 0000 2020 51   BIC: BYLADEM1001
USt-IdNr.: DE123456789
`

describe('reading incoming invoices without e-invoice data', () => {
  it('reads amounts and dates in German and English style', () => {
    expect(amountCents('1.234,56')).toBe(123456)
    expect(amountCents('1,234.56')).toBe(123456)
    expect(amountCents('38,00')).toBe(3800)
    expect(amountCents('1.234.56')).toBeNull()
    expect(dateIso('20.11.2026')).toBe('2026-11-20')
    expect(dateIso('20.11.26')).toBe('2026-11-20')
    expect(dateIso('2026-11-20')).toBe('2026-11-20')
    expect(dateIso('3. Dezember 2026')).toBe('2026-12-03')
    expect(dateIso('31.02.2026')).toBeNull()
    expect(dateIso('November 27, 2026')).toBe('2026-11-27')
    expect(dateIso('Sept 3rd, 2026')).toBe('2026-09-03')
    expect(dateIso('Dec 1 2026')).toBe('2026-12-01')
    expect(dateIso('27 Nov 2026')).toBe('2026-11-27')
    expect(dateIso('4. März 2026')).toBe('2026-03-04')
    expect(dateIso('February 30, 2026')).toBeNull()
    expect(dateIso('Augsburg 12 2026')).toBeNull()
  })

  it('fills the fields of a typical invoice', () => {
    expect(extractFields(INVOICE, SUPPLIERS, OWN)).toEqual({
      number: 'RE-2026/0815', description: 'Lizenz Jahresabo, Support', issueDate: '2026-11-20', dueDate: '2026-12-04',
      netCents: 20000, taxCents: 3800, grossCents: 23800,
      // The own IBAN and VAT id (buyer) are skipped; the supplier is known by its IBAN.
      iban: 'DE02120300000000202051', vatId: 'DE123456789', supplierId: 2, currency: 'EUR', kind: 'invoice',
    })
  })

  it('adds up two tax rates and leaves out what does not add up', () => {
    const two = `Rechnung Nr. 4711\nDatum: 01.12.2026\nNetto 150,00\nUSt 19 % 19,00\nUSt 7 % 3,50\nGesamtbetrag 172,50\nfällig am 15.12.2026`
    expect(extractFields(two, SUPPLIERS, OWN)).toMatchObject({ number: '4711', netCents: 15000, taxCents: 2250, grossCents: 17250, dueDate: '2026-12-15' })
    const wrong = `Rechnungsnummer 12\nNetto 100,00\nMwSt 10,00\nGesamtbetrag 150,00`
    expect(extractFields(wrong, [], OWN)).toMatchObject({ netCents: null, taxCents: null, grossCents: 15000 })
  })

  it('takes a small business invoice as net without tax', () => {
    const small = `Rechnungsnr.: 2026-07\nRechnungsdatum 05.11.2026\nGesamtbetrag: 80,00 €\nGemäß § 19 UStG wird keine Umsatzsteuer berechnet.`
    expect(extractFields(small, [], OWN)).toMatchObject({ number: '2026-07', netCents: 8000, taxCents: 0, grossCents: 8000 })
  })

  it('does not take a word for the number or a rate for an amount', () => {
    const text = `Rechnung vom 03.11.2026\nRechnungsnummer: siehe unten\nHetzner Online GmbH\nSumme 19,00 %\nTotal 12,34`
    expect(extractFields(text, SUPPLIERS, OWN)).toMatchObject({ number: null, issueDate: '2026-11-03', grossCents: 1234, supplierId: 1 })
    expect(extractFields('', SUPPLIERS, OWN)).toEqual({
      number: null, description: null, issueDate: null, dueDate: null, netCents: null, taxCents: null, grossCents: null, iban: null, vatId: null, supplierId: null, currency: 'EUR', kind: 'invoice',
    })
  })

  it('notices invoices in another currency', () => {
    const us = `Invoice #INV-2026-118\nDate: 2026-11-03\nSubtotal $1,000.00\nTax $0.00\nTotal amount due: $1,000.00 USD`
    expect(extractFields(us, [], OWN)).toMatchObject({ number: 'INV-2026-118', grossCents: 100000, currency: 'USD' })
    expect(currencyOf('Summe 12,00 € (USD-Konto: nein)')).toBe('EUR')
    expect(currencyOf('Total: £20.00')).toBe('GBP')
    expect(currencyOf('Betrag 10,00')).toBe('EUR')
  })

  it('notices credit notes', () => {
    expect(extractFields('Gutschrift Nr. G-12\nDatum 05.11.2026\nGesamtbetrag 23,80 €', [], OWN)).toMatchObject({ number: 'G-12', kind: 'credit', grossCents: 2380 })
    expect(extractFields('Credit note CN-7\nTotal $5.00', [], OWN)).toMatchObject({ kind: 'credit', currency: 'USD' })
  })

  it('takes the number of the credit note, not of the corrected invoice', () => {
    // A German refund receipt (Vercel): the credit note's number stands in brackets only.
    const refund = `Rückerstattung
Rechnungsnummer ABCD1234-0009
Belegnummer     1111-2222
Ausstellungsdatum 28. Dezember 2026
Zwischensumme                                 20,00 $
Gesamtbetrag ohne Steuer                      20,00 $
Standard - GERMANY (19 % auf 20,00 $)          3,80 $
Gesamtbetrag                                  23,80 $
(ABCD1234-0009-CN-01) Pro            19 %    -20,00 $
Zwischensumme der Gutschrift                 -20,00 $
Gutgeschriebener Betrag zzgl. Steuer         -20,00 $
Standard - GERMANY (19 % auf 20,00 $)         -3,80 $
Gutgeschriebene Gesamtsumme                  -23,80 $
Angepasste Gesamtsumme der Rechnung            0,00 $`
    expect(extractFields(refund, [], OWN)).toMatchObject({ number: 'ABCD1234-0009-CN-01', kind: 'credit', issueDate: '2026-12-28', netCents: 2000, taxCents: 380, grossCents: 2380 })
    // Two credit notes for one invoice: not guessed.
    expect(extractFields(`${refund}\n(ABCD1234-0009-CN-02) Pro`, [], OWN).number).toBeNull()
    // Any other supplier: the credit note's label wins wherever it stands.
    expect(extractFields('Gutschrift\nRechnungsnummer: R-5\nGutschriftsnummer: G-6', [], OWN).number).toBe('G-6')
    expect(extractFields('Rückerstattung\nRechnungsnummer: R-5', [], OWN).number).toBe('R-5')
  })

  it('takes the credited sums of a refund of the tax only, not those of the invoice', () => {
    const refund = `Refund
Invoice number  ABCD1234-0009
Date issued  December 28, 2026
Subtotal  €90.00
Total excluding tax  €90.00
VAT - Germany (19% on €90.00)  €17.10
Total  €107.10
(ABCD1234-0009-CN-01) 1 × Plan (at €90.00 / month)  19%  €0.00
Credited subtotal  €0.00
VAT - Germany (19% on €90.00)  -€17.10
Credited total  -€17.10
Adjusted invoice total  €90.00`
    expect(extractFields(refund, [], OWN)).toMatchObject({ number: 'ABCD1234-0009-CN-01', netCents: 0, taxCents: 1710, grossCents: 1710, currency: 'EUR' })
    const note = `Credit Note
Credit Note  ABCD1234-0009-CN-01
Invoice  ABCD1234-0009
Subtotal  €0.00
VAT - Germany (19% on €90.00)  €17.10
Adjustment total  €17.10
Total credit  €17.10`
    expect(extractFields(note, [], OWN)).toMatchObject({ number: 'ABCD1234-0009-CN-01', kind: 'credit', netCents: 0, taxCents: 1710, grossCents: 1710 })
  })

  it('reads English labels and dates as on a Stripe invoice', () => {
    const stripe = `Invoice
Invoice number      ABCD1234-0007
Date of issue       November 3, 2026
Date due            November 17, 2026

Anthropic, PBC                         Bill to
548 Market Street                      Steuten IT Solutions

$118.00 USD due November 17, 2026

Description                 Qty     Unit price      Amount
Claude Max                  1       $100.00         $100.00
Subtotal                                            $100.00
Tax (18%)                                            $18.00
Total                                               $118.00
Amount due                                          $118.00 USD`
    expect(extractFields(stripe, [], OWN)).toMatchObject({
      number: 'ABCD1234-0007', issueDate: '2026-11-03', dueDate: '2026-11-17', netCents: 10000, taxCents: 1800, grossCents: 11800, currency: 'USD',
    })
    // The due date also when only the sentence says it, and not the date of service for the invoice date.
    expect(extractFields('Date of service: 01 Oct 2026\nIssue date: 02 Oct 2026\n$5.00 due Oct 16, 2026', [], OWN))
      .toMatchObject({ issueDate: '2026-10-02', dueDate: '2026-10-16' })
  })

  it('does not take the total before tax for the gross amount', () => {
    // The sums block of a German Stripe invoice (Vercel) as pdftotext prints it.
    const german = `Pro                    1      20,00 $      19 %      20,00 $
Zwischensumme                                 20,00 $
Gesamtbetrag ohne Steuer                      20,00 $
Standard - GERMANY (19 % auf 20,00 $)          3,80 $
Gesamtbetrag                                  23,80 $
Fälliger Betrag                               23,80 $`
    expect(extractFields(german, [], OWN)).toMatchObject({ netCents: 2000, taxCents: 380, grossCents: 2380, currency: 'USD' })
    // In English, with a discount between the subtotal and the net total.
    const english = `Subtotal $30.00
Discount -$10.00
Total excluding tax $20.00
Standard - GERMANY (19% on $20.00) $3.80
Total $23.80
Amount due $23.80`
    expect(extractFields(english, [], OWN)).toMatchObject({ netCents: 2000, taxCents: 380, grossCents: 2380 })
    expect(extractFields('Gesamtbetrag ohne MwSt. 100,00 €\nMwSt. 19 % 19,00 €\nGesamtbetrag inkl. MwSt. 119,00 €', [], OWN))
      .toMatchObject({ netCents: 10000, taxCents: 1900, grossCents: 11900 })
  })
})
