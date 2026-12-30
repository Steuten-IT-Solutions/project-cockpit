import type { AnnualVatFields } from '#shared/lib/annual'
import type { Asset, AssetYear } from '#shared/lib/assets'
import { EUER_LINES, type EuerLine, type EuerResult } from '#shared/lib/euer'
import { ELSTER_TEST_MARKER, elsterText, euroAmount, isElsterTaxNumber, splitStreet, taxOfficeOf, type UstvaAddress, UstvaError } from './ustva'

// The XML of the two yearly returns as ERiC expects it: the VAT return (data type USt_2026,
// element E50) and the Anlage EÜR (EUER_2026, element E77) with its asset list (AVEUER). The
// element order follows the official schemas in the ERiC documentation, which must not be copied
// into this public repository. E-numbers are the field names of the forms; the comments name the
// line on the paper form.

/** An element: text, or child elements in the order the schema wants. null leaves it out. */
type Content = string | null | Element[]
type Element = [name: string, content: Content]

const escape = (s: string) => s.replace(/&/gu, '&amp;').replace(/</gu, '&lt;').replace(/>/gu, '&gt;')

/** Writes elements indented; empty ones and groups without content are left out. */
function write(elements: Element[], indent: number): string {
  const pad = '    '.repeat(indent)
  return elements.map(([name, content]) => {
    if (content === null) return ''
    if (typeof content === 'string') return `${pad}<${name}>${escape(content)}</${name}>\n`
    const inner = write(content, indent + 1)
    return inner === '' ? '' : `${pad}<${name}>\n${inner}${pad}</${name}>\n`
  }).join('')
}

/** "1234,56": these forms write the comma, unlike the monthly return. */
const amount = (cents: number) => euroAmount(cents).replace('.', ',')

export interface AnnualXmlInput {
  year: number
  elsterTaxNumber: string
  manufacturerId: string
  productName: string
  productVersion: string
  test: boolean
  /** "Art des Betriebs", e.g. "IT-Dienstleistungen". */
  businessType: string
  address: UstvaAddress
}

interface Checked { ownerName: string, company: string, street: string, number: string | null, addition: string | null, fullStreet: string, postcode: string, city: string, phone: string | null, email: string | null, businessType: string }

function check(input: AnnualXmlInput): Checked {
  const a = input.address
  if (!isElsterTaxNumber(input.elsterTaxNumber)) throw new UstvaError('Die Steuernummer ist nicht im 13-stelligen ELSTER-Format.')
  if (!/^\d{5}$/u.test(input.manufacturerId)) throw new UstvaError('Die Hersteller-ID muss fünfstellig sein.')
  if (!/^\d{5}$/u.test(a.postcode)) throw new UstvaError('Die Postleitzahl muss fünfstellig sein.')
  const fullStreet = elsterText(a.street, 'Straße', 60)
  return {
    ownerName: elsterText(a.ownerName ?? '', 'Inhabername', 45), company: elsterText(a.company, 'Firmenname', 50), ...splitStreet(fullStreet), fullStreet,
    postcode: a.postcode, city: elsterText(a.city, 'Ort', 30), phone: a.phone ? elsterText(a.phone, 'Telefon', 20) : null,
    email: a.email ? elsterText(a.email, 'E-Mail', 70) : null, businessType: elsterText(input.businessType, 'Art des Betriebs', 100),
  }
}

