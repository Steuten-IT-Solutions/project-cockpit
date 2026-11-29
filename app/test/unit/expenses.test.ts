import { describe, expect, it } from 'vitest'
import { INCOMING_CATEGORIES } from '../../shared/lib/erp'
import { type ExpenseRow, expenseCents, expenseSummary, intervalOf, projectMonthlyCents, recurringCosts, splitSigned } from '../../shared/lib/expenses'

let nextId = 1
function row(date: string, gross: number, extra: Partial<ExpenseRow> = {}): ExpenseRow {
  return {
    id: nextId++, supplierId: 1, supplierName: 'Strato', kind: 'invoice', status: 'paid', issueDate: date,
    netCents: Math.round(gross / 1.19), grossCents: gross, paidCents: null, category: 'hosting', projects: [], ...extra,
  }
}

describe('expenseCents', () => {
  it('counts gross for a small business and net otherwise', () => {
    expect(expenseCents({ kind: 'invoice', netCents: 1000, grossCents: 1190, paidCents: null }, true)).toBe(1190)
    expect(expenseCents({ kind: 'invoice', netCents: 1000, grossCents: 1190, paidCents: null }, false)).toBe(1000)
  })
  it('adds a debit that differed and subtracts credit notes', () => {
    expect(expenseCents({ kind: 'invoice', netCents: 1000, grossCents: 1000, paidCents: 1025 }, true)).toBe(1025)
    expect(expenseCents({ kind: 'invoice', netCents: 1000, grossCents: 1190, paidCents: 1215 }, false)).toBe(1025)
    expect(expenseCents({ kind: 'credit', netCents: 100, grossCents: 119, paidCents: null }, true)).toBe(-119)
  })
})

describe('splitSigned', () => {
  it('splits exactly, also negative amounts', () => {
    expect(splitSigned(11901, [6000, 4000])).toEqual([7141, 4760])
    expect(splitSigned(-11901, [6000, 4000])).toEqual([-7141, -4760])
  })
})

describe('expenseSummary', () => {
  it('sums by month, category, supplier and project share', () => {
    const rows = [
      row('2026-01-15', 1190, { projects: [{ projectId: 1, name: 'app', shareBp: 5000 }, { projectId: 2, name: 'web', shareBp: 5000 }] }),
      row('2026-03-02', 5000, { supplierId: 2, supplierName: 'Anthropic', category: 'software' }),
      row('2026-03-20', 1000, { supplierId: 2, supplierName: 'Anthropic', category: 'software', kind: 'credit' }),
    ]
    const s = expenseSummary(rows, true, INCOMING_CATEGORIES)
    expect(s.total).toBe(5190)
    expect(s.months.slice(0, 3)).toEqual([1190, 0, 4000])
    expect(s.byCategory).toEqual([{ key: 'software', label: 'Software und Lizenzen', cents: 4000 }, { key: 'hosting', label: 'Hosting und Server', cents: 1190 }])
    expect(s.bySupplier.map(r => r.label)).toEqual(['Anthropic', 'Strato'])
    expect(s.byProject).toEqual([
      { key: '', label: 'ohne Projekt', cents: 4000 },
      { key: '1', label: 'app', cents: 595 },
      { key: '2', label: 'web', cents: 595 },
    ])
  })
})

describe('intervalOf', () => {
  const cases: [string, string, number | null][] = [
    ['2026-01-31', '2026-02-28', 1], ['2026-01-01', '2026-02-05', 1], ['2026-01-01', '2026-01-15', null],
    ['2026-01-01', '2026-04-01', 3], ['2026-01-01', '2026-07-01', 6], ['2025-03-01', '2026-03-01', 12],
    ['2025-03-01', '2026-03-20', 12], ['2026-01-01', '2026-03-01', null],
  ]
  it.each(cases)('%s → %s', (from, to, expected) => {
    expect(intervalOf(from, to)).toBe(expected)
  })
})

describe('recurringCosts', () => {
  it('recognizes monthly invoices and averages the latest', () => {
    const rows = ['2026-07-03', '2026-08-03', '2026-09-03', '2026-10-03', '2026-11-03'].map((d, i) => row(d, 1000 + i * 100))
    const [cost] = recurringCosts(rows, true, '2026-11-29')
    // The latest four: 11,00 + 12,00 + 13,00 + 14,00 → 12,50 €.
    expect(cost).toMatchObject({ intervalMonths: 1, amountCents: 1250, monthlyCents: 1250, lastDate: '2026-11-03', nextDate: '2026-12-03', missing: false })
  })

  it('turns a yearly invoice into a monthly amount', () => {
    const [cost] = recurringCosts([row('2025-03-01', 12000), row('2026-03-01', 12000)], true, '2026-11-29')
    expect(cost).toMatchObject({ intervalMonths: 12, amountCents: 12000, monthlyCents: 1000, nextDate: '2027-03-01' })
  })

  it('reports a missing invoice and drops a supplier that stopped', () => {
    const rows = [row('2026-08-01', 500), row('2026-09-01', 500)]
    expect(recurringCosts(rows, true, '2026-10-05')[0]?.missing).toBe(false)
    expect(recurringCosts(rows, true, '2026-10-09')[0]?.missing).toBe(true)
    expect(recurringCosts(rows, true, '2026-11-09')).toEqual([])
  })

  it('ignores irregular invoices, single invoices and credit notes', () => {
    expect(recurringCosts([row('2026-09-01', 500), row('2026-09-12', 500), row('2026-11-02', 500)], true, '2026-11-29')).toEqual([])
    expect(recurringCosts([row('2026-11-01', 500)], true, '2026-11-29')).toEqual([])
    expect(recurringCosts([row('2026-10-01', 500, { kind: 'credit' }), row('2026-11-01', 500, { kind: 'credit' })], true, '2026-11-29')).toEqual([])
  })

  it('gives a project its share per month', () => {
    const projects = [{ projectId: 1, name: 'app', shareBp: 7000 }, { projectId: 2, name: 'web', shareBp: 3000 }]
    const [cost] = recurringCosts([row('2026-10-01', 1001, { projects }), row('2026-11-01', 1001, { projects })], true, '2026-11-29')
    expect(projectMonthlyCents(cost!, 1)).toBe(701)
    expect(projectMonthlyCents(cost!, 2)).toBe(300)
    expect(projectMonthlyCents(cost!, 3)).toBe(0)
  })
})
