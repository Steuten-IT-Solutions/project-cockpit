import { createHash } from 'node:crypto'
import { XMLParser } from 'fast-xml-parser'

// Reads bank statements in the CAMT format (ISO 20022), which German banks offer for download:
// camt.053 (Kontoauszug, one per day or month) and camt.052 (Umsatzinformation, also intraday).
// Both list bookings ("Ntry") in the same shape; only the wrapper differs. Every version from
// .001.02 to .001.13 is read the same way, because the parts used here kept their names.
// Pure: no database, so it is unit tested with sample files.

/** One booking as read from the file. amountCents is negative for a debit (money out). */
export interface CamtBooking {
  accountIban: string | null
  bookingDate: string
  valueDate: string | null
  amountCents: number
  currency: string
  counterpartyName: string | null
  counterpartyIban: string | null
  /** The creditor's SEPA id (Gläubiger-ID) of a direct debit, e.g. DE98ZZZ09999999999. */
  creditorId: string | null
  mandateId: string | null
  endToEndId: string | null
  /** The bank's short text, e.g. "SEPA-BASISLASTSCHRIFT" or "Kartenzahlung". */
  bookingText: string | null
  /** Verwendungszweck: the unstructured remittance lines joined, plus a structured reference. */
  purpose: string | null
  /** Identifies the booking across files with overlapping periods (see bookingKeys). */
  key: string
}

export interface CamtStatement {
  format: 'camt.053' | 'camt.052' | 'revolut-csv'
  accountIban: string | null
  fromDate: string | null
  toDate: string | null
  bookings: CamtBooking[]
}

export class CamtError extends Error {}

type Node = Record<string, unknown>

/** The elements that may occur more than once; always read as lists, also when there is one. */
const LISTS = new Set(['Stmt', 'Rpt', 'Ntry', 'NtryDtls', 'TxDtls', 'Ustrd', 'Strd', 'Bal', 'AddtlNtryInf'])

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@',
  removeNSPrefix: true,
  // Amounts and ids stay text: "0012" must not become 12, "10.10" not 10.1.
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: true,
  isArray: name => LISTS.has(name),
  // A bank file never needs entities from a DOCTYPE; leaving them unexpanded stops "billion laughs".
  processEntities: false,
})

function child(node: unknown, ...path: string[]): unknown {
  let current: unknown = node
  for (const name of path) {
    if (current === null || typeof current !== 'object') return undefined
    const value: unknown = (current as Node)[name]
    current = Array.isArray(value) ? value[0] : value
  }
  return current
}

function list(node: unknown, name: string): unknown[] {
  if (node === null || typeof node !== 'object') return []
  const value = (node as Node)[name]
  return Array.isArray(value) ? value : value === undefined ? [] : [value]
}

/** The text of an element (also one with attributes, like <Amt Ccy="EUR">12.00</Amt>). */
function text(node: unknown): string | null {
  if (typeof node === 'string') return node.trim() === '' ? null : node.trim()
  if (typeof node === 'number') return String(node)
  if (node !== null && typeof node === 'object' && '#text' in node) return text((node as Node)['#text'])
  return null
}

const XML_ESCAPES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': '\'' }

/** Entities are not expanded by the parser (see above); the five XML ones are replaced here. */
function plain(value: string | null, max: number): string | null {
  if (value === null) return null
  const result = value
    .replace(/&#x([0-9a-f]{1,6});|&#(\d{1,7});/gi, (m, hex: string | undefined, dec: string | undefined) => {
      const code = hex !== undefined ? Number.parseInt(hex, 16) : Number(dec)
      return code > 0 && code <= 0x10FFFF ? String.fromCodePoint(code) : m
    })
    .replace(/&(amp|lt|gt|quot|apos);/g, m => XML_ESCAPES[m]!)
    .replace(/\s+/g, ' ').trim()
  return result === '' ? null : result.slice(0, max)
}

/** "2026-12-01" or "2026-12-01T10:15:00+01:00" → "2026-12-01"; null if it is no date. */
function day(node: unknown): string | null {
  const value = text(child(node, 'Dt')) ?? text(child(node, 'DtTm'))
  return value !== null && /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : null
}

/** "1234.5" → 123450 cents, without floating point; null if it is no amount with up to two decimals. */
export function amountCents(value: string | null): number | null {
  const match = value === null ? null : /^(\d+)(?:\.(\d{1,2}))?$/.exec(value)
  if (match === null) return null
  return Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'))
}

function iban(node: unknown): string | null {
  const value = text(child(node, 'Id', 'IBAN'))
  return value === null ? null : value.replace(/\s+/g, '').toUpperCase().slice(0, 34)
}

/** A party's name; from version .08 on, it sits one level deeper in <Pty>. */
function partyName(node: unknown): string | null {
  return text(child(node, 'Nm')) ?? text(child(node, 'Pty', 'Nm'))
}

/** The SEPA creditor id: <Id><PrvtId><Othr><Id> with the scheme "SEPA". */
function creditorId(parties: unknown): string | null {
  const creditor = child(parties, 'Cdtr')
  const other = child(creditor, 'Id', 'PrvtId', 'Othr') ?? child(creditor, 'Pty', 'Id', 'PrvtId', 'Othr')
  return text(child(other, 'Id'))
}

function bookedOnly(entry: unknown): boolean {
  // .02 to .06: <Sts>BOOK</Sts>; from .07 on: <Sts><Cd>BOOK</Cd></Sts>. Missing counts as booked.
  const status = text(child(entry, 'Sts')) ?? text(child(entry, 'Sts', 'Cd'))
  return status === null || status === 'BOOK'
}