/** Transfer header, data header and the form's own closing block (Vorsatz) around the form. */
function envelope(input: AnnualXmlInput, c: Checked, form: { dataType: string, element: string, namespace: string, caseType: string }, content: Element[]): string {
  const supplier = [c.company, c.ownerName, c.phone ?? '', c.email ?? '', c.city, c.postcode, c.fullStreet, 'Deutschland'].join(';').slice(0, 256)
  const closing: Element = ['Vorsatz', [
    ['Unterfallart', form.caseType],
    ['Vorgang', '01'],
    ['StNr', input.elsterTaxNumber],
    ['Zeitraum', String(input.year)],
    ['AbsName', c.ownerName],
    ['AbsStr', c.fullStreet],
    ['AbsPlz', c.postcode],
    ['AbsOrt', c.city],
    ['Copyright', `(c) ${input.year} ${c.company}`],
    ['OrdNrArt', 'S'],
    // 2 = no electronic copy of the tax assessment through this software.
    ['Rueckuebermittlung', [['Bescheid', '2']]],
  ]]
  return '<?xml version="1.0" encoding="UTF-8"?>\n<Elster xmlns="http://www.elster.de/elsterxml/schema/v11">\n'
    + '    <TransferHeader version="11">\n'
    + write([
      ['Verfahren', 'ElsterErklaerung'], ['DatenArt', form.dataType], ['Vorgang', 'send-Auth'], ['Testmerker', input.test ? ELSTER_TEST_MARKER : null],
      ['HerstellerID', input.manufacturerId], ['DatenLieferant', supplier], ['Datei', [['Verschluesselung', 'CMSEncryptedData'], ['Kompression', 'GZIP']]],
    ], 2)
    + '    </TransferHeader>\n    <DatenTeil>\n        <Nutzdatenblock>\n            <NutzdatenHeader version="11">\n'
    + write([['NutzdatenTicket', '1']], 4)
    + `                <Empfaenger id="F">${taxOfficeOf(input.elsterTaxNumber)}</Empfaenger>\n`
    + write([['Hersteller', [['ProduktName', elsterText(input.productName, 'Produktname', 100)], ['ProduktVersion', elsterText(input.productVersion, 'Produktversion', 100)]]]], 4)
    + '            </NutzdatenHeader>\n            <Nutzdaten>\n'
    + `                <${form.element} xmlns="http://finkonsens.de/elster/elstererklaerung/${form.namespace}/v${input.year}" version="${input.year}">\n`
    + write([...content, closing], 5)
    + `                </${form.element}>\n            </Nutzdaten>\n        </Nutzdatenblock>\n    </DatenTeil>\n</Elster>\n`
}

/** The VAT return of a small business: sales without tax (§ 19 UStG) and the § 13b tax. */
export function annualVatXml(input: AnnualXmlInput & { fields: AnnualVatFields, corrected: boolean, businessStartedOn: string | null }): string {
  const c = check(input)
  const f = input.fields
  const eu = f.euEuro !== 0 || f.euTaxCents !== 0
  const other = f.otherEuro !== 0 || f.otherTaxCents !== 0
  const reverseCharge = eu || other
  // Line 19 only when the business did not exist the whole year.
  const start = input.businessStartedOn
  const partOfYear = start !== null && start.startsWith(`${input.year}-`) && start !== `${input.year}-01-01` ? `${start.slice(8, 10)}.${start.slice(5, 7)}-31.12` : null
  const tax = reverseCharge ? amount(f.taxCents) : null
  return envelope(input, c, { dataType: 'USt', element: 'E50', namespace: 'ust/e50', caseType: '50' }, [['USt2A', [
    ['Ber_Erkl', [['E3000601', input.corrected ? '1' : null]]], // line 3
    ['Allg', [
      ['Unternehmen', [
        ['E3000901', c.ownerName], // line 5
        ['E3000902', c.company === c.ownerName ? null : c.company], // line 6
        ['E3001001', c.businessType], // line 7
        ['Adr', [['E3001101', c.street], ['E3001203', c.number], ['E3001204', c.addition], ['E3001206', c.postcode], ['E3001207', c.city]]],
        ['Kontakt', [['E3001202', c.phone], ['E3001301', c.email]]],
      ]],
      ['Dauer_Unt_Eig', [['E3001401', partOfYear]]], // line 19
      // Line 21 (agreed or received payments) stays empty: with line 53 filled, a small business
      // must not answer it (rule USt_2019_30098).
    ]],
    ['Ums_stfrei', [['Tabelle', [['Ohne_VoSt_Abz', [['Ges_Ums', [['E3104701', String(f.revenueEuro)]]]]]]]]], // line 53
    ['Ums_13b', [['Tabelle', [
      ['E3102205', eu ? String(f.euEuro) : null], ['E3102206', eu ? amount(f.euTaxCents) : null], // line 71
      ['E3102503', other ? String(f.otherEuro) : null], ['E3102504', other ? amount(f.otherTaxCents) : null], // line 73
      ['Ums_13b_Sum', [['E3102601', tax]]], // line 74
    ]]]],
    ['Berech_USt', [['Tabelle', [
      ['E3009502', tax], // line 113
      ['E3009801', tax], // line 114
      ['E3010201', tax], // line 117
      ['E3010601', tax], // line 122
      ['Verbl_USt', [['E3011101', amount(f.taxCents)], ['E3011301', amount(f.prepaidCents)]]], // lines 124 and 125
      ['Zahl_Erstatt', [['E3011401', amount(f.finalCents)]]], // line 126
    ]]]],
  ]]])
}

