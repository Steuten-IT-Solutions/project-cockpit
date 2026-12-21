import type { VatIdCheck, VatIdCheckOutcome } from '#shared/types/erp'
import { exec, one, rows, type Sql } from './sql'

// Checks the VAT id (USt-IdNr.) of a business customer in another EU member state with the
// Federal Central Tax Office (Bundeszentralamt für Steuern, BZSt), § 18e UStG.
//
// Why: a service to a business in another member state is taxed where the customer sits
// (§ 3a Abs. 2 UStG); the customer's valid VAT id is the usual proof that it is a business
// (UStAE 3a.2 Abs. 9). The BZSt's "qualifizierte Bestätigungsabfrage" confirms the id and
// compares name and address with the member state's register. Each answer is stored for good
// (table vat_id_checks, rows cannot be changed or deleted), so the check can be shown later.
//
// The BZSt's REST interface (eVatR) replaced the old XML-RPC one on 30.11.2025. It needs no
// account; the requester's own German VAT id goes with every query. The list of its answer codes
// is public at /app/v1/info/statusmeldungen; the ones used here were taken from there.

export const EVATR_URL = 'https://api.evatr.vies.bzst.de/app/v1/abfrage'

/**
 * VAT id prefixes of the other EU member states. Greece uses EL, not its ISO code GR. German ids
 * cannot be checked with a German requester id (the BZSt answers evatr-0006), and Northern
 * Ireland (XI) counts for goods only, so neither is here.
 */
export const EU_VAT_PREFIXES = ['AT', 'BE', 'BG', 'CY', 'CZ', 'DK', 'EE', 'EL', 'ES', 'FI', 'FR', 'HR', 'HU', 'IE', 'IT', 'LT', 'LU', 'LV', 'MT', 'NL', 'PL', 'PT', 'RO', 'SE', 'SI', 'SK']

/** True for a business customer whose VAT id is from another EU member state: only these are checked. */
export function needsVatIdCheck(customer: { kind: string, vatId: string | null }): boolean {
  return customer.kind === 'business' && customer.vatId !== null && EU_VAT_PREFIXES.includes(customer.vatId.slice(0, 2))
}

/** What is sent: the ids, and the name and address for the qualified confirmation. */
export interface VatIdQuery {
  vatId: string
  requesterVatId: string
  name: string
  street: string | null
  postcode: string | null
  city: string
}

/** The answer as stored, without the row's own fields. */
export interface VatIdAnswer {
  outcome: VatIdCheckOutcome
  status: string | null
  message: string
  resultName: string | null
  resultStreet: string | null
  resultPostcode: string | null
  resultCity: string | null
  validFrom: string | null
  validUntil: string | null
  queryId: string | null
  queriedAt: string | null
}

// The BZSt's own texts for the codes an answer can carry (statusmeldungen, December 2026).
const VALID: Record<string, string> = {
  'evatr-0000': 'Die USt-IdNr. ist gültig.',
  'evatr-0003': 'Die USt-IdNr. ist gültig. Für die qualifizierte Bestätigung fehlten Name oder Ort.',
  'evatr-2008': 'Die USt-IdNr. ist gültig. Für die qualifizierte Bestätigung liegt eine Besonderheit vor; Rückfragen beim BZSt.',
}
const INVALID: Record<string, string> = {
  'evatr-0005': 'Die USt-IdNr. ist syntaktisch falsch.',
  'evatr-0012': 'Die USt-IdNr. ist syntaktisch falsch: Sie passt nicht in das Schema ihres Landes.',
  'evatr-2001': 'Die USt-IdNr. ist nicht vergeben.',
  'evatr-2002': 'Die USt-IdNr. ist noch nicht gültig (erst ab dem angegebenen Datum).',
  'evatr-2003': 'Das Länderkennzeichen der USt-IdNr. ist nicht gültig.',
  'evatr-2006': 'Die USt-IdNr. ist nicht mehr gültig (nur im angegebenen Zeitraum).',
}
// Codes that concern the own id: the customer's id was not checked at all.
const OWN_ID: Record<string, string> = {
  'evatr-0004': 'Deine eigene USt-IdNr. ist syntaktisch falsch (Einstellungen).',
  'evatr-2005': 'Deine eigene USt-IdNr. ist laut BZSt zurzeit nicht gültig (Einstellungen).',
}

