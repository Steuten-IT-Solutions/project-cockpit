import type { VatFields } from '#shared/lib/vat'

// The XML of an Umsatzsteuer-Voranmeldung (data type UStVA, version 2026) as the ERiC library of
// the tax administration expects it before it encrypts and sends it. The element order and the
// value formats follow the official XML schema (UStVA-2026.xsd in the ERiC documentation, which
// must not be copied into this public repository) and the example UStVA_2026.xml.
//
// Only what this business needs is written: the § 13b fields (Kz 46/47 and 84/85), the total
// (Kz 83, always required) and Kz 10 for a corrected return. A small business may not claim
// input tax (Kz 66/67), so those fields are never sent.

/** Marks a transmission as a test: the tax office checks it but never processes it. */
export const ELSTER_TEST_MARKER = '700000004'

export interface UstvaAddress {
  /** Company name (Unternehmer/Bezeichnung, at most 50 characters). */
  company: string
  /** The owner's name, as on the company settings ("Vorname Nachname"). */
  ownerName: string | null
  street: string
  postcode: string
  city: string
  phone: string | null
  email: string | null
}

export interface UstvaInput {
  /** Month "YYYY-MM". */
  period: string
  /** The tax number in the 13-digit ELSTER format (first 4 digits = tax office). */
  elsterTaxNumber: string
  /** The Wirtschafts-Identifikationsnummer "DE" + 9 digits, if assigned; ERiC only warns without it. */
  economicId: string | null
  /** The 5-digit Hersteller-ID the tax administration assigned to this software. */
  manufacturerId: string
  productName: string
  productVersion: string
  fields: VatFields
  /** A corrected return for a month that was filed before (Kz 10). */
  corrected: boolean
  test: boolean
  /** Day of creation "YYYY-MM-DD" (Europe/Berlin). */
  createdOn: string
  address: UstvaAddress
}

export class UstvaError extends Error {}

/**
 * The characters ELSTER accepts in text fields (character set "Standard_E_V2" in the schema):
 * printable ASCII, Latin-1 letters and a few more. Typographic quotes and dashes are replaced
 * first, because they come in easily by copying an address from somewhere else.
 */
const ALLOWED = /^[\x20-\x7E\xA1-\xA3\xA5\xA7\xAA-\xAC\xAE-\xB3\xB5\xB9-\xBB\xBF-\xFFŒœŠšŸŽž€]*$/u

export function elsterText(value: string, label: string, max: number): string {
  const text = value
    .replace(/[‘’‚]/gu, '\'')
    .replace(/[“”„]/gu, '"')
    .replace(/[–—]/gu, '-')
    .replace(/\s+/gu, ' ')
    .trim()
  if (text === '') throw new UstvaError(`${label} fehlt.`)
  if (!ALLOWED.test(text)) throw new UstvaError(`${label} enthält Zeichen, die ELSTER nicht annimmt: ${text}`)
  if (text.length > max) throw new UstvaError(`${label} ist zu lang (höchstens ${max} Zeichen).`)
  return text
}

