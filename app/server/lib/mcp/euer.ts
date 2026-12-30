import { EUER_ENTRY_LINES, EUER_LINES, euerEntryFromInput } from '#shared/lib/euer'
import { vatOutcome } from '#shared/lib/annual'
import { AnnualRepository } from '../erp/annual'
import { EuerRepository } from '../erp/euer'
import type { ErpWriter } from './drafts'
import { withEuro } from './shape'
import { objectSchema, type ToolDef, ToolInputError } from './tools'

// The EÜR of a year (page "Jahresabschluss", shared/lib/euer.ts) for Claude, role Super like the
// page: reading it, filling in the account that paid older invoices, and adding an amount by hand.
// The writing tools only add what is missing (scope erp:draft); removing stays in the browser.

type EuerTool = ToolDef<ErpWriter>

const getEuer: EuerTool = {
  name: 'get_euer',
  title: 'Jahresabschluss (EÜR) anzeigen',
  description: 'Die Einnahmenüberschussrechnung eines Jahres für Kleinunternehmer, sortiert nach den Zeilen der Anlage EÜR (line = Zeilennummer im Formular 2026): '
    + 'Einnahmen, Ausgaben mit Umsatzsteuer-Zahlungen und Abschreibungen, Gewinn, Entnahmen und Einlagen, je Zeile mit den Belegen (detail = was gekauft wurde). Eine Erstattung aufs Privatkonto mindert die Ausgabe und zählt als Entnahme. '
    + 'unknownAccounts = bezahlte Eingangsrechnungen, bei denen „Bezahlt von“ fehlt (set_paid_from), hints = was fehlt oder zu prüfen ist.',
  area: 'super',
  inputSchema: objectSchema({ year: { type: 'integer', minimum: 2000, maximum: 2100, description: 'Jahr, Standard: laufendes Jahr.' } }),
  run: async (args, { services }) => {
    const year = args.int('year', { min: 2000, max: 2100 }) ?? Number(services.today().slice(0, 4))
    const smallBusiness = (await services.master.settings())?.smallBusiness ?? true
    return withEuro({ ...await new EuerRepository(services.pool).year(year, smallBusiness), page: `/erp/annual?year=${year}` })
  },
}

const getAnnualReturns: EuerTool = {
  name: 'get_annual_returns',
  title: 'Jahreserklärungen anzeigen',
  description: 'Stand der Jahreserklärungen, die das ERP per ELSTER sendet: Umsatzsteuererklärung (vat.fields: Bemessungsgrundlagen in ganzen Euro, Steuer in Cent; '
    + 'prepaidCents = laut abgegebenen Voranmeldungen, finalCents = Abschlusszahlung, negativ = Erstattung) und Anlage EÜR (Beträge: get_euer). '
    + 'blockers und problems = was vor dem Senden fehlt, hints = was zu prüfen ist, dueDate = Abgabefrist, transmissions = bisherige Übermittlungen (test = nur Test). Senden geht nur im Cockpit.',
  area: 'super',
  inputSchema: objectSchema({ year: { type: 'integer', minimum: 2000, maximum: 2100, description: 'Jahr, Standard: laufendes Jahr.' } }),
  run: async (args, { services }) => {
    const today = services.today()
    const year = args.int('year', { min: 2000, max: 2100 }) ?? Number(today.slice(0, 4))
    const { overview } = await new AnnualRepository(services.pool, services.master).compute(year, today)
    return withEuro({ ...overview, vatOutcome: overview.vat.fields === null ? null : vatOutcome(overview.vat.fields), page: `/erp/annual?year=${year}` })
  },
}

const setPaidFrom: EuerTool = {
  name: 'set_paid_from',
  title: 'Bezahlt von nachtragen',
  description: 'Trägt bei bezahlten Eingangsrechnungen nach, von welchem Konto sie bezahlt wurden (privat = Einlage in der EÜR). Füllt nur, was fehlt; '
    + 'eine frühere Angabe bleibt stehen. Die ids stehen in get_euer unter unknownAccounts. Nie raten: Der Benutzer muss das Konto nennen.',
  area: 'super',
  writes: true,
  inputSchema: objectSchema({
    ids: { type: 'array', items: { type: 'integer', minimum: 1 }, minItems: 1, maxItems: 1000, description: 'ids der Eingangsrechnungen.' },
    paidFrom: { type: 'string', enum: ['business', 'private'], description: 'business = Geschäftskonto, private = Privatkonto (Einlage).' },
  }, ['ids', 'paidFrom']),
  run: async (args, { services }) => {
    const paidFrom = args.oneOf('paidFrom', ['business', 'private'] as const)
    const ids = args.all().ids
    if (paidFrom === null) throw new ToolInputError('paidFrom fehlt: business oder private.')
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > 1000 || !ids.every(id => Number.isInteger(id) && id > 0)) throw new ToolInputError('ids muss eine Liste von ids sein.')
    return { updated: await new EuerRepository(services.pool).setPaidFrom(ids as number[], paidFrom), page: '/erp/annual' }
  },
}

const addEuerEntry: EuerTool = {
  name: 'add_euer_entry',
  title: 'Betrag in der EÜR ergänzen',
  description: 'Ergänzt von Hand einen Betrag in einer Zeile der EÜR, den es nicht als Rechnung im ERP gibt: Umbuchungen zwischen Geschäfts- und Privatkonto '
    + '(withdrawals = Entnahme, deposits = Einlage), Tagespauschale Homeoffice, Bankgebühren. Vorher mit get_euer prüfen, dass er nicht schon zählt, und dem Benutzer zeigen. Entfernen geht nur im Cockpit.',
  area: 'super',
  writes: true,
  inputSchema: objectSchema({
    year: { type: 'integer', minimum: 2000, maximum: 2100, description: 'Jahr der EÜR.' },
    line: { type: 'string', enum: EUER_ENTRY_LINES, description: `Zeile: ${EUER_ENTRY_LINES.map(k => `${k} = ${EUER_LINES[k].label}`).join(', ')}.` },
    label: { type: 'string', maxLength: 150, description: 'Bezeichnung, z. B. "Überweisung aufs Privatkonto 12.03.".' },
    amount: { type: 'number', description: 'Betrag in Euro; negativ, um eine Zeile zu korrigieren.' },
  }, ['year', 'line', 'label', 'amount']),
  run: async (args, { services, user }) => {
    const body = args.all()
    const input = euerEntryFromInput({ ...body, amount: typeof body.amount === 'number' ? body.amount.toFixed(2).replace('.', ',') : '' }, Number(services.today().slice(0, 4)))
    if (typeof input === 'string') throw new ToolInputError(input)
    const id = await new EuerRepository(services.pool).addEntry(input, user.id, services.now())
    return withEuro({ created: 'euer_entry', id, ...input, page: `/erp/annual?year=${input.year}` })
  },
}

export const EUER_TOOLS: EuerTool[] = [getEuer, getAnnualReturns, setPaidFrom, addEuerEntry]