/** One field of the qualified answer: A, B, C or D, else null. */
function letter(value: unknown): string | null {
  return typeof value === 'string' && /^[ABCD]$/.test(value) ? value : null
}

/** "2026-03-01" (also with a time behind it) → the day, else null. */
function dateOf(value: unknown): string | null {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : null
}

/**
 * The BZSt's time of the query ("2026-12-16T20:39:38.658124146+01:00") as UTC "YYYY-MM-DD HH:MM:SS".
 * JavaScript cannot read nine digits of fractions, so they are cut to three first.
 */
export function utcOf(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const date = new Date(value.replace(/(\.\d{3})\d+/, '$1'))
  return Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0, 19).replace('T', ' ')
}

/** Reads the BZSt's JSON answer (any HTTP status) into what is stored. */
export function readAnswer(body: unknown): VatIdAnswer {
  const b = body !== null && typeof body === 'object' ? body as Record<string, unknown> : {}
  const status = typeof b.status === 'string' && /^evatr-\d{4}$/.test(b.status) ? b.status : null
  let outcome: VatIdCheckOutcome = 'failed'
  let message = 'Das BZSt konnte die Anfrage gerade nicht bearbeiten. Versuch es später noch einmal.'
  if (status !== null && VALID[status] !== undefined) {
    outcome = 'valid'
    message = VALID[status]!
  }
  else if (status !== null && INVALID[status] !== undefined) {
    outcome = 'invalid'
    message = INVALID[status]!
  }
  else if (status !== null && OWN_ID[status] !== undefined) {
    message = OWN_ID[status]!
  }
  else if (status !== null) {
    message = `Das BZSt hat mit ${status} geantwortet. Versuch es später noch einmal.`
  }
  return {
    outcome, status, message,
    resultName: letter(b.ergFirmenname), resultStreet: letter(b.ergStrasse), resultPostcode: letter(b.ergPlz), resultCity: letter(b.ergOrt),
    validFrom: dateOf(b.gueltigAb), validUntil: dateOf(b.gueltigBis),
    queryId: typeof b.id === 'string' ? b.id.slice(0, 40) : null,
    queriedAt: utcOf(b.anfrageZeitpunkt),
  }
}

/** The answer when the BZSt could not be reached at all. */
function unreachable(): VatIdAnswer {
  return {
    outcome: 'failed', status: null, message: 'Das BZSt ist gerade nicht erreichbar. Versuch es später noch einmal.',
    resultName: null, resultStreet: null, resultPostcode: null, resultCity: null, validFrom: null, validUntil: null, queryId: null, queriedAt: null,
  }
}

/** Asks the BZSt. Never throws: a network failure or an answer that is no JSON gives outcome "failed". */
export async function queryBzst(query: VatIdQuery, url: string = EVATR_URL, fetchImpl: typeof fetch = fetch): Promise<VatIdAnswer> {
  // Empty optional fields are left out: the BZSt then answers "C" (not asked) for them.
  const body: Record<string, string> = { anfragendeUstid: query.requesterVatId, angefragteUstid: query.vatId, firmenname: query.name, ort: query.city }
  if (query.street !== null && query.street !== '') body.strasse = query.street
  if (query.postcode !== null && query.postcode !== '') body.plz = query.postcode
  try {
    const response = await fetchImpl(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' }, body: JSON.stringify(body),
      redirect: 'manual', signal: AbortSignal.timeout(15_000),
    })
    const json: unknown = await response.json().catch(() => null)
    return json === null ? unreachable() : readAnswer(json)
  }
  catch (e) {
    console.error('[cockpit erp] BZSt VAT id check:', e)
    return unreachable()
  }
}