/** Lines the form accepts only without a minus. */
const NEVER_NEGATIVE: EuerLine[] = ['vatRefund', 'privateUse', 'afaIntangible', 'gwg', 'pool', 'bookValue', 'vatPaid', 'mealAllowance', 'homeOffice', 'privateCar', 'withdrawals', 'deposits']

type AssetRow = { asset: Asset, year: AssetYear }

/** "2026-06-01" → "01.06.2026". */
const germanDate = (d: string) => d.split('-').reverse().join('.')

/** One group of the asset list: every asset with its numbers, then the sums. */
function assetGroup(rows: AssetRow[], fields: { name: string, date: string, values: [key: 'cost' | 'start' | 'addition' | 'depreciation' | 'disposal' | 'end', single: string, sum: string][] }): Element[] {
  const value = (r: AssetRow, key: string) => key === 'cost' ? r.asset.costCents : key === 'start' ? r.year.bookStartCents : key === 'addition' ? r.year.additionCents
    : key === 'depreciation' ? r.year.depreciationCents : key === 'disposal' ? r.year.disposalBookCents : r.year.bookEndCents
  if (rows.length === 0) return []
  return [
    ...rows.map((r): Element => ['Einz', [
      [fields.name, elsterText(r.asset.name, `Name der Anlage „${r.asset.name}“`, 150)],
      [fields.date, germanDate(r.asset.acquiredOn)],
      ...fields.values.map(([key, single]): Element => [single, amount(value(r, key))]),
    ]]),
    ['Sum', fields.values.map(([key, , sum]): Element => [sum, amount(rows.reduce((s, r) => s + value(r, key), 0))])],
  ]
}

/**
 * The asset list. Only what is written off over time stands in it: low-value assets (GWG) have
 * their own line in the statement. The ERP does not know whether a thing is office furniture, so
 * all things go to "Andere bewegliche Wirtschaftsgüter".
 */
