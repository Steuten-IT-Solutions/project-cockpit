import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { articlePrice, EARLY_START, EMAIL_CONSENT, signatureSentences, type SignatureFacts, strokesFrom } from '../../shared/lib/signatures'
import { signatureFromBody, signFromBody } from '../../server/lib/erp/signatures'

const INK = [[[100, 500], [900, 300], [1500, 700]]]
const job: SignatureFacts = { kind: 'job', company: 'Steuten IT Solutions', document: null, termsDate: '2027-01-01', withdrawal: true }
const body = { signerName: 'Erika Muster', place: 'Berlin', strokes: INK, receiptStrokes: INK, delivery: 'paper' }

describe('signatures', () => {
  it('accepts only drawn strokes inside the pad', () => {
    expect(strokesFrom(INK)).toEqual(INK)
    expect(strokesFrom([])).toBeNull()
    expect(strokesFrom([[[100, 500]]])).toBeNull()
    expect(strokesFrom([[[0, 0], [3001, 0]]])).toBeNull()
    expect(strokesFrom([[[0, 0], [1000.5, 0]]])).toBeNull()
    expect(strokesFrom([Array.from({ length: 8001 }, (_, i) => [i % 3000, 1])])).toBeNull()
  })

  it('writes the sentences the choices ask for', () => {
    const none = signatureSentences(job, { termsFuture: false, earlyStart: false, delivery: 'paper' })
    expect(none.main).toHaveLength(3)
    expect(none.main.at(-1)).toContain('nicht verlangt')
    expect(none.receipt[0]).toContain('auf Papier')
    const all = signatureSentences(job, { termsFuture: true, earlyStart: true, delivery: 'email' })
    expect(all.main).toEqual(expect.arrayContaining([...EARLY_START, EMAIL_CONSENT]))
    // A company ordering by quote: no word about a withdrawal.
    const company = signatureSentences({ ...job, kind: 'document', withdrawal: false, document: { kind: 'quote', number: 'A-2027-0001', issueDate: '2027-01-02' } }, { termsFuture: false, earlyStart: false, delivery: null })
    expect(company.main).toEqual(['Ich nehme das Angebot A-2027-0001 vom 02.01.2027 an.', 'Es gelten die beigefügten AGB (Stand: 01.01.2027). Ich bin mit ihrer Geltung einverstanden.'])
    expect(company.receipt).toEqual([])
    expect(signatureSentences({ ...job, kind: 'terms', withdrawal: false }, { termsFuture: true, earlyStart: false, delivery: null }).main).toHaveLength(1)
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

  it('shows consumers prices with VAT', () => {
    const money = (c: number) => `${c / 100} €`
    const article = { name: 'Support', unit: 'HUR', unitPriceCents: 10000, vatRate: 19 }
    expect(articlePrice(article, 'Std.', money, true)).toBe('Support: 119 € inkl. 19 % USt je Stunde, abgerechnet nach Aufwand')
    expect(articlePrice(article, 'Std.', money, false)).toContain('100 € zzgl. 19 % USt')
    expect(articlePrice({ ...article, vatRate: 0 }, 'Std.', money, true)).toContain('100 € je Stunde')
  })
})
