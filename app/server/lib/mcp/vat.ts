import { periodLabel, VAT_CASE_LABELS, type VatFields } from '#shared/lib/vat'
import { VatRepository } from '../erp/vat'
import type { ErpWriter } from './drafts'
import { withEuro } from './shape'
import { objectSchema, type ToolDef } from './tools'

// The VAT return (page "Umsatzsteuer", shared/lib/vat.ts) for Claude, read only and, like the
// page, for the role Super. Unlike the page it does not fetch missing ECB rates: a read tool
// should not write to the database. Months with a missing rate say so in missingRates.

type VatTool = ToolDef<ErpWriter>

/**
 * The Kennzahlen with their unit in the name: the form wants the bases (46, 84) in whole euros
 * and the taxes (47, 85, 83) in cents, so "kz46" alone would be easy to misread.
 */
function kennzahlen(f: VatFields) {
  return { kz46Euro: f.kz46, kz47Cents: f.kz47, kz84Euro: f.kz84, kz85Cents: f.kz85, kz83Cents: f.kz83 }
}

const getVatReturn: VatTool = {
  name: 'get_vat_return',
  title: 'Umsatzsteuer-Voranmeldung anzeigen',
  description: 'Die Umsatzsteuer-Voranmeldungen eines Jahres (Kleinunternehmer mit § 13b-Steuer): je Monat mit § 13b-Rechnungen die Kennzahlen '
    + '(kz46Euro/kz84Euro = Bemessungsgrundlage in ganzen Euro, kz47Cents/kz85Cents = Steuer, kz83Cents = Summe), Fälligkeit, die zugehörigen Eingangsrechnungen, '
    + 'fehlende amtliche Umrechnungskurse, bereits abgegebene Meldungen und ob sich die Werte seitdem geändert haben (dann ist eine berichtigte Meldung nötig). '
    + 'Dazu ausländische Rechnungen, die noch jemand prüfen muss, und die verwendeten Kurse (BMF-Monatsdurchschnitt). Abgeben geht nur im Cockpit.',
  area: 'super',
  inputSchema: objectSchema({ year: { type: 'integer', minimum: 2000, maximum: 2100, description: 'Jahr, Standard: laufendes Jahr.' } }),
  run: async (args, { services }) => {
    const year = args.int('year', { min: 2000, max: 2100 }) ?? Number(services.today().slice(0, 4))
    const data = await new VatRepository(services.pool).year(year)
    return withEuro({
      year,
      page: `/erp/vat?year=${year}`,
      months: data.months.map(m => ({
        period: m.period,
        label: periodLabel(m.period),
        dueDate: m.dueDate,
        ...kennzahlen(m.fields),
        missingRates: m.missingRates,
        invoices: m.lines.map(l => ({
          id: l.invoice.id, supplierName: l.invoice.supplierName, number: l.invoice.number, issueDate: l.invoice.issueDate,
          currency: l.invoice.currency, originalNetCents: l.invoice.originalNetCents, vatCase: l.vatCase, vatCaseLabel: VAT_CASE_LABELS[l.vatCase],
          baseCents: l.baseCents,
        })),
        filed: m.filed.map(f => ({ filedOn: f.filedOn, method: f.method, corrected: f.corrected, ticket: f.ticket, ...kennzahlen(f.fields) })),
        changedSinceFiling: m.changedSinceFiling,
      })),
      toReview: data.review.map(r => ({
        id: r.invoice.id, supplierName: r.invoice.supplierName, number: r.invoice.number, issueDate: r.invoice.issueDate,
        suggestion: VAT_CASE_LABELS[r.suggestion.vatCase], reason: r.suggestion.reason,
      })),
      rates: data.rates,
    })
  },
}

export const VAT_TOOLS: VatTool[] = [getVatReturn]
