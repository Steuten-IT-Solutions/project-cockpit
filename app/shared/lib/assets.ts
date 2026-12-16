import { parseAmount } from './costs'
import { cleanText, isoDate, parsePercent } from './erp'

// Fixed assets (Anlagenverzeichnis) and their depreciation (Abschreibung, AfA). Pure, so it is
// unit tested and the page can show the same numbers the server computes. All amounts are in
// cents; months are counted as whole calendar months. German UI text.
//
// The rules, in plain words:
// - Up to 250 € net a purchase is simply an expense; it needs no asset (§ 6 Abs. 2 EStG).
// - Up to 800 € net it may be written off at once as a GWG (geringwertiges Wirtschaftsgut).
// - Over 250 and up to 1.000 € net it may instead go into a pool (Sammelposten, § 6 Abs. 2a),
//   written off by a fifth a year for five years, whatever happens to it. If one asset of a
//   year goes into the pool, all of that year's assets in that range must (§ 6 Abs. 2a Satz 5).
// - Computer hardware and software may be written off over one year (BMF 22.02.2022), and the
//   tax office accepts the full amount in the year of acquisition (Rz. 1.4).
// - Everything else is written off evenly over its useful life, by month (§ 7 Abs. 1 Satz 4),
//   or, if bought from 07/2025 to 12/2027, declining: at most three times the linear rate
//   and 30 % of what is left each year (§ 7 Abs. 2), switching to linear once that is more.
// - The limits are measured without VAT even when it cannot be deducted (R 9b Abs. 2 EStR),
//   but a small business writes off the cost with VAT (§ 9b Abs. 1 EStG).

export type AssetKind = 'tangible' | 'intangible'
export type AssetOrigin = 'purchase' | 'contribution'
export type AssetMethod = 'gwg' | 'pool' | 'digital' | 'linear' | 'declining'
export type DisposalKind = 'sold' | 'scrapped' | 'withdrawn'

export const ASSET_KINDS: Record<AssetKind, string> = { tangible: 'Gegenstand (z. B. Laptop, Monitor)', intangible: 'Software oder Recht' }
export const ASSET_ORIGINS: Record<AssetOrigin, string> = { purchase: 'Gekauft', contribution: 'Aus Privatbesitz eingelegt' }
export const ASSET_METHODS: Record<AssetMethod, string> = {
  gwg: 'Sofort (GWG bis 800 € netto)',
  pool: 'Sammelposten (5 Jahre, 250–1.000 € netto)',
  digital: 'Computer/Software: 1 Jahr',
  linear: 'Linear über die Nutzungsdauer',
  declining: 'Degressiv (max. 30 %)',
}
export const DISPOSAL_KINDS: Record<DisposalKind, string> = { sold: 'Verkauft', scrapped: 'Entsorgt / kaputt', withdrawn: 'Ins Privatvermögen entnommen' }

/** Up to this net amount a purchase is an expense; no asset needed. */
export const IMMEDIATE_LIMIT = 25_000
/** GWG: at most this net amount. */
export const GWG_LIMIT = 80_000
/** Pool (Sammelposten): over IMMEDIATE_LIMIT and at most this net amount. */
export const POOL_LIMIT = 100_000
/** Declining depreciation (Investitionssofortprogramm, BGBl. I 2025 Nr. 161): acquired in this range. */
export const DECLINING_FROM = '2025-07-01'
export const DECLINING_TO = '2027-12-31'
/** At most 30 % a year, in basis points. */
export const DECLINING_MAX_BP = 3000
/** More than 90 % private use: the thing belongs to the private property, not the business (R 4.2 Abs. 1 EStR). */
export const PRIVATE_SHARE_MAX_BP = 9000

export interface Asset {
  id: number
  name: string
  kind: AssetKind
  origin: AssetOrigin
  incomingInvoiceId: number | null
  acquiredOn: string
  costCents: number
  netCents: number
  method: AssetMethod
  usefulLifeMonths: number | null
  privateShareBp: number
  disposedOn: string | null
  disposalKind: DisposalKind | null
  proceedsCents: number | null
  note: string | null
}

