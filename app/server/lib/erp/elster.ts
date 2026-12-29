import type { Pool } from 'mysql2/promise'
import { ELSTER_PRIVACY_VERSION, ELSTER_TEST_TAX_NUMBER, USTVA_YEARS, ustvaDataType } from '#shared/lib/elster'
import type { VatFields } from '#shared/lib/vat'
import type { Crypto } from '../crypto'
import type { Eric, EricCheck } from './eric'
import type { MasterData } from './masterData'
import { exec, one, rows } from './sql'
import { ustvaXml, UstvaError, type UstvaInput } from './ustva'
import type { VatRepository } from './vat'

// Sending the VAT return from the page "Umsatzsteuer": the ELSTER settings (tax office,
// Hersteller-ID, certificate, privacy confirmation), checking a month with ERiC and sending it.
// The XML is written by ustva.ts, ERiC is called through eric.ts.

/** The product name the Hersteller-ID was applied for (16.12.2026). Must not contain "ELSTER" (licence § 12). */
export const PRODUCT_NAME = 'Steuten IT Solutions ERP'
export const PRODUCT_VERSION = '1.0'

export interface ElsterSettings {
  taxOffice: string | null
  manufacturerId: string | null
  economicId: string | null
  certificateName: string | null
  certificateUploadedAt: string | null
  /** The privacy texts of the current version were confirmed. */
  privacyConfirmed: boolean
  privacyConfirmedAt: string | null
}

export interface VatTransmission {
  id: number
  period: string
  test: boolean
  ok: boolean
  ticket: string | null
  fields: VatFields
  messages: string[]
  hasProtocol: boolean
  createdAt: string
}

export class ElsterError extends Error {}

export class ElsterRepository {
  constructor(private readonly pool: Pool, private readonly crypto: Crypto) {}

  async settings(): Promise<ElsterSettings> {
    const row = await one<{ taxOffice: string | null, manufacturerId: string | null, economicId: string | null, certificateName: string | null,
      certificateUploadedAt: unknown, privacyVersion: string | null, privacyConfirmedAt: unknown }>(this.pool,
      `SELECT tax_office AS taxOffice, manufacturer_id AS manufacturerId, economic_id AS economicId, certificate_name AS certificateName,
        certificate_uploaded_at AS certificateUploadedAt, privacy_version AS privacyVersion, privacy_confirmed_at AS privacyConfirmedAt
       FROM elster_settings WHERE id = 1`)
    const time = (v: unknown) => (v === null || v === undefined ? null : v instanceof Date ? v.toISOString() : String(v))
    return {
      taxOffice: row?.taxOffice ?? null,
      manufacturerId: row?.manufacturerId ?? null,
      economicId: row?.economicId ?? null,
      certificateName: row?.certificateName ?? null,
      certificateUploadedAt: time(row?.certificateUploadedAt),
      privacyConfirmed: row?.privacyVersion === ELSTER_PRIVACY_VERSION && row?.privacyConfirmedAt !== null,
      privacyConfirmedAt: row?.privacyVersion === ELSTER_PRIVACY_VERSION ? time(row?.privacyConfirmedAt) : null,
    }
  }

  private async ensureRow(now: string) {
    await exec(this.pool, 'INSERT IGNORE INTO elster_settings (id, updated_at) VALUES (1, ?)', [now])
  }

  async save(input: { taxOffice: string | null, manufacturerId: string | null, economicId: string | null }, now: string) {
    await this.ensureRow(now)
    await exec(this.pool, 'UPDATE elster_settings SET tax_office = ?, manufacturer_id = ?, economic_id = ?, updated_at = ? WHERE id = 1',
      [input.taxOffice, input.manufacturerId, input.economicId, now])
  }

  /** Stores the certificate file encrypted with the app key; the PIN is never stored. */
  async saveCertificate(name: string, data: Buffer | null, now: string) {
    await this.ensureRow(now)
    await exec(this.pool, 'UPDATE elster_settings SET certificate = ?, certificate_name = ?, certificate_uploaded_at = ?, updated_at = ? WHERE id = 1',
      data === null ? [null, null, null, now] : [this.crypto.encrypt(data.toString('base64')), name, now, now])
  }

