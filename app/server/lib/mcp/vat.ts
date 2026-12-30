import { currencyText } from '#shared/lib/erp'
import { periodLabel, rateExpectedOn, rateNotDueYet, VAT_CASE_LABELS, VAT_PAYMENT_ACCOUNTS, type VatFields } from '#shared/lib/vat'
import { VatError, VatRepository, vatPaymentFromInput } from '../erp/vat'
import type { ErpWriter } from './drafts'
import { withEuro } from './shape'
import { objectSchema, type ToolDef, ToolInputError } from './tools'

// The VAT return (page "Umsatzsteuer", shared/lib/vat.ts) for Claude, like the page for the role
// Super: reading, and noting a payment to the tax office (with the draft permission). Unlike the page it does not fetch missing ECB rates: a read tool
// should not write to the database. Months with a missing rate say so in missingRates; a rate that
// cannot be out yet (month not over, or before the 5th of the next month) is in pendingRates instead.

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
    + 'fehlende amtliche Umrechnungskurse (missingRates; pendingRates = kann noch nicht erschienen sein, kommt ab expectedOn), bereits abgegebene Meldungen und ob sich die Werte seitdem geändert haben (dann ist eine berichtigte Meldung nötig). '
    + 'Je Monat außerdem die vermerkten Zahlungen ans Finanzamt (payments) mit dueCents (zu zahlen: Kz 83 der letzten Abgabe), paidCents und openCents (noch offen). '
    + 'Dazu ausländische Rechnungen, die noch jemand prüfen muss, und die verwendeten Kurse (BMF-Monatsdurchschnitt). Abgeben geht nur im Cockpit.',
  area: 'super',
  inputSchema: objectSchema({ year: { type: 'integer', minimum: 2000, maximum: 2100, description: 'Jahr, Standard: laufendes Jahr.' } }),
  run: async (args, { services }) => {
    const year = args.int('year', { min: 2000, max: 2100 }) ?? Number(services.today().slice(0, 4))
    const data = await new VatRepository(services.pool).year(year)
    const today = services.today()
    return withEuro({
      year,
      page: `/erp/vat?year=${year}`,
      months: data.months.map(m => ({
        period: m.period,
        label: periodLabel(m.period),
        dueDate: m.dueDate,
        ...kennzahlen(m.fields),
        missingRates: rateNotDueYet(m.period, today) ? [] : m.missingRates,
        pendingRates: rateNotDueYet(m.period, today) ? m.missingRates.map(currency => ({ currency, expectedOn: rateExpectedOn(m.period) })) : [],
        invoices: m.lines.map(l => ({
          id: l.invoice.id, supplierName: l.invoice.supplierName, number: l.invoice.number, description: l.invoice.description, issueDate: l.invoice.issueDate,
          currency: l.invoice.currency, originalNet: l.invoice.originalNetCents === null ? null : currencyText(l.invoice.originalNetCents, l.invoice.currency), vatCase: l.vatCase, vatCaseLabel: VAT_CASE_LABELS[l.vatCase],
          baseCents: l.baseCents,
        })),
        filed: m.filed.map(f => ({ filedOn: f.filedOn, method: f.method, corrected: f.corrected, ticket: f.ticket, ...kennzahlen(f.fields) })),
        changedSinceFiling: m.changedSinceFiling,
        dueCents: m.payment.dueCents,
        paidCents: m.payment.paidCents,
        openCents: m.payment.openCents,
        payments: m.payments.map(p => ({ id: p.id, paidOn: p.paidOn, amountCents: p.amountCents, paidFrom: VAT_PAYMENT_ACCOUNTS[p.paidFrom], note: p.note, hasReceipt: p.receiptName !== null })),
      })),
      toReview: data.review.map(r => ({
        id: r.invoice.id, supplierName: r.invoice.supplierName, number: r.invoice.number, issueDate: r.invoice.issueDate,
        suggestion: VAT_CASE_LABELS[r.suggestion.vatCase], reason: r.suggestion.reason,
      })),
      rates: data.rates.map(r => ({ ...r, expectedOn: rateExpectedOn(r.period), pending: r.rate === null && rateNotDueYet(r.period, today) })),
    })
  },
}

const recordVatPayment: VatTool = {
  name: 'record_vat_payment',
  title: 'Zahlung der Umsatzsteuer vermerken',
  description: 'Vermerkt, dass die Umsatzsteuer eines Monats ans Finanzamt überwiesen wurde (das ERP zahlt nicht selbst, es hält nur fest). '
    + 'Vorher mit get_vat_return den offenen Betrag (openCents) prüfen und dem Benutzer Monat, Tag und Betrag zeigen. Entfernen geht nur im Cockpit.',
  area: 'super',
  writes: true,
  inputSchema: objectSchema({
    period: { type: 'string', pattern: '^\\d{4}-(0[1-9]|1[0-2])$', description: 'Monat der Voranmeldung, JJJJ-MM.' },
    paidOn: { type: 'string', format: 'date', description: 'Tag der Überweisung, JJJJ-MM-TT.' },
    amount: { type: 'number', exclusiveMinimum: 0, description: 'Gezahlter Betrag in Euro, z. B. 3.28.' },
    paidFrom: { type: 'string', enum: Object.keys(VAT_PAYMENT_ACCOUNTS), description: 'Konto: business = Geschäftskonto, private = Privatkonto (zählt als Einlage).' },
    note: { type: 'string', maxLength: 255, description: 'Optional: Notiz, z. B. Verwendungszweck.' },
  }, ['period', 'paidOn', 'amount', 'paidFrom']),
  run: async (args, { services, user }) => {
    const body = args.all()
    const input = vatPaymentFromInput({ ...body, amount: typeof body.amount === 'number' ? body.amount.toFixed(2).replace('.', ',') : body.amount }, services.today())
    if (typeof input === 'string') throw new ToolInputError(input)
    try {
      const payment = await new VatRepository(services.pool).addPayment(input, user.id, services.now())
      return withEuro({ created: 'vat_payment', id: payment.id, period: payment.period, paidOn: payment.paidOn, amountCents: payment.amountCents, page: `/erp/vat?year=${payment.period.slice(0, 4)}` })
    }
    catch (e) {
      if (e instanceof VatError) throw new ToolInputError(e.message)
      throw e
    }
  },
}

export const VAT_TOOLS: VatTool[] = [getVatReturn, recordVatPayment]