export type AssetInput = Omit<Asset, 'id'>

/** What happens to one asset in one year (for the EÜR and the Anlagenverzeichnis, AVEÜR). */
export interface AssetYear {
  year: number
  /** Book value on 1 January (0 in the year of acquisition). */
  bookStartCents: number
  /** The acquisition cost, in the year of acquisition. */
  additionCents: number
  /** Written off this year (AfA, GWG or the pool's fifth). */
  depreciationCents: number
  /** Book value left when it was disposed of this year: an expense in the EÜR. */
  disposalBookCents: number
  /** What it brought when disposed of this year (sale price or value when withdrawn). */
  proceedsCents: number
  /** Private share of this year's depreciation: a private withdrawal (Nutzungsentnahme). */
  privateUseCents: number
  /** Book value on 31 December. */
  bookEndCents: number
}

/** Months since year 0, e.g. '2026-06-15' → 2026 * 12 + 5. */
function monthIndex(date: string): number {
  return Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1
}

/** The yearly rate of the declining method in basis points: three times linear, at most 30 %. */
export function decliningRateBp(usefulLifeMonths: number): number {
  return Math.min(DECLINING_MAX_BP, Math.floor(3 * 12 * 10_000 / usefulLifeMonths))
}

/**
 * Depreciation of each year from the year of acquisition until nothing is left (or the asset
 * was disposed of). Disposal ends the depreciation with the month of disposal; the book value
 * left is then an expense. The pool is not touched by a disposal (§ 6 Abs. 2a Satz 3).
 */
export function depreciationSchedule(asset: Pick<Asset, 'acquiredOn' | 'costCents' | 'method' | 'usefulLifeMonths' | 'privateShareBp' | 'disposedOn' | 'proceedsCents'>): AssetYear[] {
  const firstYear = Number(asset.acquiredOn.slice(0, 4))
  const startMonth = monthIndex(asset.acquiredOn)
  const disposedYear = asset.disposedOn === null ? null : Number(asset.disposedOn.slice(0, 4))
  const disposedMonth = asset.disposedOn === null ? null : monthIndex(asset.disposedOn)
  const life = asset.usefulLifeMonths ?? 12
  const cost = asset.costCents
  const out: AssetYear[] = []
  let book = cost
  // Months already written off (linear and declining), for the remaining life.
  let used = 0
  for (let year = firstYear; ; year++) {
    const start = year === firstYear ? 0 : book
    let depreciation: number
    if (asset.method === 'gwg' || asset.method === 'digital') {
      depreciation = year === firstYear ? cost : 0
    }
    else if (asset.method === 'pool') {
      const k = year - firstYear
      depreciation = k < 5 ? Math.round(cost * (k + 1) / 5) - Math.round(cost * k / 5) : 0
    }
    else {
      // Months of this year in use: from the month of acquisition (in the first year) to the
      // month of disposal (in the year of disposal), and never past the useful life.
      const from = Math.max(startMonth, year * 12)
      const to = Math.min(year * 12 + 11, disposedMonth ?? Number.POSITIVE_INFINITY, startMonth + life - 1)
      const months = Math.max(0, to - from + 1)
      if (asset.method === 'linear') {
        // Exact to the cent over the whole life: what is written off up to the end of the year
        // minus what was up to the year before.
        depreciation = Math.round(cost * (used + months) / life) - Math.round(cost * used / life)
      }
      else {
        const remaining = life - used
        const declining = Math.round(book * decliningRateBp(life) * months / 10_000 / 12)
        const linear = remaining <= months ? book : Math.round(book * months / remaining)
        depreciation = Math.max(declining, linear)
      }
      used += months
    }
    depreciation = Math.min(depreciation, book)
    book -= depreciation
    const disposedNow = disposedYear === year
    // The pool keeps its value after a disposal; everything else leaves the books with it.
    const disposalBook = disposedNow && asset.method !== 'pool' ? book : 0
    if (disposalBook > 0) book = 0
    out.push({
      year,
      bookStartCents: start,
      additionCents: year === firstYear ? cost : 0,
      depreciationCents: depreciation,
      disposalBookCents: disposalBook,
      proceedsCents: disposedNow ? asset.proceedsCents ?? 0 : 0,
      privateUseCents: Math.round(depreciation * asset.privateShareBp / 10_000),
      bookEndCents: book,
    })
    const ended = disposedYear !== null && year >= disposedYear && asset.method !== 'pool'
    if (ended || (book === 0 && (disposedYear === null || year >= disposedYear))) break
    // Guard against a loop on bad data: no asset lasts 100 years in this module.
    if (year > firstYear + 100) break
  }
  return out
}