  async certificate(): Promise<Buffer | null> {
    const row = await one<{ certificate: string | null }>(this.pool, 'SELECT certificate FROM elster_settings WHERE id = 1')
    return row?.certificate ? Buffer.from(this.crypto.decrypt(row.certificate), 'base64') : null
  }

  async confirmPrivacy(userId: number | null, now: string) {
    await this.ensureRow(now)
    await exec(this.pool, 'UPDATE elster_settings SET privacy_version = ?, privacy_confirmed_at = ?, privacy_confirmed_by = ?, updated_at = ? WHERE id = 1',
      [ELSTER_PRIVACY_VERSION, now, userId, now])
  }

  async transmissions(year: number): Promise<VatTransmission[]> {
    const list = await rows<{ id: number, period: string, test: number, ok: number, ticket: string | null, fieldsJson: string, messages: string | null, hasProtocol: number, createdAt: unknown }>(this.pool,
      `SELECT id, period, test, ok, ticket, fields_json AS fieldsJson, messages, protocol IS NOT NULL AS hasProtocol, created_at AS createdAt
       FROM vat_transmissions WHERE period LIKE ? ORDER BY id`, [`${year}-%`])
    return list.map(t => ({
      id: t.id, period: t.period, test: Boolean(t.test), ok: Boolean(t.ok), ticket: t.ticket,
      fields: JSON.parse(t.fieldsJson) as VatFields,
      messages: t.messages ? t.messages.split('\n') : [],
      hasProtocol: Boolean(t.hasProtocol),
      createdAt: t.createdAt instanceof Date ? t.createdAt.toISOString() : String(t.createdAt),
    }))
  }

  /** The XML the ERP handed to ERiC for a transmission, as it was sent. */
  async xml(id: number): Promise<{ period: string, test: boolean, xml: string } | null> {
    const row = await one<{ period: string, test: number, xml: string | null }>(this.pool, 'SELECT period, test, xml FROM vat_transmissions WHERE id = ?', [id])
    return row?.xml ? { period: row.period, test: Boolean(row.test), xml: String(row.xml) } : null
  }

  async protocol(id: number): Promise<{ period: string, test: boolean, pdf: Buffer } | null> {
    const row = await one<{ period: string, test: number, protocol: Buffer | null }>(this.pool, 'SELECT period, test, protocol FROM vat_transmissions WHERE id = ?', [id])
    return row?.protocol ? { period: row.period, test: Boolean(row.test), pdf: row.protocol } : null
  }