/** A short German line for an invoice's history, e.g. "ATU12345678 gültig (BZSt 9c0d…, Name A, Ort A)". */
export function checkSummary(check: Pick<VatIdCheck, 'vatId' | 'outcome' | 'message' | 'queryId' | 'resultName' | 'resultCity'>): string {
  const word = check.outcome === 'valid' ? 'gültig' : check.outcome === 'invalid' ? 'ungültig' : 'nicht geprüft'
  const parts = [check.queryId === null ? null : `Abfrage ${check.queryId}`, check.resultName === null ? null : `Name ${check.resultName}`,
    check.resultCity === null ? null : `Ort ${check.resultCity}`].filter(p => p !== null)
  return `${check.vatId} ${word}${parts.length > 0 ? ` (${parts.join(', ')})` : ''}${check.outcome === 'valid' ? '' : `: ${check.message}`}`
}

/**
 * True if the register's name or address differs from the customer's (a "B" answer). The id is
 * still valid; the customer data or the id should be looked at. D (not given by the state) is fine.
 */
export function addressDiffers(check: Pick<VatIdCheck, 'resultName' | 'resultStreet' | 'resultPostcode' | 'resultCity'>): boolean {
  return [check.resultName, check.resultStreet, check.resultPostcode, check.resultCity].includes('B')
}

const COLUMNS = `id, customer_id AS customerId, invoice_id AS invoiceId, vat_id AS vatId, requester_vat_id AS requesterVatId, name, street, postcode, city,
  outcome, status, message, result_name AS resultName, result_street AS resultStreet, result_postcode AS resultPostcode, result_city AS resultCity,
  DATE_FORMAT(valid_from, '%Y-%m-%d') AS validFrom, DATE_FORMAT(valid_until, '%Y-%m-%d') AS validUntil, query_id AS queryId,
  DATE_FORMAT(queried_at, '%Y-%m-%d %H:%i:%s') AS queriedAt, DATE_FORMAT(created_at, '%Y-%m-%d %H:%i:%s') AS createdAt`

/** The stored checks; rows are only ever added. */
export class VatIdCheckRepository {
  constructor(private readonly db: Sql) {}

  async forCustomer(customerId: number): Promise<VatIdCheck[]> {
    return rows<VatIdCheck>(this.db, `SELECT ${COLUMNS} FROM vat_id_checks WHERE customer_id = ? ORDER BY id DESC LIMIT 50`, [customerId])
  }