function assetList(year: number, all: AssetRow[]): { content: Element[], tangible: boolean, intangible: boolean } {
  const listed = all.filter(r => r.asset.method !== 'gwg' && r.asset.method !== 'pool')
  const intangible = listed.filter(r => r.asset.kind === 'intangible')
  const tangible = listed.filter(r => r.asset.kind !== 'intangible')
  const poolOf = (y: number) => all.filter(r => r.asset.method === 'pool' && r.asset.acquiredOn.startsWith(`${y}-`))
  const total = (rows: AssetRow[], pick: (r: AssetRow) => number) => amount(rows.reduce((s, r) => s + pick(r), 0))
  // The pools of the four years before, each as one block: cost, start, written off, end.
  const older = [
    ['Sammelposten_VZm1', 'E6017391', 'E6017392', 'E6017393', 'E6017394'], ['Sammelposten_VZm2', 'E6017395', 'E6017396', 'E6017397', 'E6017398'],
    ['Sammelposten_VZm3', 'E6017400', 'E6017401', 'E6017402', 'E6017403'], ['Sammelposten_VZm4', 'E6017404', 'E6017405', 'E6017406', ''],
  ].map(([name, cost, start, off, end], k): Element => {
    const rows = poolOf(year - 1 - k)
    if (rows.length === 0) return [name!, null]
    return [name!, [[cost!, total(rows, r => r.asset.costCents)], [start!, total(rows, r => r.year.bookStartCents)], [off!, total(rows, r => r.year.depreciationCents)],
      ...(end === '' ? [] : [[end!, total(rows, r => r.year.bookEndCents)] as Element])]]
  })
  const newPool = poolOf(year)
  const pools = all.filter(r => r.asset.method === 'pool')
  const content: Element[] = [
    ['Immaterielle_WG', assetGroup(intangible, { name: 'E6007244', date: 'E6007258', values: [
      ['cost', 'E6007245', 'E6007224'], ['start', 'E6007246', 'E6007225'], ['addition', 'E6007247', 'E6007226'], ['depreciation', 'E6007248', 'E6007227'],
      ['disposal', 'E6007249', 'E6007228'], ['end', 'E6007250', 'E6007229']] })],
    ['Bewegliche_WG', [
      ['Andere', assetGroup(tangible, { name: 'E6007351', date: 'E6007366', values: [
        ['cost', 'E6007352', 'E6007353'], ['start', 'E6007354', 'E6007355'], ['addition', 'E6007356', 'E6007357'], ['depreciation', 'E6007360', 'E6007361'],
        ['disposal', 'E6007362', 'E6007363'], ['end', 'E6007364', 'E6007365']] })],
      ['GesamtSum', [['E6007372', tangible.length > 0 ? total(tangible, r => r.year.depreciationCents) : null]]],
    ]],
    ['Sammelposten_VZ', newPool.length === 0 ? null : [
      ...newPool.map((r): Element => ['Einz', [['E6007381', elsterText(r.asset.name, `Name der Anlage „${r.asset.name}“`, 150)], ['E6007384', amount(r.year.additionCents)],
        ['E6007385', amount(r.year.depreciationCents)], ['E6007386', amount(r.year.bookEndCents)]]]),
      ['Sum', [['E6007393', total(newPool, r => r.year.additionCents)], ['E6007394', total(newPool, r => r.year.depreciationCents)], ['E6007395', total(newPool, r => r.year.bookEndCents)]]],
    ]],
    ...older,
    ['GesamtSum', [['E6017399', pools.length > 0 ? total(pools, r => r.year.depreciationCents) : null]]],
  ]
  return { content, tangible: tangible.length > 0, intangible: intangible.length > 0 }
}