/** The year of the schedule, or null if the asset does not exist in that year (yet or any more). */
export function assetYear(asset: Parameters<typeof depreciationSchedule>[0], year: number): AssetYear | null {
  return depreciationSchedule(asset).find(y => y.year === year) ?? null
}

/** The method the ERP suggests for a purchase; null if it is simply an expense (up to 250 € net). */
export function suggestMethod(netCents: number, category: string | null, poolYear: boolean): AssetMethod | null {
  if (netCents <= IMMEDIATE_LIMIT) return null
  if (poolYear && netCents <= POOL_LIMIT) return 'pool'
  if (netCents <= GWG_LIMIT) return 'gwg'
  if (category === 'hardware' || category === 'software') return 'digital'
  return 'linear'
}

/**
 * Checks across one year's acquisitions: the pool choice holds for every asset of the year in
 * its range (§ 6 Abs. 2a Satz 5). German messages.
 */
export function yearWarnings(assets: Pick<Asset, 'name' | 'acquiredOn' | 'netCents' | 'method'>[], year: number): string[] {
  const ofYear = assets.filter(a => Number(a.acquiredOn.slice(0, 4)) === year)
  if (!ofYear.some(a => a.method === 'pool')) return []
  return ofYear
    .filter(a => a.method !== 'pool' && a.netCents > IMMEDIATE_LIMIT && a.netCents <= POOL_LIMIT)
    .map(a => `${a.name}: In ${year} nutzt du den Sammelposten. Dann gehören alle Anschaffungen von über 250 bis 1.000 € netto dieses Jahres hinein (§ 6 Abs. 2a Satz 5 EStG).`)
}

const oneOf = <T extends string>(value: unknown, allowed: Record<T, string>): T | null =>
  typeof value === 'string' && Object.hasOwn(allowed, value) ? value as T : null