  async addTransmission(t: { period: string, test: boolean, ok: boolean, ticket: string | null, fields: VatFields, xml: string, protocol: Buffer | null, messages: string[], vatReturnId: number | null, userId: number | null }, now: string): Promise<number> {
    const result = await exec(this.pool, `INSERT INTO vat_transmissions (period, test, ok, ticket, fields_json, xml, protocol, messages, vat_return_id, created_by, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [t.period, t.test ? 1 : 0, t.ok ? 1 : 0, t.ticket, JSON.stringify(t.fields), t.xml, t.protocol, t.messages.length > 0 ? t.messages.join('\n').slice(0, 60000) : null, t.vatReturnId, t.userId, now])
    return result.insertId
  }
}

export interface ElsterDeps {
  repo: ElsterRepository
  vat: VatRepository
  master: MasterData
  eric: Eric
}

/** Checks and sends; today is the calendar day in Berlin, now the UTC time stamp. */
export class ElsterService {
  constructor(private readonly deps: ElsterDeps) {}

  /** What is still missing before a month can be checked or sent; empty when ready. */
  async missing(test: boolean): Promise<string[]> {
    const [settings, company] = await Promise.all([this.deps.repo.settings(), this.deps.master.settings()])
    const missing: string[] = []
    if (!settings.privacyConfirmed) missing.push('Datenschutzhinweise bestätigen')
    if (!settings.manufacturerId) missing.push('Hersteller-ID eintragen')
    if (!test && !company?.taxNumber) missing.push('Steuernummer in den Firmendaten eintragen')
    if (!test && !settings.taxOffice) missing.push('Finanzamt auswählen')
    if (!company?.ownerName) missing.push('Inhabername in den Firmendaten eintragen')
    return missing
  }

  /** The XML of a month, for a test (test tax number + test marker) or for real. */
  async build(period: string, test: boolean, today: string): Promise<{ xml: string, fields: VatFields, corrected: boolean, dataType: string }> {
    const year = Number(period.slice(0, 4))
    if (!USTVA_YEARS.includes(year)) throw new ElsterError(`Für ${year} kann das ERP noch keine Voranmeldung schreiben.`)
    if (period >= today.slice(0, 7)) throw new ElsterError('Der Monat ist noch nicht vorbei.')
    const missing = await this.missing(test)
    if (missing.length > 0) throw new ElsterError(`Vorher fehlt noch: ${missing.join(', ')}.`)
    const [settings, company, vatYear] = await Promise.all([this.deps.repo.settings(), this.deps.master.settings(), this.deps.vat.year(year)])
    const month = vatYear.months.find(m => m.period === period)
    if (month === undefined) throw new ElsterError('Für diesen Monat gibt es nichts zu melden.')
    if (month.missingRates.length > 0) throw new ElsterError(`Erst den amtlichen Kurs für ${month.missingRates.join(', ')} eintragen.`)
    let elsterTaxNumber = ELSTER_TEST_TAX_NUMBER
    if (!test) {
      const converted = await this.deps.eric.elsterTaxNumber(company!.taxNumber!, settings.taxOffice!)
      if (converted === null) throw new ElsterError('ERiC hält die Steuernummer für ungültig. Stimmen Steuernummer und Finanzamt?')
      elsterTaxNumber = converted
    }
    const input: UstvaInput = {
      period, elsterTaxNumber, economicId: settings.economicId, manufacturerId: settings.manufacturerId!,
      productName: PRODUCT_NAME, productVersion: PRODUCT_VERSION, fields: month.fields,
      corrected: month.filed.length > 0, test, createdOn: today,
      address: { company: company!.name, ownerName: company!.ownerName, street: company!.street, postcode: company!.postcode, city: company!.city, phone: company!.phone, email: company!.email },
    }
    try {
      return { xml: ustvaXml(input), fields: month.fields, corrected: input.corrected, dataType: ustvaDataType(year) }
    }
    catch (e) {
      if (e instanceof UstvaError) throw new ElsterError(e.message)
      throw e
    }
  }

  /** Checks a month like the tax office would; returns ERiC's errors and hints and a preview PDF. */
  async check(period: string, test: boolean, today: string): Promise<EricCheck & { pdf: string | null }> {
    const built = await this.build(period, test, today)
    return this.deps.eric.validate(built.xml, built.dataType)
  }

  /**
   * Sends a month. Every transmission that reached ELSTER is stored with the XML and ERiC's protocol; a successful real
   * transmission also records the return as filed (method elster, with the transfer ticket).
   */
  async send(period: string, pin: string, test: boolean, userId: number | null, today: string, now: string) {
    const certificate = await this.deps.repo.certificate()
    if (certificate === null) throw new ElsterError('Erst das ELSTER-Zertifikat hochladen.')
    const built = await this.build(period, test, today)
    const sent = await this.deps.eric.send(built.xml, built.dataType, certificate, pin)
    let vatReturnId: number | null = null
    const problems: string[] = []
    if (sent.ok && !test) {
      // The return is with the tax office now; if recording it fails, the transmission must still be stored.
      try {
        vatReturnId = (await this.deps.vat.recordFiled(period, today, 'elster', sent.ticket, null, userId, now)).id
      }
      catch (e) {
        console.error('[cockpit] recording a sent VAT return failed:', e)
        problems.push(`Übermittelt, aber nicht als abgegeben vermerkt: ${(e as Error).message}`)
      }
    }
    // A wrong PIN or an unreadable certificate stops ERiC before anything leaves the server:
    // nothing was transmitted, so nothing is recorded.
    if (!sent.ok && sent.server === '') return { id: null, ok: false, ticket: null, errors: sent.errors, hints: sent.hints, corrected: built.corrected }
    const id = await this.deps.repo.addTransmission({
      period, test, ok: sent.ok, ticket: sent.ticket, fields: built.fields, xml: built.xml,
      protocol: sent.pdf ? Buffer.from(sent.pdf, 'base64') : null, messages: [...sent.errors, ...problems, ...sent.hints], vatReturnId, userId,
    }, now)
    return { id, ok: sent.ok, ticket: sent.ticket, errors: [...sent.errors, ...problems], hints: sent.hints, corrected: built.corrected }
  }
}