/** The Anlage EÜR of a sole trader who is a small business (§ 19 UStG). */
export function euerXml(input: AnnualXmlInput & { result: EuerResult, assets: AssetRow[] }): string {
  const c = check(input)
  const cents = (key: EuerLine) => input.result.rows.find(r => r.key === key)?.cents ?? 0
  const negative = NEVER_NEGATIVE.find(key => cents(key) < 0)
  if (negative !== undefined) throw new UstvaError(`Zeile ${EUER_LINES[negative].line2026} (${EUER_LINES[negative].label}) darf nicht negativ sein. Bitte die Einträge dort prüfen.`)
  // Empty lines are left out; lines that belong to the asset list appear as soon as the list has the group.
  const value = (key: EuerLine, always = false) => cents(key) === 0 && !always ? null : amount(cents(key))
  const sum = (group: string, field: string, key: EuerLine, always = false): Element => [group, [['Sum', [[field, value(key, always)]]]]]
  const list = assetList(input.year, input.assets)
  const income = amount(input.result.incomeCents)
  const expense = amount(input.result.expenseCents)
  const profit = amount(input.result.profitCents)
  // The company settings hold the owner as "Vorname Nachname"; the form asks for both separately.
  const names = c.ownerName.split(' ')
  return envelope(input, c, { dataType: 'EUER', element: 'E77', namespace: 'euer/e77', caseType: '77' }, [
    ['EUER', [
      ['Allg', [
        ['E6000016', names.at(-1)!], // line 1
        ['E6000011', names.length > 1 ? names.slice(0, -1).join(' ') : null], // line 2
        ['E6000023', c.fullStreet], ['E6000024', c.postcode], ['E6000025', c.city],
        ['E6000026', input.elsterTaxNumber],
        ['E6000017', c.businessType],
        ['E6000602', '120'], // legal form: other sole trader
        ['E6000603', '2'], // kind of income: trade (Gewerbebetrieb)
        ['E6000604', '1'], // owner: the taxpayer
        ['E6000019', '2'], // no land or buildings sold or withdrawn
      ]],
      ['BEin', [
        sum('Kleinunternehmer', 'E6000101', 'revenue', true),
        sum('USt_Erstattet_Verrechnet', 'E6000701', 'vatRefund'),
        sum('Anlagevermoegen', 'E6000801', 'assetSale'),
        sum('Entnahme_Sonst', 'E6001001', 'privateUse'),
        ['GesamtSum', [['E6001201', income]]],
      ]],
      ['BAus', [
        sum('Ware_Rohstoff_Hilfsstoff', 'E6001601', 'goods'),
        sum('Fremdleistung', 'E6001701', 'services'),
        ['AfA', [
          ['E6002001', value('afaIntangible', list.intangible)],
          ['E6002101', value('afaTangible', list.tangible)],
          sum('Wirtschaftsgut_geringwertig', 'E6002301', 'gwg'),
          ['Weitere_Angabe', [['E6003302', value('pool')], ['E6002401', value('bookValue', list.tangible || list.intangible)]]],
        ]],
        ['Raumkosten_u_sonst', [sum('Miete_Pacht', 'E6003201', 'rent')]],
        ['Sonst_unbeschraenkt', [
          sum('Kommunikation', 'E6003901', 'telecom'),
          sum('Auswertstaetigkeit', 'E6004004', 'travel'),
          sum('Fortbildung', 'E6004003', 'training'),
          sum('Rechtsberatung_StB_Buchf', 'E6004801', 'advice'),
          sum('Miete_Leasing_bewegl_WG', 'E6004304', 'leasing'),
          sum('Erhaltungsaufwand', 'E6004313', 'repair'),
          sum('Beitrag_Gebuehr_Abgabe_Versicherung', 'E6004402', 'fees'),
          sum('EDV', 'E6004405', 'it'),
          sum('Arbeitsmittel', 'E6004408', 'supplies'),
          sum('Verpackung_Transport', 'E6004414', 'shipping'),
          sum('Werbung', 'E6004501', 'advertising'),
          sum('USt', 'E6005101', 'vatPaid'),
          sum('Sonst_unbeschr_abziehbar', 'E6004901', 'other'),
        ]],
        ['Beschr_abziehbar', [['Abziehbar', [
          sum('Verpflegung', 'E6005002', 'mealAllowance'),
          ['Tagespauschale_1', [['E6006405', value('homeOffice')]]],
        ]]]],
        ['KFZ_u_Fahrtkosten', [sum('Sonst', 'E6006003', 'transport'), sum('Fahrtkosten_Nutzungseinlage', 'E6006103', 'privateCar')]],
        ['Summe_BAus', [['E6005301', expense]]],
      ]],
      ['Ermittlung_Gewinn', [
        ['Uebertrag', [['E6005501', income], ['E6005601', expense]]], // lines 77 and 78
        ['Korrektur_GuV', [['E6006801', profit]]], // line 93
        ['Stpfl_GuV', [['E6007002', profit], ['E6007202', profit]]], // lines 96 and 98
      ]],
      ['Zus_Angabe_EinzelUntern', [['Entnahme_Einlage', [
        sum('Entnahme', 'E6006601', 'withdrawals', true), // line 107
        sum('Einlage', 'E6006701', 'deposits', true), // line 108
      ]]]],
    ]],
    ['AVEUER', list.content],
  ])
}
