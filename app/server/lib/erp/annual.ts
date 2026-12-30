import type { Pool } from 'mysql2/promise'
import { ANNUAL_YEARS, annualDueDate, type AnnualForm, type AnnualKind, type AnnualOverview, type AnnualState, type AnnualTransmission, annualVat, type AnnualVatFields, isAnnualKind } from '#shared/lib/annual'
import { ELSTER_TEST_TAX_NUMBER } from '#shared/lib/elster'
import type { EuerResult } from '#shared/lib/euer'
import { periodLabel } from '#shared/lib/vat'
import { annualVatXml, euerXml } from './annualXml'
import { yearDepreciation } from './assets'
import { ElsterError, type ElsterRepository, type ElsterService, PRODUCT_NAME, PRODUCT_VERSION } from './elster'
import type { Eric, EricCheck } from './eric'
import { EuerRepository, type EuerYear } from './euer'
import type { MasterData } from './masterData'
import { exec, num, one, rows } from './sql'
import { UstvaError } from './ustva'
import { VatRepository, type VatYear } from './vat'

// The two yearly returns on the page "Jahresabschluss": the VAT return (Umsatzsteuererklärung) and
// the profit statement (Anlage EÜR). This file collects the numbers, says what is missing, and
// checks and sends them with ERiC like elster.ts does for the months. The income tax return itself
// stays in Mein ELSTER.

const DATA_TYPES: Record<AnnualKind, string> = { vat: 'USt', euer: 'EUER' }

interface Computed { overview: AnnualOverview, result: EuerResult | null }

export class AnnualRepository {
  constructor(private readonly pool: Pool, private readonly master: MasterData) {}

  async business(): Promise<{ businessType: string | null, businessStartedOn: string | null }> {
    const row = await one<{ type: string | null, started: unknown }>(this.pool, 'SELECT business_type AS type, business_started_on AS started FROM elster_settings WHERE id = 1')
    return { businessType: row?.type ?? null, businessStartedOn: row === null || row.started === null ? null : String(row.started).slice(0, 10) }
  }

  async saveBusiness(b: { businessType: string | null, businessStartedOn: string | null }, now: string): Promise<void> {
    await exec(this.pool, `INSERT INTO elster_settings (id, business_type, business_started_on, updated_at) VALUES (1, ?, ?, ?)
      ON DUPLICATE KEY UPDATE business_type = VALUES(business_type), business_started_on = VALUES(business_started_on), updated_at = VALUES(updated_at)`,
    [b.businessType, b.businessStartedOn, now])
  }

  async transmissions(year: number): Promise<AnnualTransmission[]> {
    const list = await rows<{ id: unknown, kind: string, test: unknown, ok: unknown, ticket: string | null, messages: string | null, hasProtocol: unknown, createdAt: unknown }>(this.pool,
      `SELECT id, kind, test, ok, ticket, messages, protocol IS NOT NULL AS hasProtocol, created_at AS createdAt FROM annual_transmissions WHERE year = ? ORDER BY id`, [year])
    return list.filter(t => isAnnualKind(t.kind)).map(t => ({
      id: num(t.id), kind: t.kind as AnnualKind, test: num(t.test) === 1, ok: num(t.ok) === 1, ticket: t.ticket,
      messages: t.messages ? t.messages.split('\n') : [], hasProtocol: num(t.hasProtocol) === 1, createdAt: String(t.createdAt),
    }))
  }