interface Detail { amount: string | null, currency: string | null, sign: string | null, tx: unknown }

/**
 * The single transactions of an entry. A batch (Sammelbuchung) lists several <TxDtls>, each
 * with its own amount; then each becomes a booking. Otherwise the entry is one booking.
 */
function details(entry: unknown): Detail[] {
  const txs = list(child(entry, 'NtryDtls'), 'TxDtls')
  const own = (tx: unknown): Detail => {
    const amt = child(tx, 'Amt') ?? child(tx, 'AmtDtls', 'TxAmt', 'Amt')
    // A transaction states its direction only from version .08 on; before, the entry's counts.
    return { amount: text(amt), currency: text(child(amt, '@Ccy')), sign: text(child(tx, 'CdtDbtInd')) ?? text(child(entry, 'CdtDbtInd')), tx }
  }
  if (txs.length > 1 && txs.every(tx => own(tx).amount !== null)) return txs.map(own)
  const amt = child(entry, 'Amt')
  return [{ amount: text(amt), currency: text(child(amt, '@Ccy')), sign: text(child(entry, 'CdtDbtInd')), tx: txs[0] }]
}

function booking(entry: unknown, d: Detail, accountIban: string | null): Omit<CamtBooking, 'key'> | null {
  const bookingDate = day(child(entry, 'BookgDt')) ?? day(child(entry, 'ValDt'))
  const cents = amountCents(d.amount)
  if (bookingDate === null || cents === null || (d.sign !== 'DBIT' && d.sign !== 'CRDT')) return null
  const tx = d.tx
  const parties = child(tx, 'RltdPties')
  const debit = d.sign === 'DBIT'
  // For money out the other side is the creditor (who collected), for money in the debtor.
  const side = debit ? 'Cdtr' : 'Dbtr'
  const name = partyName(child(parties, side)) ?? partyName(child(parties, debit ? 'UltmtCdtr' : 'UltmtDbtr'))
  const remittance = child(tx, 'RmtInf')
  const lines = list(remittance, 'Ustrd').map(text).filter(v => v !== null)
  const references = list(remittance, 'Strd').map(s => text(child(s, 'CdtrRefInf', 'Ref'))).filter(v => v !== null)
  const bookingText = list(entry, 'AddtlNtryInf').map(text).filter(v => v !== null).join(' ')
  const endToEnd = text(child(tx, 'Refs', 'EndToEndId'))
  return {
    accountIban,
    bookingDate,
    valueDate: day(child(entry, 'ValDt')),
    amountCents: debit ? -cents : cents,
    currency: (d.currency ?? 'EUR').slice(0, 3),
    counterpartyName: plain(name, 140),
    counterpartyIban: iban(child(parties, `${side}Acct`)),
    creditorId: plain(creditorId(parties), 35),
    mandateId: plain(text(child(tx, 'Refs', 'MndtId')), 35),
    // "NOTPROVIDED" is the placeholder of SEPA for "no reference"; it says nothing.
    endToEndId: endToEnd === null || endToEnd === 'NOTPROVIDED' ? null : plain(endToEnd, 35),
    bookingText: plain(bookingText === '' ? null : bookingText, 140),
    purpose: plain([...lines, ...references].join(' ') || null, 500),
  }
}

/**
 * The keys of the bookings: a SHA-256 over the account and what the bank says about the
 * booking, plus its number among equal bookings in the same file (two equal coffees on one
 * day stay two). The same booking in a later, overlapping file gets the same key.
 */
export function bookingKeys(bookings: Omit<CamtBooking, 'key'>[]): CamtBooking[] {
  const seen = new Map<string, number>()
  return bookings.map((b) => {
    const content = [b.accountIban, b.bookingDate, b.amountCents, b.currency, b.counterpartyIban, b.counterpartyName, b.mandateId, b.endToEndId, b.purpose]
      .map(v => v ?? '').join('\u001F')
    const n = (seen.get(content) ?? 0) + 1
    seen.set(content, n)
    return { ...b, key: createHash('sha256').update(`${content}\u001F${n}`).digest('hex') }
  })
}

/** Reads one CAMT XML file; throws CamtError if it is none. */
export function readCamt(xml: string): CamtStatement[] {
  let doc: unknown
  try {
    doc = parser.parse(xml)
  }
  catch {
    throw new CamtError('Die Datei ist kein lesbares XML.')
  }
  const root = child(doc, 'Document')
  const statements = list(child(root, 'BkToCstmrStmt'), 'Stmt')
  const reports = list(child(root, 'BkToCstmrAcctRpt'), 'Rpt')
  if (statements.length === 0 && reports.length === 0) {
    throw new CamtError('Die Datei ist kein Kontoauszug im CAMT-Format (camt.053 oder camt.052).')
  }
  const read = (format: CamtStatement['format']) => (s: unknown): CamtStatement => {
    const accountIban = iban(child(s, 'Acct'))
    const out: Omit<CamtBooking, 'key'>[] = []
    for (const entry of list(s, 'Ntry')) {
      if (!bookedOnly(entry)) continue
      for (const d of details(entry)) {
        const b = booking(entry, d, accountIban)
        if (b !== null) out.push(b)
      }
    }
    const dates = out.map(b => b.bookingDate).sort()
    return {
      format,
      accountIban,
      fromDate: text(child(s, 'FrToDt', 'FrDtTm'))?.slice(0, 10) ?? dates[0] ?? null,
      toDate: text(child(s, 'FrToDt', 'ToDtTm'))?.slice(0, 10) ?? dates.at(-1) ?? null,
      bookings: bookingKeys(out),
    }
  }
  return [...statements.map(read('camt.053')), ...reports.map(read('camt.052'))]
}
