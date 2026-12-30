import { amountCents } from './extract'

// "Was wurde gekauft": a short description of the bought goods or services, suggested from the
// lines of an e-invoice or from the item table in the text of a PDF. Like the other suggestions
// (server/lib/erp/extract.ts) it only fills a field the user checks, so it says nothing (null)
// rather than something wrong: without a recognizable table there is no suggestion.

/** An item with its amount; only the order and the sign of the amounts matter here. */
interface Item { name: string, cents: number }

const MAX_LENGTH = 200
const MAX_NAME = 70
const MAX_ITEMS = 3

// The heading of the item table: a column for the name and one for a number, in one line.
const NAME_COLUMN = /(?<!\p{L})(?:beschreibung|(?:artikel)?bezeichnung|artikel|produkt|product|description|item|leistung(?:en)?)(?!\p{L})/iu
const NUMBER_COLUMN = /(?<!\p{L})(?:menge|qty|quantity|anzahl|einheit(?:en)?|betrag|amount|preis|brutto|netto|gesamt|total|eur)(?!\p{L})/iu
// The sums below the table end it.
const SUMS = /^(?:zwischensumme|summe|gesamt|subtotal|total|umsatzsteuer|mehrwertsteuer|mwst|ust\b|\+|zzgl|zahlbetrag|rechnungsbetrag)/i
// Rows that are no purchase: postage, discounts, credited remains of an old plan.
const SIDE = /versand|^porto|^shipping|^delivery|rabatt|discount|gutschein|^finanziert|^unused time|^nicht genutzte|großbrief/i
// Names that say nothing by themselves; the contract named above them does (IONOS).
const GENERIC = /^(?:grundgebühr|basispreis|grundpreis|monatspreis)$/i
const CONTRACT = /^Vertrag:\s*\S+\s+-\s+(.+)$/i
const UNIT = /^(?:stk|stück|stunden?|std|mon|monate?|tage?|einheit(?:en)?|pcs|each|eur|euro|usd|gbp|chf)\.?$/i
const AMOUNT = /(-\s?)?[€$£]?\s?(-?)(\d{1,3}(?:[.,' ]\d{3})*[.,]\d{2})(?![\d%]|\s*%)/g

/** The last amount in a text, in cents with its sign; null if there is none. */
function lastAmount(text: string): number | null {
  const m = [...text.matchAll(AMOUNT)].at(-1)
  const cents = m === undefined ? null : amountCents(m[3]!)
  return cents === null ? null : (m![1] !== undefined || m![2] === '-' ? -cents : cents)
}

// The billing period under an item: "Oct 15–Nov 15, 2026".
const PERIOD = /^\p{L}{3,9}\.?\s\d{1,2}\s?[–-]/u

/** Whether a table cell can be a name: it has a word and is no unit, period, item number or amount. */
function isName(cell: string): boolean {
  if (!/\p{L}{3}/u.test(cell) || UNIT.test(cell) || PERIOD.test(cell)) return false
  return !(/\d/.test(cell) && !/\s/.test(cell) && !/\p{Ll}{3}/u.test(cell)) && !/^[\d.,\s€$£-]+(?:EUR|USD|Stk\.?|Mon\.?)?$/.test(cell)
}

/** A name short enough for a list: shops put all search words into it, the product comes first. */
export function shortName(text: string): string {
  let name = text.replace(/\s+/g, ' ').trim()
    .replace(/^\d+\s?[x×]\s+/i, '').replace(/:$/, '')
    .replace(/\s*\([^()]*\d[^()]*\)?$/, '') // "(Qty. 3.59)", "(at €90.00 / month)"
  const cut = /, | \| /.exec(name.slice(12))
  if (cut !== null) name = name.slice(0, 12 + cut.index)
  if (name.length > MAX_NAME) name = name.slice(0, MAX_NAME + 1).replace(/\s+\S*$/, '')
  // A name broken at the end of a column may end in the middle of a sentence.
  return name.replace(/(?:\s+(?:mit|für|und|with|for|and|&|-))+$/i, '').replace(/[\s:|,;-]+$/, '')
}

/** "A, B, C und 2 weitere", the dearest first; null without any item. */
export function describeItems(items: Item[]): string | null {
  // The same thing twice (a price and its discount) is one item.
  const sums = new Map<string, number>()
  for (const i of items) {
    const name = shortName(i.name)
    if (name !== '') sums.set(name, (sums.get(name) ?? 0) + i.cents)
  }
  const all = [...sums.entries()]
  // What cost nothing is only worth a mention when nothing else was bought.
  const paid = all.filter(([, cents]) => cents > 0)
  const names = (paid.length > 0 ? paid : all).sort((a, b) => b[1] - a[1]).map(([name]) => name)
  if (names.length === 0) return null
  const rest = names.length - MAX_ITEMS
  return `${names.slice(0, MAX_ITEMS).join(', ')}${rest > 0 ? ` und ${rest} weitere` : ''}`.slice(0, MAX_LENGTH)
}

/** From the lines of an e-invoice, which name every item by law (§ 14 Abs. 4 Nr. 5 UStG). */
export function describeLines(lines: { name: string, netCents: number }[]): string | null {
  return describeItems(lines.filter(l => !SIDE.test(l.name.trim())).map(l => ({ name: l.name, cents: l.netCents })))
}

/** From the text of a PDF as "pdftotext -layout" prints it: columns stand apart by two spaces or more. */
export function describeText(text: string): string | null {
  const items: Item[] = []
  let inTable = false
  let numbered = false
  let contract: string | null = null
  let before = '' // the line above when it holds only text: a name may be broken over two lines
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (line === '') continue
    const cells = line.split(/\s{2,}/)
    if (cells.length >= 3 && NAME_COLUMN.test(line) && NUMBER_COLUMN.test(line) && lastAmount(line) === null) {
      inTable = true
      numbered = /^pos/i.test(line)
      contract = null
      before = ''
      continue
    }
    if (!inTable) continue
    if (SUMS.test(line)) {
      inTable = false
      continue
    }
    const named = CONTRACT.exec(line)
    if (named !== null) {
      contract = named[1]!
      continue
    }
    const domain = /^Domain:\s*(\S+)$/i.exec(line)?.[1]
    const last = items.at(-1)
    if (domain !== undefined && last !== undefined) {
      last.name = `${last.name.replace(/:$/, '')} ${domain}`
      continue
    }
    // Without the number of the row in front ("1 1x Storage Box").
    const texts = cells.map((c, k) => k === 0 && numbered ? c.replace(/^\d+\s+/, '') : c)
    const at = texts.findIndex(isName)
    const cents = lastAmount(texts.slice(at + 1).join('  '))
    if (cents === null) {
      before = cells.length === 1 ? line : ''
      continue
    }
    let name = at >= 0 ? texts[at]! : before
    if (at >= 0 && before.endsWith('-')) name = `${before}${name}`
    if (GENERIC.test(name) && contract !== null) name = contract
    before = ''
    if (name !== '' && !SIDE.test(name)) items.push({ name, cents })
  }
  return describeItems(items)
}