  async addTransmission(t: { kind: AnnualKind, year: number, test: boolean, ok: boolean, ticket: string | null, fields: unknown, xml: string, protocol: Buffer | null, messages: string[], userId: number | null }, now: string): Promise<number> {
    return (await exec(this.pool, `INSERT INTO annual_transmissions (kind, year, test, ok, ticket, fields_json, xml, protocol, messages, created_by, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [t.kind, t.year, t.test ? 1 : 0, t.ok ? 1 : 0, t.ticket, JSON.stringify(t.fields), t.xml, t.protocol, t.messages.length > 0 ? t.messages.join('\n').slice(0, 60000) : null, t.userId, now])).insertId
  }

  /** What was sent: the XML and ERiC's protocol PDF, with a file name without extension. */
  async sent(id: number): Promise<{ name: string, xml: string, protocol: Buffer | null } | null> {
    const row = await one<{ kind: string, year: unknown, test: unknown, xml: string, protocol: Buffer | null }>(this.pool, 'SELECT kind, year, test, xml, protocol FROM annual_transmissions WHERE id = ?', [id])
    return row === null ? null : { name: `${row.kind === 'vat' ? 'umsatzsteuererklaerung' : 'anlage-euer'}-${num(row.year)}${num(row.test) === 1 ? '-test' : ''}`, xml: String(row.xml), protocol: row.protocol }
  }

  /** The numbers of a year and what is still in the way of filing them. */
  async compute(year: number, today: string): Promise<Computed> {
    const [company, business, vatYear, transmissions, received] = await Promise.all([this.master.settings(), this.business(), new VatRepository(this.pool).year(year), this.transmissions(year),
      one<{ s: unknown }>(this.pool, 'SELECT SUM(amount_cents) AS s FROM invoice_payments WHERE paid_on BETWEEN ? AND ?', [`${year}-01-01`, `${year}-12-31`])])
    const smallBusiness = company?.smallBusiness ?? true
    const euerYear = await new EuerRepository(this.pool).year(year, smallBusiness)
    const supported = ANNUAL_YEARS.includes(year)
    const over = today > `${year}-12-31`
    const filed = (kind: AnnualKind) => transmissions.some(t => t.kind === kind && t.ok && !t.test)
    const common: string[] = []
    if (!supported) common.push(`Für ${year} kann das ERP diese Formulare noch nicht schreiben.`)
    if (!smallBusiness) common.push('Das ERP kann diese Formulare nur für Kleinunternehmer (§ 19 UStG) schreiben.')
    if (business.businessType === null) common.push('Trag oben die Art deines Betriebs ein.')
    return {
      overview: {
        year, supported, dueDate: annualDueDate(year), ...business, transmissions,
        vat: { ...vatForm(vatYear, common, year, over), fields: smallBusiness ? vatFields(vatYear, num(received?.s)) : null, filed: filed('vat') },
        euer: { ...euerForm(euerYear, common, over), filed: filed('euer') },
      },
      result: euerYear.result,
    }
  }
}

function vatFields(data: VatYear, receivedCents: number): AnnualVatFields {
  return annualVat(data.months.map(m => ({ fields: m.fields, lines: m.lines, filedCents: m.filed.at(-1)?.fields.kz83 ?? null })), receivedCents)
}

function vatForm(data: VatYear, common: string[], year: number, over: boolean): Omit<AnnualForm, 'filed'> {
  const blockers = [...common]
  const noRate = data.months.filter(m => m.missingRates.length > 0)
  if (noRate.length > 0) blockers.push(`Für ${noRate.map(m => periodLabel(m.period)).join(', ')} fehlt noch der amtliche Umrechnungskurs.`)
  const problems = over ? [] : [`Die Umsatzsteuererklärung ${year} kannst du ab dem 1. Januar ${year + 1} abgeben.`]
  const hints: string[] = []
  // Months without a return are allowed, their tax is then simply paid with the yearly one; but it
  // usually means that something was forgotten.
  const open = data.months.filter(m => m.filed.length === 0 && m.fields.kz83 !== 0)
  if (open.length > 0) hints.push(`Noch nicht abgegeben: Voranmeldung ${open.map(m => periodLabel(m.period)).join(', ')}.`)
  const changed = data.months.filter(m => m.changedSinceFiling)
  if (changed.length > 0) hints.push(`Seit der Abgabe geändert: ${changed.map(m => periodLabel(m.period)).join(', ')}. Dafür ist eine berichtigte Voranmeldung nötig.`)
  if (data.review.length > 0) hints.push(`${data.review.length === 1 ? 'Bei einer ausländischen Rechnung' : `Bei ${data.review.length} ausländischen Rechnungen`} ist der Steuerfall noch zu prüfen.`)
  return { blockers, problems, hints }
}

function euerForm(data: EuerYear, common: string[], over: boolean): Omit<AnnualForm, 'filed'> {
  // Unlike the VAT return, ERiC refuses even to check an EÜR before the year is over.
  const blockers = over ? [...common] : [...common, `Die EÜR ${data.year} lässt sich erst ab dem 1. Januar ${data.year + 1} prüfen und senden.`]
  const problems: string[] = []
  const n = data.unknownAccounts.length
  if (n > 0) problems.push(`Bei ${n === 1 ? 'einer Rechnung' : `${n} Rechnungen`} fehlt, von welchem Konto sie bezahlt wurde${n === 1 ? '' : 'n'}. Ohne das stimmen Entnahmen und Einlagen nicht.`)
  return { blockers, problems, hints: [] }
}

/** ERiC's answer when the checking part (plugin) for a form is not installed. */
const NO_PLUGIN = /ERiC-Plugin/u
const PLUGIN_HINT = 'Auf dem Server fehlt der Teil von ERiC, der dieses Formular prüft. Richte ERiC bitte noch einmal mit dem vollständigen Archiv ein (cockpit-setup eric).'
const explain = (errors: string[]) => errors.map(e => NO_PLUGIN.test(e) ? PLUGIN_HINT : e)

export interface AnnualDeps { repo: AnnualRepository, pool: Pool, elsterRepo: ElsterRepository, elster: ElsterService, master: MasterData, eric: Eric }

/** Checks and sends the yearly returns; today is the calendar day in Berlin, now the UTC time stamp. */
export class AnnualService {
  constructor(private readonly deps: AnnualDeps) {}

  async state(year: number, today: string): Promise<AnnualState> {
    const [{ overview }, settings, missing, missingTest] = await Promise.all([this.deps.repo.compute(year, today), this.deps.elsterRepo.settings(), this.deps.elster.missing(false), this.deps.elster.missing(true)])
    return { ...overview, hasCertificate: settings.certificateName !== null, missing, missingTest }
  }

  /** The XML of a form, for a test (test tax number + test marker) or for real. */
  async build(kind: AnnualKind, year: number, test: boolean, today: string): Promise<{ xml: string, fields: unknown, corrected: boolean, dataType: string }> {
    const missing = await this.deps.elster.missing(test)
    if (missing.length > 0) throw new ElsterError(`Vorher fehlt noch: ${missing.join(', ')}.`)
    const [{ overview, result }, settings, company, depreciation] = await Promise.all([this.deps.repo.compute(year, today), this.deps.elsterRepo.settings(), this.deps.master.settings(), yearDepreciation(this.deps.pool, year)])
    const form = overview[kind]
    const stops = test ? form.blockers : [...form.blockers, ...form.problems]
    if (stops.length > 0) throw new ElsterError(stops.join(' '))
    let elsterTaxNumber = ELSTER_TEST_TAX_NUMBER
    if (!test) {
      const converted = await this.deps.eric.elsterTaxNumber(company!.taxNumber!, settings.taxOffice!)
      if (converted === null) throw new ElsterError('ERiC hält die Steuernummer für ungültig. Stimmen Steuernummer und Finanzamt?')
      elsterTaxNumber = converted
    }
    const input = {
      year, elsterTaxNumber, manufacturerId: settings.manufacturerId!, productName: PRODUCT_NAME, productVersion: PRODUCT_VERSION, test, businessType: overview.businessType!,
      address: { company: company!.name, ownerName: company!.ownerName, street: company!.street, postcode: company!.postcode, city: company!.city, phone: company!.phone, email: company!.email },
    }
    try {
      const xml = kind === 'vat'
        ? annualVatXml({ ...input, fields: overview.vat.fields!, corrected: form.filed, businessStartedOn: overview.businessStartedOn })
        : euerXml({ ...input, result: result!, assets: depreciation.assets })
      return { xml, fields: kind === 'vat' ? overview.vat.fields : result, corrected: form.filed, dataType: `${DATA_TYPES[kind]}_${year}` }
    }
    catch (e) {
      if (e instanceof UstvaError) throw new ElsterError(e.message)
      throw e
    }
  }

  /** Checks a form like the tax office would; returns ERiC's errors and hints and a preview PDF. */
  async check(kind: AnnualKind, year: number, test: boolean, today: string): Promise<EricCheck & { pdf: string | null }> {
    const built = await this.build(kind, year, test, today)
    const answer = await this.deps.eric.validate(built.xml, built.dataType)
    return { ...answer, errors: explain(answer.errors) }
  }

  /** Sends a form. Every transmission that reached ELSTER is stored with the XML and the protocol. */
  async send(kind: AnnualKind, year: number, pin: string, test: boolean, userId: number | null, today: string, now: string) {
    const certificate = await this.deps.elsterRepo.certificate()
    if (certificate === null) throw new ElsterError('Erst das ELSTER-Zertifikat hochladen.')
    const built = await this.build(kind, year, test, today)
    const sent = await this.deps.eric.send(built.xml, built.dataType, certificate, pin)
    const errors = explain(sent.errors)
    // A wrong PIN stops ERiC before anything leaves the server, so nothing is recorded.
    if (sent.ok || sent.server !== '') {
      await this.deps.repo.addTransmission({
        kind, year, test, ok: sent.ok, ticket: sent.ticket, fields: built.fields, xml: built.xml,
        protocol: sent.pdf ? Buffer.from(sent.pdf, 'base64') : null, messages: [...errors, ...sent.hints], userId,
      }, now)
    }
    return { ok: sent.ok, ticket: sent.ticket, errors, hints: sent.hints, corrected: built.corrected }
  }
}