const escape = (s: string) => s.replace(/&/gu, '&amp;').replace(/</gu, '&lt;').replace(/>/gu, '&gt;').replace(/"/gu, '&quot;')

/** Splits "Musterstraße 12a" into street, number and addition; ELSTER wants the number as digits only. */
export function splitStreet(street: string): { street: string, number: string | null, addition: string | null } {
  const match = /^(.*?\S)\s+(\d{1,9})\s*([a-zA-Z][\w\s/-]{0,14})?$/u.exec(street.trim())
  if (!match) return { street: street.trim(), number: null, addition: null }
  return { street: match[1]!, number: match[2]!, addition: match[3]?.trim() || null }
}

/** "Christian Steuten" → first name "Christian", last name "Steuten" (the last word is the last name). */
export function splitName(name: string): { first: string | null, last: string } {
  const words = name.trim().split(/\s+/u)
  const last = words.pop() ?? ''
  return { first: words.length > 0 ? words.join(' ') : null, last }
}

/** Euros with two decimals and a dot, as the schema wants for tax amounts ("17.05", "-3.10", "0.00"). */
export function euroAmount(cents: number): string {
  const sign = cents < 0 ? '-' : ''
  const abs = Math.abs(Math.round(cents))
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`
}

/** True for a tax number in the 13-digit ELSTER format: 4 digits tax office, "0", 8 digits. */
export const isElsterTaxNumber = (value: string) => /^\d{4}0\d{8}$/u.test(value)

/** The tax office number (Bundesfinanzamtsnummer) the return goes to: the first 4 digits. */
export const taxOfficeOf = (elsterTaxNumber: string) => elsterTaxNumber.slice(0, 4)

/** One element per line, indented like the official example, so a stored copy is easy to read. */
function element(name: string, value: string | null, indent: number): string {
  return value === null ? '' : `${'    '.repeat(indent)}<${name}>${escape(value)}</${name}>\n`
}

export function ustvaXml(input: UstvaInput): string {
  const [year, month] = input.period.split('-')
  if (!/^\d{4}-(0[1-9]|1[0-2])$/u.test(input.period) || !year || !month) throw new UstvaError(`Ungültiger Zeitraum: ${input.period}`)
  if (!isElsterTaxNumber(input.elsterTaxNumber)) throw new UstvaError('Die Steuernummer ist nicht im 13-stelligen ELSTER-Format.')
  if (!/^\d{5}$/u.test(input.manufacturerId)) throw new UstvaError('Die Hersteller-ID muss fünfstellig sein.')
  if (input.economicId !== null && !/^DE\d{9}$/u.test(input.economicId)) throw new UstvaError('Die Wirtschafts-Identifikationsnummer muss DE und 9 Ziffern sein.')
  if (!/^\d{5}$/u.test(input.address.postcode)) throw new UstvaError('Die Postleitzahl muss fünfstellig sein.')
  const created = input.createdOn.replace(/-/gu, '')
  if (!/^\d{8}$/u.test(created)) throw new UstvaError(`Ungültiges Erstellungsdatum: ${input.createdOn}`)

  const a = input.address
  const company = elsterText(a.company, 'Firmenname', 50)
  const product = elsterText(input.productName, 'Produktname', 100)
  const version = elsterText(input.productVersion, 'Produktversion', 100)
  const { street, number, addition } = splitStreet(elsterText(a.street, 'Straße', 60))
  const city = elsterText(a.city, 'Ort', 30)
  const phone = a.phone ? elsterText(a.phone, 'Telefon', 20) : null
  const email = a.email ? elsterText(a.email, 'E-Mail', 70) : null
  const owner = a.ownerName ? splitName(elsterText(a.ownerName, 'Inhabername', 90)) : null
  // The person responsible for the data: the owner, or the company if no owner name is set.
  const supplierName = elsterText(a.ownerName ?? a.company, 'Name des Datenlieferanten', 45)
  const supplierStreet = elsterText(number ? `${street} ${number}${addition ?? ''}` : street, 'Straße', 30)
  // TransferHeader/DatenLieferant is one free text of at most 256 characters; the schema
  // describes it as "Lieferant (Firma); Ansprechpartner; Telefon; E-Mail Adresse; Ort; PLZ; Straße; Land".
  const headerSupplier = [company, a.ownerName ?? '', phone ?? '', email ?? '', city, a.postcode, supplierStreet, 'Deutschland']
    .join(';').slice(0, 256)

  const f = input.fields
  const fields = [
    element('Jahr', year, 6),
    element('Zeitraum', month, 6),
    element('Steuernummer', input.elsterTaxNumber, 6),
    element('WIdNr', input.economicId, 6),
    element('Kz09', input.manufacturerId, 6),
    element('Kz10', input.corrected ? '1' : null, 6),
    // Base and tax are always written together (rule UStVA_Kz46_47_Gemeinsam); a zero pair is left out.
    element('Kz46', f.kz46 !== 0 || f.kz47 !== 0 ? String(f.kz46) : null, 6),
    element('Kz47', f.kz46 !== 0 || f.kz47 !== 0 ? euroAmount(f.kz47) : null, 6),
    element('Kz83', euroAmount(f.kz83), 6),
    element('Kz84', f.kz84 !== 0 || f.kz85 !== 0 ? String(f.kz84) : null, 6),
    element('Kz85', f.kz84 !== 0 || f.kz85 !== 0 ? euroAmount(f.kz85) : null, 6),
  ].join('')

  return '<?xml version="1.0" encoding="UTF-8"?>\n'
    + '<Elster xmlns="http://www.elster.de/elsterxml/schema/v11">\n'
    + '    <TransferHeader version="11">\n'
    + element('Verfahren', 'ElsterAnmeldung', 2)
    + element('DatenArt', 'UStVA', 2)
    + element('Vorgang', 'send-Auth', 2)
    + element('Testmerker', input.test ? ELSTER_TEST_MARKER : null, 2)
    + element('HerstellerID', input.manufacturerId, 2)
    + element('DatenLieferant', headerSupplier, 2)
    + '        <Datei>\n'
    + element('Verschluesselung', 'CMSEncryptedData', 3)
    + element('Kompression', 'GZIP', 3)
    + '        </Datei>\n'
    + '    </TransferHeader>\n'
    + '    <DatenTeil>\n'
    + '        <Nutzdatenblock>\n'
    + '            <NutzdatenHeader version="11">\n'
    + element('NutzdatenTicket', '1', 4)
    + `                <Empfaenger id="F">${taxOfficeOf(input.elsterTaxNumber)}</Empfaenger>\n`
    + '                <Hersteller>\n'
    + element('ProduktName', product, 5)
    + element('ProduktVersion', version, 5)
    + '                </Hersteller>\n'
    + '            </NutzdatenHeader>\n'
    + '            <Nutzdaten>\n'
    + '                <Anmeldungssteuern xmlns="http://finkonsens.de/elster/elsteranmeldung/ustva/v2026" version="2026">\n'
    + element('Erstellungsdatum', created, 5)
    + '                    <DatenLieferant>\n'
    + element('Name', supplierName, 6)
    + element('Strasse', supplierStreet, 6)
    + element('PLZ', a.postcode, 6)
    + element('Ort', city, 6)
    + element('Telefon', phone, 6)
    + element('Email', email, 6)
    + '                    </DatenLieferant>\n'
    + '                    <Steuerfall>\n'
    + '                        <Unternehmer>\n'
    + element('Bezeichnung', company, 7)
    + element('Name', owner?.last ?? null, 7)
    + element('Vorname', owner?.first ?? null, 7)
    + element('Str', elsterText(street, 'Straße', 33), 7)
    + element('Hausnummer', number, 7)
    + element('HNrZusatz', addition, 7)
    + element('Ort', city, 7)
    + element('PLZ', a.postcode, 7)
    + element('Telefon', phone, 7)
    + element('Email', email, 7)
    + '                        </Unternehmer>\n'
    + '                        <Umsatzsteuervoranmeldung>\n'
    + fields.replace(/^ {24}/gmu, '                            ')
    + '                        </Umsatzsteuervoranmeldung>\n'
    + '                    </Steuerfall>\n'
    + '                </Anmeldungssteuern>\n'
    + '            </Nutzdaten>\n'
    + '        </Nutzdatenblock>\n'
    + '    </DatenTeil>\n'
    + '</Elster>\n'
}