/** Reads and checks the form of an asset; the asset or a German message. */
export function assetFromForm(form: Record<string, unknown>): AssetInput | string {
  const name = cleanText(form.name, 150)
  if (name === null) return 'Bitte eine Bezeichnung eingeben.'
  const kind = oneOf(form.kind, ASSET_KINDS)
  if (kind === null) return 'Bitte die Art wählen.'
  const origin = oneOf(form.origin, ASSET_ORIGINS)
  if (origin === null) return 'Bitte angeben, ob gekauft oder eingelegt.'
  const acquiredOn = isoDate(form.acquiredOn)
  if (acquiredOn === null) return 'Bitte das Anschaffungsdatum eingeben.'
  const costCents = typeof form.cost === 'string' ? parseAmount(form.cost) : null
  if (costCents === null || costCents <= 0) return 'Bitte die Anschaffungskosten als Betrag eingeben, z. B. 1.299,00.'
  const netCents = typeof form.net === 'string' ? parseAmount(form.net) : null
  if (netCents === null || netCents <= 0) return 'Bitte den Nettobetrag eingeben, z. B. 1.091,60.'
  if (netCents > costCents) return 'Der Nettobetrag kann nicht höher sein als die Anschaffungskosten.'
  const method = oneOf(form.method, ASSET_METHODS)
  if (method === null) return 'Bitte die Abschreibung wählen.'
  if (netCents <= IMMEDIATE_LIMIT && method !== 'gwg') return 'Bis 250 € netto ist das einfach eine Ausgabe. Wenn du es trotzdem hier führen willst, wähle „Sofort“.'
  if (method === 'gwg' && netCents > GWG_LIMIT) return 'Sofort abschreiben (GWG) geht nur bis 800 € netto.'
  if (method === 'pool' && netCents > POOL_LIMIT) return 'In den Sammelposten gehören nur Anschaffungen bis 1.000 € netto.'
  let usefulLifeMonths: number | null = null
  if (method === 'linear' || method === 'declining') {
    const years = typeof form.usefulLife === 'string' ? Number(form.usefulLife.trim().replace(',', '.')) : Number.NaN
    if (!Number.isFinite(years) || years <= 0 || years > 50 || !Number.isInteger(years * 12)) return 'Bitte die Nutzungsdauer in Jahren eingeben, z. B. 3 oder 13 (laut AfA-Tabelle).'
    usefulLifeMonths = Math.round(years * 12)
  }
  if (method === 'declining') {
    if (kind !== 'tangible') return 'Degressiv abschreiben geht nur bei Gegenständen (beweglichen Wirtschaftsgütern).'
    if (acquiredOn < DECLINING_FROM || acquiredOn > DECLINING_TO) return 'Degressiv abschreiben geht nur bei Anschaffung vom 01.07.2025 bis 31.12.2027.'
  }
  const privateShareBp = parsePercent(typeof form.privateShare === 'string' ? form.privateShare : '')
  if (privateShareBp === null) return 'Bitte den privaten Anteil in Prozent eingeben, z. B. 20.'
  if (privateShareBp > PRIVATE_SHARE_MAX_BP) return 'Bei mehr als 90 % privater Nutzung gehört es nicht ins Betriebsvermögen und wird nicht abgeschrieben.'
  let disposedOn: string | null = null
  let disposalKind: DisposalKind | null = null
  let proceedsCents: number | null = null
  if (typeof form.disposedOn === 'string' && form.disposedOn !== '') {
    disposedOn = isoDate(form.disposedOn)
    if (disposedOn === null) return 'Bitte ein gültiges Datum für den Abgang eingeben.'
    if (disposedOn < acquiredOn) return 'Der Abgang kann nicht vor der Anschaffung liegen.'
    disposalKind = oneOf(form.disposalKind, DISPOSAL_KINDS)
    if (disposalKind === null) return 'Bitte angeben, wie es weggegangen ist.'
    const text = typeof form.proceeds === 'string' ? form.proceeds.trim() : ''
    proceedsCents = text === '' ? 0 : parseAmount(text)
    if (proceedsCents === null) return 'Bitte den Erlös als Betrag eingeben (0, wenn es nichts gebracht hat).'
    if (disposalKind === 'withdrawn' && proceedsCents === 0) return 'Bei einer Entnahme bitte den Wert eintragen, den es dann noch hatte (Teilwert).'
  }
  const incoming = form.incomingInvoiceId
  const incomingInvoiceId = incoming === null || incoming === undefined || incoming === '' ? null : Number(incoming)
  if (incomingInvoiceId !== null && (!Number.isInteger(incomingInvoiceId) || incomingInvoiceId <= 0)) return 'Unbekannte Eingangsrechnung.'
  if (origin === 'contribution' && incomingInvoiceId !== null) return 'Eine Einlage aus Privatbesitz hat keine Eingangsrechnung der Firma.'
  return {
    name, kind, origin, incomingInvoiceId, acquiredOn, costCents, netCents, method, usefulLifeMonths, privateShareBp,
    disposedOn, disposalKind, proceedsCents, note: cleanText(form.note, 500, true),
  }
}

