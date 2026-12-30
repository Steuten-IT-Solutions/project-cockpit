import { describe, expect, it } from 'vitest'
import { computeEuer, EUER_ENTRY_LINES, EUER_INVOICE_LINES, euerEntryFromInput, type EuerInput, type EuerInvoice, euerLineOf, vatExpenseYear } from '../../shared/lib/euer'

// The EÜR of a small business; the amounts are worked out by hand.

const none = { tangibleCents: 0, intangibleCents: 0, gwgCents: 0, poolCents: 0, disposalBookCents: 0, proceedsCents: 0, privateUseCents: 0, bookEndCents: 0 }
const invoice = (more: Partial<EuerInvoice>): EuerInvoice => ({ id: 1, supplierName: 'Strato', number: 'R1', description: null, kind: 'invoice', category: 'hosting', euerLine: null, paidOn: '2026-07-01', paidCents: 1000, capitalizedCents: 0, paidFrom: 'business', ...more })
const input = (more: Partial<EuerInput> = {}): EuerInput => ({ year: 2026, receivedCents: 0, invoices: [], vatPayments: [], depreciation: none, contributedCents: 0, withdrawnCents: 0, entries: [], ...more })
const cents = (i: EuerInput) => Object.fromEntries(computeEuer(i).rows.map(r => [r.key, r.cents]))

describe('vatExpenseYear', () => {
  it('counts December paid by 10 January for the old year, and nothing else', () => {
    expect(vatExpenseYear({ period: '2026-12', paidOn: '2027-01-10' })).toBe(2026)
    // The 10th is a Sunday: the office takes the money on the 11th, but then it counts for 2027.
    expect(vatExpenseYear({ period: '2026-12', paidOn: '2027-01-11' })).toBe(2027)
    expect(vatExpenseYear({ period: '2026-12', paidOn: '2026-12-30' })).toBe(2026)
    expect(vatExpenseYear({ period: '2026-10', paidOn: '2027-01-05' })).toBe(2027)
  })
})

describe('computeEuer', () => {
  it('sorts invoices into lines, lowers them by credit notes and leaves assets to the depreciation', () => {
    const result = computeEuer(input({
      receivedCents: 500000,
      invoices: [
        invoice({ id: 1, paidCents: 3000 }),
        invoice({ id: 2, kind: 'credit', paidCents: 500 }),
        invoice({ id: 3, category: 'other', euerLine: 'fees', paidCents: 2600 }),
        invoice({ id: 4, category: 'office', paidCents: 54997, capitalizedCents: 54997 }),
      ],
      depreciation: { ...none, gwgCents: 67669 },
    }))
    expect(Object.fromEntries(result.rows.map(r => [r.key, r.cents]))).toEqual({ revenue: 500000, it: 2500, fees: 2600, gwg: 67669, withdrawals: 0, deposits: 0 })
    expect([result.incomeCents, result.expenseCents, result.profitCents]).toEqual([500000, 72769, 427231])
  })

  it('reports private money as deposits and withdrawals without touching the profit', () => {
    const result = computeEuer(input({
      invoices: [
        invoice({ id: 1, paidCents: 54997, capitalizedCents: 54997, paidFrom: 'private' }),
        invoice({ id: 2, kind: 'credit', description: 'Claude Max', paidCents: 1727, paidFrom: 'private' }),
        invoice({ id: 3, paidCents: 700, paidFrom: null }),
      ],
      vatPayments: [{ period: '2026-11', paidOn: '2026-12-10', amountCents: 2405, paidFrom: 'private' }],
      contributedCents: 12672,
      depreciation: { ...none, gwgCents: 67669 },
    }))
    expect(result.depositsCents).toBe(54997 + 2405 + 12672)
    expect(result.withdrawalsCents).toBe(1727)
    expect(result.rows.find(r => r.key === 'withdrawals')!.items).toMatchObject([{ label: 'Erstattung aufs Privatkonto: Strato · R1', detail: 'Claude Max' }])
    expect(result.profitCents).toBe(-(67669 + 2405 + 700 - 1727))
  })

  it('counts a VAT payment in January for the old year but its deposit in the new one', () => {
    const vatPayments = [{ period: '2026-12', paidOn: '2027-01-08', amountCents: 5000, paidFrom: 'private' as const }]
    expect(cents(input({ vatPayments }))).toMatchObject({ vatPaid: 5000, deposits: 0 })
    const next = cents(input({ year: 2027, vatPayments }))
    expect(next.vatPaid).toBeUndefined()
    expect(next.deposits).toBe(5000)
  })

  it('takes entries by hand, and trips with the private car also as a deposit', () => {
    const entry = (line: 'privateCar' | 'withdrawals', amountCents: number, id: number) => ({ id, year: 2026, line, label: 'x', amountCents })
    expect(cents(input({ entries: [entry('privateCar', 3000, 1), entry('withdrawals', 100000, 2)] }))).toEqual({ revenue: 0, privateCar: 3000, withdrawals: 100000, deposits: 3000 })
  })
})

describe('lines', () => {
  it('uses the chosen line before the one of the category', () => {
    expect(euerLineOf('hosting', null)).toBe('it')
    expect(euerLineOf('hosting', 'fees')).toBe('fees')
    expect(euerLineOf('unknown', 'nonsense')).toBe('other')
  })
  it('keeps computed lines out of the choices', () => {
    expect(EUER_INVOICE_LINES).not.toContain('gwg')
    expect(EUER_INVOICE_LINES).not.toContain('vatPaid')
    expect(EUER_ENTRY_LINES).toContain('withdrawals')
    expect(EUER_ENTRY_LINES).not.toContain('gwg')
  })
})

describe('euerEntryFromInput', () => {
  const body = { year: 2026, line: 'homeOffice', label: ' 40 Tage ', amount: '240,00' }
  it('reads an amount, also a negative one', () => {
    expect(euerEntryFromInput(body, 2026)).toEqual({ year: 2026, line: 'homeOffice', label: '40 Tage', amountCents: 24000 })
    expect(euerEntryFromInput({ ...body, amount: '-12,50' }, 2026)).toMatchObject({ amountCents: -1250 })
  })
  it('refuses computed lines, zero and missing labels', () => {
    expect(euerEntryFromInput({ ...body, line: 'gwg' }, 2026)).toContain('Zeile')
    expect(euerEntryFromInput({ ...body, amount: '0' }, 2026)).toContain('Betrag')
    expect(euerEntryFromInput({ ...body, label: ' ' }, 2026)).toContain('Bezeichnung')
    expect(euerEntryFromInput({ ...body, year: 2030 }, 2026)).toContain('Jahr')
  })
})
