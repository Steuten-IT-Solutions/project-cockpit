import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { simpleParser } from 'mailparser'
import { describe, expect, it } from 'vitest'
import { documentMail, type DocumentMailValues, paymentOf } from '../../server/lib/erp/documentMail'
import { mimeMessage } from '../../server/lib/erp/mail'
import type { CompanySettings, InvoiceDetail } from '../../shared/types/erp'

const settings = {
  name: 'Steuten IT Solutions', ownerName: 'Christian Steuten', contactName: null, email: 'info@example.org', phone: '0123 456',
  website: 'https://www.example.org/', iban: 'DE89370400440532013000', bic: 'COBADEFFXXX',
} as CompanySettings
const invoice = {
  state: 'open', issueDate: '2027-01-01', dueDate: '2027-01-15', grossCents: 19125, paidCents: 0, creditedCents: 0, skontoPaidCents: 0, skontoBp: null, skontoDays: null,
} as InvoiceDetail
const values: DocumentMailValues = {
  kind: 'invoice', language: 'de', number: 'R-2027-0001', issueDate: '2027-01-01', grossCents: 19125, dueDate: '2027-01-15',
  person: { salutation: 'mr', firstName: 'Max', lastName: 'Muster' }, payment: paymentOf(invoice),
}
// The texts as the migration stores them: what customers really get.
const [german, english] = [...readFileSync(join(import.meta.dirname, '../../../migrations/0070_invoice_mail_text.sql'), 'utf8').matchAll(/mail_text_invoice(?:_en)? = '(\{anrede\}\n[^']+)'/g)].map(m => m[1]!) as [string, string]