/** Sums of a year over all assets, by what the EÜR asks for. */
export interface DepreciationTotals {
  /** AfA on tangible assets (linear, declining, one-year computer hardware). */
  tangibleCents: number
  /** AfA on intangible assets (software, rights). */
  intangibleCents: number
  /** GWG written off at once. */
  gwgCents: number
  /** The pool's fifths (Auflösung Sammelposten). */
  poolCents: number
  /** Book values left at disposal. */
  disposalBookCents: number
  /** Proceeds of sales and the value of withdrawals. */
  proceedsCents: number
  /** Private use of assets (Nutzungsentnahme). */
  privateUseCents: number
  /** Book values on 31 December. */
  bookEndCents: number
}

export function depreciationTotals(rows: { asset: Pick<Asset, 'kind' | 'method'>, year: AssetYear }[]): DepreciationTotals {
  const t: DepreciationTotals = { tangibleCents: 0, intangibleCents: 0, gwgCents: 0, poolCents: 0, disposalBookCents: 0, proceedsCents: 0, privateUseCents: 0, bookEndCents: 0 }
  for (const { asset, year } of rows) {
    if (asset.method === 'gwg') t.gwgCents += year.depreciationCents
    else if (asset.method === 'pool') t.poolCents += year.depreciationCents
    else if (asset.kind === 'intangible') t.intangibleCents += year.depreciationCents
    else t.tangibleCents += year.depreciationCents
    t.disposalBookCents += year.disposalBookCents
    t.proceedsCents += year.proceedsCents
    t.privateUseCents += year.privateUseCents
    t.bookEndCents += year.bookEndCents
  }
  return t
}

/** The form of an asset as the pages edit it: text fields, as sent to the server. */
export interface AssetForm {
  name: string
  kind: AssetKind
  origin: AssetOrigin
  incomingInvoiceId: string
  acquiredOn: string
  cost: string
  net: string
  method: AssetMethod
  usefulLife: string
  privateShare: string
  disposedOn: string
  disposalKind: DisposalKind | ''
  proceeds: string
  note: string
}

const amountText = (cents: number) => (cents / 100).toFixed(2).replace('.', ',')

export function emptyAssetForm(): AssetForm {
  return {
    name: '', kind: 'tangible', origin: 'purchase', incomingInvoiceId: '', acquiredOn: '', cost: '', net: '', method: 'gwg', usefulLife: '',
    privateShare: '', disposedOn: '', disposalKind: '', proceeds: '', note: '',
  }
}

export function assetToForm(a: Asset): AssetForm {
  return {
    name: a.name, kind: a.kind, origin: a.origin, incomingInvoiceId: a.incomingInvoiceId === null ? '' : String(a.incomingInvoiceId), acquiredOn: a.acquiredOn,
    cost: amountText(a.costCents), net: amountText(a.netCents), method: a.method,
    usefulLife: a.usefulLifeMonths === null ? '' : String(a.usefulLifeMonths / 12).replace('.', ','),
    privateShare: a.privateShareBp === 0 ? '' : String(a.privateShareBp / 100).replace('.', ','),
    disposedOn: a.disposedOn ?? '', disposalKind: a.disposalKind ?? '', proceeds: a.proceedsCents === null ? '' : amountText(a.proceedsCents), note: a.note ?? '',
  }
}

/**
 * A new asset from an incoming invoice: its amounts, the invoice date as the day of
 * acquisition (change it if delivery was later) and the suggested method. A small business
 * writes off the gross amount, others the net amount.
 */
export function formFromInvoice(invoice: { id: number, supplierName: string, number: string, issueDate: string, netCents: number, grossCents: number, category: string, suggestion: AssetMethod | null }, smallBusiness: boolean): AssetForm {
  return {
    ...emptyAssetForm(),
    name: `${invoice.supplierName} ${invoice.number}`.slice(0, 150),
    kind: invoice.category === 'software' ? 'intangible' : 'tangible',
    incomingInvoiceId: String(invoice.id),
    acquiredOn: invoice.issueDate,
    cost: amountText(smallBusiness ? invoice.grossCents : invoice.netCents),
    net: amountText(invoice.netCents),
    method: invoice.suggestion ?? 'gwg',
  }
}
