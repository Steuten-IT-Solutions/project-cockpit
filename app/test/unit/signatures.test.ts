import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { appointmentLabel, articlePrice, confirmLabel, contractName, EARLY_START, EMAIL_CONSENT, maybeBeforePeriodEnds, signatureSentences, type SignatureFacts, standardPrice, strokesFrom, orderStatus } from '../../shared/lib/signatures'
import { confirmFromBody, signatureFromBody, signedFileName, signFromBody } from '../../server/lib/erp/signatures'
import { letterMail } from '../../server/lib/erp/documentMail'
import type { CompanySettings } from '../../shared/types/erp'
import { withdrawalFromBody, withdrawalReceipt } from '../../server/lib/erp/withdrawals'

const INK = [[[100, 500], [900, 300], [1500, 700]]]
const job: SignatureFacts = { kind: 'job', company: 'Steuten IT Solutions', document: null, termsDate: '2027-01-01', withdrawal: true, consumer: true }
const body = { signerName: 'Erika Muster', place: 'Berlin', strokes: INK, receiptStrokes: INK, delivery: 'paper' }

describe('signatures', () => {
  it('proposes the default article with the price of the customer', () => {
    const entry = { id: 1, catalogItemId: 7, customerId: null, customerName: null, categoryId: 1, categoryName: 'Privat', unitPriceCents: 9000, validFrom: null, validUntil: '2027-06-30', note: null }
    const article = { id: 7, name: 'IT-Support', description: null, unit: 'HUR', unitPriceCents: 16000, vatRate: 0, intervalMonths: null, isDefault: true, archived: false, prices: [entry] }
    const customer = { id: 5, kind: 'private', categoryId: 1 }
    const sentence = (amount: string) => `IT-Support: ${amount} je Stunde, abgerechnet auf die Minute genau`
    const clean = (p: ReturnType<typeof standardPrice>) => p && { ...p, price: p.price.replace(/\u00a0/g, ' ') }
    expect(clean(standardPrice([article], customer, '2027-01-01'))).toMatchObject({ id: 7, name: 'IT-Support', price: sentence('90,00 €'), source: 'standard' })
    expect(clean(standardPrice([article], customer, '2027-07-01'))).toMatchObject({ id: 7, name: 'IT-Support', price: sentence('160,00 €'), source: 'standard' })
    // Without a category the private price cannot apply: say so.
    expect(clean(standardPrice([article], { ...customer, categoryId: null }, '2027-01-01'))).toMatchObject({ id: 7, name: 'IT-Support', price: sentence('160,00 €'), source: 'uncategorized' })
    expect(standardPrice([{ ...article, isDefault: false }], customer, '2027-01-01')).toBeNull()
  })

  it('accepts only drawn strokes inside the pad', () => {
    expect(strokesFrom(INK)).toEqual(INK)
    expect(strokesFrom([])).toBeNull()
    expect(strokesFrom([[[100, 500]]])).toBeNull()
    expect(strokesFrom([[[0, 0], [3001, 0]]])).toBeNull()
    expect(strokesFrom([[[0, 0], [1000.5, 0]]])).toBeNull()
    expect(strokesFrom([Array.from({ length: 8001 }, (_, i) => [i % 3000, 1])])).toBeNull()
  })

  it('writes the sentences the choices ask for', () => {
    const none = signatureSentences(job, { termsFuture: false, earlyStart: false, delivery: 'paper', channel: 'onsite' })
    expect(none.main).toHaveLength(3)
    expect(none.main.at(-1)).toContain('nicht verlangt')
    expect(none.receipt[0]).toContain('auf Papier')
    const all = signatureSentences(job, { termsFuture: true, earlyStart: true, delivery: 'email', channel: 'onsite' })
    expect(all.main).toEqual(expect.arrayContaining([...EARLY_START, EMAIL_CONSENT]))
    // A company ordering by quote: no word about a withdrawal.
    const company = signatureSentences({ ...job, kind: 'document', withdrawal: false, document: { kind: 'quote', number: 'A-2027-0001', issueDate: '2027-01-02' } }, { termsFuture: false, earlyStart: false, delivery: null, channel: 'onsite' })
    expect(company.main).toEqual(['Ich nehme das Angebot A-2027-0001 vom 02.01.2027 an.', 'Es gelten die beigefügten AGB (Stand: 01.01.2027). Ich bin mit ihrer Geltung einverstanden.'])
    expect(company.receipt).toEqual([])
    expect(signatureSentences({ ...job, kind: 'terms', withdrawal: false }, { termsFuture: true, earlyStart: false, delivery: null, channel: 'onsite' }).main).toHaveLength(1)
  })

  it('uses the same wording for the early start as the withdrawal notice', () => {
    const php = readFileSync(join(import.meta.dirname, '../../../src/Invoicing/WithdrawalPdf.php'), 'utf8')
    for (const sentence of EARLY_START) expect(php).toContain(sentence)
  })

  it('checks what the customer must give', () => {
    expect(signFromBody(body, job)).toMatchObject({ delivery: 'paper', earlyStart: false, termsFuture: false })
    expect(signFromBody({ ...body, delivery: undefined }, job)).toContain('Papier oder per E-Mail')
    expect(signFromBody({ ...body, receiptStrokes: [] }, job)).toContain('Empfang')
    expect(signFromBody({ ...body, strokes: 'x' }, job)).toContain('unterschreiben')
    // Without a right of withdrawal these fields mean nothing and are dropped.
    expect(signFromBody({ ...body, earlyStart: true }, { ...job, withdrawal: false })).toMatchObject({ delivery: null, earlyStart: false, receiptStrokes: null })
    expect(signatureFromBody({ customerId: 1, kind: 'job', subject: 'x' })).toContain('Preis')
    expect(signatureFromBody({ documentId: 3 })).toMatchObject({ kind: 'document', documentId: 3 })
  })

  it('agrees on an hourly rate without ordering anything or asking how long it takes', () => {
    const rate: SignatureFacts = { ...job, kind: 'rate', withdrawal: false }
    const { main, receipt } = signatureSentences(rate, { termsFuture: true, earlyStart: false, delivery: null, channel: 'onsite' })
    expect(main).toHaveLength(4)
    expect(main[0]).toContain('Stundensatz gilt')
    expect(main[1]).toContain('AGB (Stand: 01.01.2027)')
    expect(main[2]).toContain('verpflichtet mich nicht')
    expect(main[3]).toContain('zu jedem einzelnen Auftrag')
    expect(receipt).toEqual([])
    expect(signatureSentences({ ...rate, consumer: false }, { termsFuture: true, earlyStart: false, delivery: null, channel: 'link' }).main).toHaveLength(3)
    expect(signatureFromBody({ customerId: 1, kind: 'rate', price: '90 € je Stunde' })).toMatchObject({ kind: 'rate', subject: 'Beratung und IT-Support' })
    expect(signatureFromBody({ customerId: 1, kind: 'rate' })).toContain('Stundensatz')
  })

  it('confirms by link without a drawing', () => {
    expect(confirmFromBody({ signerName: ' ' }, job)).toContain('Namen')
    // Only a real true counts as ticked.
    expect(confirmFromBody({ signerName: 'Erika', earlyStart: 'true' }, job)).toMatchObject({ channel: 'link', place: null, earlyStart: false, termsFuture: false })
    const input = confirmFromBody({ signerName: 'Erika', earlyStart: true }, job)
    if (typeof input === 'string') throw new Error(input)
    const { main, receipt } = signatureSentences(job, input)
    expect(main).toEqual(expect.arrayContaining([...EARLY_START]))
    expect(main).not.toContain(EMAIL_CONSENT)
    expect(receipt).toEqual([])
    // § 312j Abs. 3 BGB: without these words a consumer's order does not count.
    expect(confirmLabel('job')).toBe('Zahlungspflichtig bestellen')
  })

  it('names an order by its number, and older ones as the customer knows them', () => {
    expect(contractName({ id: 12, kind: 'job', number: 'AU-2027-0001' })).toBe('Auftrag AU-2027-0001')
    expect(contractName({ id: 9, kind: 'job', number: null })).toBe('Auftrag Nr. 9')
    expect(contractName({ id: 10, kind: 'rate', number: null })).toBe('Vereinbarung Nr. 10')
    const job = { id: 9, kind: 'job' as const, documentNumber: null }
    expect(signedFileName({ ...job, number: 'AU-2027-0001' })).toBe('AU-2027-0001_unterschrieben.pdf')
    expect(signedFileName({ ...job, number: null })).toBe('Auftrag_unterschrieben_9.pdf')
  })

  it('takes a withdrawal and acknowledges it with content, date and time', () => {
    expect(withdrawalFromBody({ name: 'Erika', contract: 'Auftrag Nr. 3', email: 'x' })).toContain('E-Mail-Adresse')
    const input = withdrawalFromBody({ name: 'Erika', contract: 'Auftrag Nr. 3', email: 'e@example.org' })
    if (typeof input === 'string') throw new Error(input)
    expect(withdrawalReceipt(input, '2027-01-02 11:30:00', 'Europe/Berlin', null).text).toMatch(/widerrufe ich.*Auftrag Nr\. 3\nName: Erika\n.*\nEingegangen am: 02\.01\.2027 12:30 Uhr/)
  })

  it('closes its mails with the signature and shows the link as a button', () => {
    const settings = { name: 'Steuten IT Solutions', ownerName: 'Christian Steuten', contactName: null, email: 'info@example.org', phone: '0123 45', website: 'https://www.example.org' } as CompanySettings
    const url = 'https://intern.example.org/bestaetigen?token=abc'
    const { text, html } = letterMail(['Guten Tag <b>,', url], settings, { url, label: 'Ansehen' })
    expect(text).toBe(`Guten Tag <b>,\n\n${url}\n\nMit freundlichen Grüßen\n\nChristian Steuten\nInhaber · Steuten IT Solutions\ninfo@example.org\nTel. 0123 45\nwww.example.org`)
    expect(html!.html).toContain('Guten Tag &lt;b&gt;,')
    expect(html!.html).toContain(`<a href="${url}"`)
    expect(html!.html).toContain('>Ansehen</a>')
    expect(html!.html).toContain(`cid:${html!.images[0]!.cid}`)
  })

  it('names the appointment and knows when the withdrawal period may still run', () => {
    expect(appointmentLabel('2027-01-05 09:00:00', false, 'Europe/Berlin')).toBe('05.01.2027 um 10:00 Uhr')
    expect(appointmentLabel('2027-01-05 00:00:00', true, 'Europe/Berlin')).toBe('05.01.2027')
    // Confirmed on 12.03.2027: day 14 is Good Friday, so the period ends on Tuesday 30.03.
    expect(maybeBeforePeriodEnds('2027-03-30 09:00:00', '2027-03-12 10:00:00')).toBe(true)
    expect(maybeBeforePeriodEnds('2027-04-01 09:00:00', '2027-03-12 10:00:00')).toBe(false)
  })

  it('shows consumers prices with VAT', () => {
    const money = (c: number) => `${c / 100} €`
    const article = { name: 'Support', unit: 'HUR', unitPriceCents: 10000, vatRate: 19 }
    expect(articlePrice(article, 'Std.', money, true)).toBe('Support: 119 € inkl. 19 % USt je Stunde, abgerechnet auf die Minute genau')
    expect(articlePrice(article, 'Std.', money, false)).toContain('100 € zzgl. 19 % USt')
    expect(articlePrice({ ...article, vatRate: 0 }, 'Std.', money, true)).toContain('100 € je Stunde')
  })
})

describe('orderStatus', () => {
  const now = '2027-01-10 12:00:00'
  const order = { signedAt: null, withdrawnAt: null, linkSentAt: null, linkExpiresAt: null }
  it('tells how far an order is', () => {
    expect(orderStatus(order, now)).toMatchObject({ state: 'open', label: 'Offen' })
    const sent = { ...order, linkSentAt: '2027-01-01 12:00:00', linkExpiresAt: '2027-01-15 12:00:00' }
    expect(orderStatus(sent, now).label).toBe('Link gesendet')
    expect(orderStatus({ ...sent, linkExpiresAt: now }, now).label).toBe('Link abgelaufen')
    expect(orderStatus({ ...sent, signedAt: now }, now).state).toBe('confirmed')
    expect(orderStatus({ ...sent, signedAt: now, withdrawnAt: now }, now).state).toBe('withdrawn')
  })
})