  async record(customerId: number, invoiceId: number | null, query: VatIdQuery, answer: VatIdAnswer, userId: number | null, now: string): Promise<VatIdCheck> {
    const result = await exec(this.db, `INSERT INTO vat_id_checks (customer_id, invoice_id, vat_id, requester_vat_id, name, street, postcode, city, outcome, status,
      message, result_name, result_street, result_postcode, result_city, valid_from, valid_until, query_id, queried_at, created_by, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [customerId, invoiceId, query.vatId, query.requesterVatId, query.name.slice(0, 100), query.street?.slice(0, 100) ?? null, query.postcode?.slice(0, 10) ?? null,
      query.city.slice(0, 100), answer.outcome, answer.status, answer.message.slice(0, 255), answer.resultName, answer.resultStreet, answer.resultPostcode,
      answer.resultCity, answer.validFrom, answer.validUntil, answer.queryId, answer.queriedAt, userId, now])
    return (await one<VatIdCheck>(this.db, `SELECT ${COLUMNS} FROM vat_id_checks WHERE id = ?`, [result.insertId]))!
  }
}

/** A message for the user when nothing can be asked (no own id, or the customer needs no check). */
export class VatIdCheckError extends Error {}

/**
 * Checks a customer's VAT id with the BZSt and stores the answer. Throws VatIdCheckError when the
 * customer has no foreign EU VAT id or the own German VAT id is missing in the settings.
 */
export async function checkCustomerVatId(db: Sql, customer: { id: number, kind: string, name: string, street: string, postcode: string, city: string, vatId: string | null },
  ownVatId: string | null, options: { invoiceId?: number | null, userId?: number | null, now: string, url?: string, fetchImpl?: typeof fetch }): Promise<VatIdCheck> {
  if (!needsVatIdCheck(customer)) throw new VatIdCheckError('Geprüft werden nur USt-IdNrn. von Firmenkunden aus anderen EU-Staaten.')
  if (ownVatId === null || !ownVatId.startsWith('DE')) {
    throw new VatIdCheckError('Für die Prüfung beim BZSt brauchst du deine eigene deutsche USt-IdNr. in den Einstellungen.')
  }
  const query: VatIdQuery = { vatId: customer.vatId!, requesterVatId: ownVatId, name: customer.name, street: customer.street, postcode: customer.postcode, city: customer.city }
  const answer = await queryBzst(query, options.url || EVATR_URL, options.fetchImpl)
  return new VatIdCheckRepository(db).record(customer.id, options.invoiceId ?? null, query, answer, options.userId ?? null, options.now)
}

/** What finalizing an invoice learned from the check: the stored check, and a refusal or a warning. */
export interface FinalizeCheck {
  /** The stored check; null when none could be asked (no own VAT id). */
  check: VatIdCheck | null
  /** German reason to refuse finalizing (the id is invalid), else null. */
  refusal: string | null
  /** German note for the success message (no answer, or name/address differ), else null. */
  warning: string | null
}

/**
 * Runs the check before an invoice (type 380) to a business customer with a foreign EU VAT id is
 * finalized; null when none is needed (other customers, cancellations and corrections, which
 * keep the buyer of the invoice they refer to). An invalid id refuses finalizing, so a wrong id
 * is fixed before it is printed. When the BZSt cannot answer, finalizing goes on with a warning,
 * so an outage does not stop invoicing; the check can be repeated on the customer's page.
 */
export async function checkBeforeFinalize(db: Sql, invoiceId: number, ownVatId: string | null,
  options: { userId?: number | null, now: string, url?: string, fetchImpl?: typeof fetch }): Promise<FinalizeCheck | null> {
  const draft = await one<{ type: string, status: string, kind: string, id: number, name: string, street: string, postcode: string, city: string, vatId: string | null }>(db,
    `SELECT i.type, i.status, c.kind, c.id, c.name, c.street, c.postcode, c.city, c.vat_id AS vatId FROM invoices i JOIN customers c ON c.id = i.customer_id WHERE i.id = ?`, [invoiceId])
  if (draft === null || draft.status !== 'draft' || draft.type !== '380' || !needsVatIdCheck(draft)) return null
  let check: VatIdCheck
  try {
    check = await checkCustomerVatId(db, draft, ownVatId, { ...options, invoiceId })
  }
  catch (e) {
    if (e instanceof VatIdCheckError) return { check: null, refusal: e.message, warning: null }
    throw e
  }
  if (check.outcome === 'invalid') {
    return { check, refusal: `Die USt-IdNr. ${check.vatId} des Kunden ist laut BZSt ungültig: ${check.message} Bitte prüf sie in den Kundendaten.`, warning: null }
  }
  if (check.outcome === 'failed') {
    return { check, refusal: null, warning: `Die USt-IdNr. ${check.vatId} konnte nicht geprüft werden: ${check.message} Die Prüfung startest du beim Kunden mit „Jetzt prüfen“.` }
  }
  return { check, refusal: null, warning: addressDiffers(check) ? 'Die USt-IdNr. ist gültig, aber Name oder Adresse weichen vom Register ab (siehe Kunde).' : null }
}