const stored = Object.fromEntries([...readFileSync(join(import.meta.dirname, '../../../migrations/0071_document_mail_texts.sql'), 'utf8').matchAll(/SET mail_text_(\w+) = '([^']+)'/g)].map(m => [m[1]!, m[2]!]))

describe('documentMail', () => {
  it('has a text with layout for every other kind of document', () => {
    const quote = documentMail(stored.quote!, { ...values, kind: 'quote', number: 'A-1', payment: null, terms: true }, settings, '2027-01-01')
    expect(quote.text).toContain('Angebotsnummer: A-1\nDatum: 01.01.2027\nGültig bis: 15.01.2027\nGesamtbetrag: 191,25')
    expect(quote.text).toContain('als zweite PDF bei.')
    expect(documentMail(stored.quote!, { ...values, kind: 'quote', payment: null }, settings, '2027-01-01').text).not.toContain('Geschäftsbedingungen')
    const consumer = documentMail(stored.quote!, { ...values, kind: 'quote', payment: null, terms: true, withdrawal: true }, settings, '2027-01-01')
    expect(consumer.text).toContain('als zweite PDF bei. Auch die Belehrung über Ihr Widerrufsrecht als Verbraucher ist angehängt.')
    expect(quote.text).not.toContain('Widerruf')
    const order = documentMail(stored.order!, { ...values, kind: 'order', number: 'AB-1', payment: null, reference: 'A-1', deliveryDate: '2027-02-01' }, settings, '2027-01-01')
    expect(order.text).toContain('Angebot: A-1\nLeistung bis: 01.02.2027')
    // Cancellations and corrections share one stored text.
    const cancelled = documentMail(stored.cancellation!, { ...values, kind: 'cancellation', number: 'R-2', payment: null, reference: 'R-1' }, settings, '2027-01-01')
    expect(cancelled.text).toContain('unsere Stornorechnung R-2 als PDF. Sie hebt die Rechnung R-1 vollständig auf')
    expect(cancelled.text).toContain('Storniert: R-1\nStornobetrag: 191,25')
    const corrected = documentMail(stored.cancellation_en!, { ...values, language: 'en', kind: 'correction', number: 'R-2', payment: null, reference: 'R-1' }, settings, '2027-01-01')
    expect(corrected.text).toContain('our credit note R-2 attached as a PDF. It reduces the amount of invoice R-1 by €191.25.')
    for (const mail of [quote, order, cancelled, corrected]) {
      expect(mail.html).not.toBeNull()
      expect(mail.text).not.toMatch(/\{\w+\}|IBAN|\n{3}/)
    }
    expect(Object.keys(stored)).toHaveLength(6)
  })

  it('writes the invoice mail with box, payment sentence and signature', async () => {
    const mail = documentMail(german, values, settings, '2027-01-01')
    expect(mail.text).toBe(`Sehr geehrter Herr Muster,

vielen Dank für Ihr Vertrauen. Im Anhang finden Sie unsere Rechnung R-2027-0001 als PDF. Hier die wichtigsten Angaben auf einen Blick:

Rechnungsnummer: R-2027-0001
Datum: 01.01.2027
Zahlbar bis: 15.01.2027
Rechnungsbetrag: 191,25\u00A0€

Bankverbindung
Empfänger: Steuten IT Solutions
IBAN: DE89 3704 0044 0532 0130 00
BIC: COBADEFFXXX
Verwendungszweck: R-2027-0001

Bitte überweisen Sie 191,25\u00A0€ bis zum 15.01.2027 unter Angabe der Rechnungsnummer.

Haben Sie Fragen zur Rechnung? Dann antworten Sie einfach auf diese E-Mail.

Mit freundlichen Grüßen

Christian Steuten
Inhaber · Steuten IT Solutions
info@example.org
Tel. 0123 456
www.example.org`)
    // A mail program finds both versions, the logo inside the message and only the PDF as a file.
    const parsed = await simpleParser(mimeMessage({ from: 'a@example.org', to: 'b@example.org', subject: 's', ...mail, attachments: [{ filename: 'R.pdf', contentType: 'application/pdf', content: Buffer.from('%PDF') }] }))
    expect(parsed.text).toContain('Sehr geehrter Herr Muster,')
    expect(parsed.html).toContain('Sehr geehrter Herr Muster,')
    expect(parsed.html).not.toMatch(/\{\w+\}|https?:\/\/(?!www\.example\.org)/)
    expect(parsed.attachments.map(a => [a.contentType, a.related ?? false])).toEqual([['image/png', true], ['application/pdf', false]])
  })

  it('offers Skonto until its last day and not after a part payment', () => {
    const skonto = { ...invoice, skontoBp: 250, skontoDays: 7 }
    const text = (i: InvoiceDetail, today: string) => documentMail('{zahlung}', { ...values, payment: paymentOf(i) }, settings, today).text
    expect(text(skonto, '2027-01-08')).toBe('Bitte überweisen Sie 191,25\u00A0€ bis zum 15.01.2027 unter Angabe der Rechnungsnummer. Bei Zahlung bis zum 08.01.2027 können Sie 2,5\u00A0% Skonto abziehen und überweisen dann 186,47\u00A0€.')
    expect(text(skonto, '2027-01-09')).not.toContain('Skonto')
    expect(text({ ...skonto, paidCents: 10000 }, '2027-01-02')).toBe('Bitte überweisen Sie 91,25\u00A0€ bis zum 15.01.2027 unter Angabe der Rechnungsnummer.')
    expect(text({ ...invoice, state: 'overdue' }, '2027-01-16')).toContain('war am 15.01.2027 fällig')
  })

  it('asks for no money when nothing is owed', () => {
    for (const state of ['paid', 'cancelled'] as const) {
      const { text } = documentMail(german, { ...values, payment: paymentOf({ ...invoice, state }) }, settings, '2027-01-01')
      expect(text).toContain('Es ist keine Zahlung mehr fällig.')
      expect(text).not.toMatch(/IBAN|überweisen|Zahlbar/)
    }
    expect(documentMail('A\n\n{zahlung}\n\nB', { ...values, kind: 'quote', payment: null }, settings, '2027-01-01').text).toBe('A\n\nB')
  })

  it('writes English invoices in English', () => {
    const { text } = documentMail(english, { ...values, language: 'en' }, settings, '2027-01-01')
    expect(text).toContain('Dear Mr Muster,\n\nThank you for your business. Please find our invoice R-2027-0001 attached')
    expect(text).toContain('Invoice no.: R-2027-0001\nDate: 1 Jan 2027\nPayable by: 15 Jan 2027\nInvoice amount: €191.25')
    expect(text).toContain('Please transfer €191.25 by 15 Jan 2027')
    expect(text).toContain('Owner · Steuten IT Solutions')
  })

  it('keeps texts without layout as plain text and escapes values in HTML', () => {
    expect(documentMail('Anbei {dokument} {nummer}.', values, settings, '2027-01-01')).toEqual({ text: 'Anbei Rechnung R-2027-0001.', html: null })
    expect(documentMail(null, values, settings, '2027-01-01').html).toBeNull()
    const { html } = documentMail('{anrede}\n\n<b>{signatur}', { ...values, person: { salutation: null, firstName: null, lastName: '<img src=x>' } }, settings, '2027-01-01')
    expect(html!.html).toContain('Guten Tag &lt;img src=x&gt;,')
    expect(html!.html).toContain('&lt;b&gt;')
  })
})
