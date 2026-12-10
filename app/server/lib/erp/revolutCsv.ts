import { bookingKeys, CamtError, type CamtBooking, type CamtStatement } from './camt'

// Reads the CSV statement of Revolut's app accounts (also "Revolut Pro" for self-employed),
// which offer no CAMT file. One row per transaction, German or English headers:
//   Art,Produkt,Datum des Beginns,Datum des Abschlusses,Beschreibung,Betrag,Gebühr,Währung,Status,Kontostand
//   Type,Product,Started Date,Completed Date,Description,Amount,Fee,Currency,State,Balance
// The file names neither the own IBAN nor the other side's; "Produkt" tells the account
// ("Pro" is the business account). Revolut writes the German file with umlauts encoded twice
// ("GebÃ¼hr"), which is repaired first. Pure, so it is unit tested.

export interface RevolutStatement extends CamtStatement {
  /** The products of the rows, lower case, e.g. ["pro"]; tells business from private. */
  products: string[]
}

const COLUMNS = {
  type: ['art', 'type'],
  product: ['produkt', 'product'],
  started: ['datum des beginns', 'started date'],
  completed: ['datum des abschlusses', 'completed date'],
  description: ['beschreibung', 'description'],
  amount: ['betrag', 'amount'],
  fee: ['gebuehr', 'fee'],
  currency: ['waehrung', 'currency'],
  state: ['status', 'state'],
} as const

/**
 * Rows of a pocket or savings vault itself. They mirror the transfer that the main account shows
 * already (money set aside, e.g. for VAT), so they are left out; the transfer is set aside as one
 * between own accounts (bankMatch.ts).
 */
const POCKET_PRODUCT = /pocket|tresor|vault|savings|spar/i

/** Rows that did not (or not yet) move money: pending, reverted, declined, failed. */
const NOT_BOOKED = /pending|ausstehend|revert|zur(ue|ü)ckgesetzt|storniert|declin|abgelehnt|fail|fehlgeschlagen/i

/** "GebÃ¼hr" → "Gebühr": UTF-8 that was read as Latin-1 and written as UTF-8 again. */
export function repairEncoding(text: string): string {
  // Line by line, so one line written correctly does not stop the repair of the others.
  return text.split('\n').map((line) => {
    if (!/[\u00C3\u00C2][\u0080-\u00BF]/.test(line) || [...line].some(c => c.codePointAt(0)! > 0xFF)) return line
    const repaired = Buffer.from(line, 'latin1').toString('utf8')
    return repaired.includes('\uFFFD') ? line : repaired
  }).join('\n')
}

const fold = (header: string) => header.trim().toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')

/** RFC 4180 lines: commas, fields in double quotes may hold commas, quotes ("") and line breaks. */
export function csvRows(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"'
        i++
      }
      else if (c === '"') quoted = false
      else field += c
    }
    else if (c === '"') quoted = true
    else if (c === ',') {
      row.push(field)
      field = ''
    }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    }
    else field += c
  }
  if (field !== '' || row.length > 0) {
    row.push(field)
    rows.push(row)
  }
  return rows.filter(r => r.some(f => f.trim() !== ''))
}

/** "-12.50", "-12,50", "1,234.50" or "1.234,50" → cents; null if it is no amount. */
export function csvCents(value: string): number | null {
  let v = value.trim().replace(/[\s€]/g, '')
  const negative = v.startsWith('-')
  if (negative || v.startsWith('+')) v = v.slice(1)
  // The separator that comes last is the decimal one if 1 or 2 digits follow it; the other is
  // a thousands separator. "1.234" (three digits) is a thousand, not 1,234.
  const last = Math.max(v.lastIndexOf('.'), v.lastIndexOf(','))
  const hasDecimals = last >= 0 && /^\d{1,2}$/.test(v.slice(last + 1))
  const whole = (hasDecimals ? v.slice(0, last) : v).replace(/[.,]/g, '')
  const fraction = hasDecimals ? v.slice(last + 1) : ''
  if (!/^\d+$/.test(whole)) return null
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'))
  return negative ? -cents : cents
}

/** "2026-12-01 10:15:30" or "01.12.2026 10:15" → "2026-12-01"; null otherwise. */
export function csvDay(value: string): string | null {
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(value.trim())
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`
  const german = /^(\d{1,2})\.(\d{1,2})\.(\d{4})/.exec(value.trim())
  return german ? `${german[3]}-${german[2]!.padStart(2, '0')}-${german[1]!.padStart(2, '0')}` : null
}

/** Whether a file looks like a Revolut CSV statement (its header line). */
export function isRevolutCsv(text: string): boolean {
  const header = repairEncoding(text.replace(/^\uFEFF/, '')).split(/\r?\n/, 1)[0] ?? ''
  const names = header.split(',').map(fold)
  return names.includes('produkt') || names.includes('product')
    ? ['started date', 'datum des beginns'].some(n => names.includes(n))
    : false
}

export function readRevolutCsv(text: string): RevolutStatement {
  const rows = csvRows(repairEncoding(text.replace(/^\uFEFF/, '')))
  const header = (rows[0] ?? []).map(fold)
  const index = Object.fromEntries(Object.entries(COLUMNS).map(([key, names]) => [key, header.findIndex(h => (names as readonly string[]).includes(h))])) as Record<keyof typeof COLUMNS, number>
  if (index.amount < 0 || index.completed < 0 || index.description < 0 || index.currency < 0) {
    throw new CamtError('Die CSV-Datei ist kein Revolut-Kontoauszug (es fehlen Spalten wie Betrag oder Datum des Abschlusses).')
  }
  const cell = (row: string[], key: keyof typeof COLUMNS) => (index[key] < 0 ? '' : (row[index[key]] ?? '').trim())
  const bookings: Omit<CamtBooking, 'key'>[] = []
  const products = new Set<string>()
  for (const row of rows.slice(1)) {
    const bookingDate = csvDay(cell(row, 'completed'))
    if (bookingDate === null || NOT_BOOKED.test(cell(row, 'state'))) continue
    const amount = csvCents(cell(row, 'amount'))
    const fee = cell(row, 'fee') === '' ? 0 : csvCents(cell(row, 'fee'))
    if (amount === null || fee === null) throw new CamtError(`Der Betrag „${cell(row, 'amount')}“ ist nicht lesbar.`)
    const description = cell(row, 'description').replace(/\s+/g, ' ')
    const product = cell(row, 'product').toLowerCase()
    if (POCKET_PRODUCT.test(product)) continue
    if (product !== '') products.add(product)
    bookings.push({
      accountIban: null,
      bookingDate,
      valueDate: csvDay(cell(row, 'started')),
      // The fee is charged on top: a card payment of 10,00 € with 0,50 € fee takes 10,50 €.
      amountCents: amount - fee,
      currency: cell(row, 'currency').toUpperCase().slice(0, 3) || 'EUR',
      counterpartyName: description === '' ? null : description.slice(0, 140),
      counterpartyIban: null,
      creditorId: null,
      mandateId: null,
      // The start time makes two equal coffees on one day two bookings.
      endToEndId: cell(row, 'started').slice(0, 35) || null,
      bookingText: [cell(row, 'type'), cell(row, 'product')].filter(v => v !== '').join(' · ').slice(0, 140) || null,
      purpose: description === '' ? null : description.slice(0, 500),
    })
  }
  const dates = bookings.map(b => b.bookingDate).sort()
  return { format: 'revolut-csv', accountIban: null, fromDate: dates[0] ?? null, toDate: dates.at(-1) ?? null, bookings: bookingKeys(bookings), products: [...products] }
}
