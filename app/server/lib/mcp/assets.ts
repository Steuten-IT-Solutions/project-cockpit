import { ASSET_KINDS, ASSET_METHODS, ASSET_ORIGINS, assetFromForm } from '#shared/lib/assets'
import { AssetRepository, yearDepreciation } from '../erp/assets'
import type { ErpWriter } from './drafts'
import { withEuro } from './shape'
import { objectSchema, type ToolDef, ToolInputError } from './tools'

// The fixed assets (page "Anlagen", shared/lib/assets.ts) for Claude: read the register of a
// year and add an asset. Both need the role Super, like the page. Adding only creates a new
// record (scope erp:draft); changing, disposing of and deleting assets stay in the browser.

type AssetTool = ToolDef<ErpWriter>

/** Amounts as the form takes them: German text with a comma. */
const amount = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value.toFixed(2).replace('.', ',') : value)
const labels = (map: Record<string, string>) => Object.entries(map).map(([k, v]) => `${k} = ${v}`).join(', ')

const listAssets: AssetTool = {
  name: 'list_assets',
  title: 'Anlagenverzeichnis',
  description: 'Anlagenverzeichnis eines Jahres: jedes Anlagegut mit Abschreibung (AfA), Buchwerten und Abgang, die Summen für die EÜR '
    + '(AfA beweglich/immateriell, GWG, Sammelposten, Restbuchwert Abgänge, Erlöse, Privatnutzung) und welche Eingangsrechnungen als Anlage erfasst sind '
    + '(die zählen in der EÜR nicht noch einmal als Ausgabe). Dazu die Eingangsrechnungen über 250 € netto, die noch nicht erfasst sind.',
  area: 'super',
  inputSchema: objectSchema({ year: { type: 'integer', minimum: 2000, maximum: 2100, description: 'Jahr, Standard: laufendes Jahr.' } }),
  run: async (args, { services }) => {
    const year = args.int('year', { min: 2000, max: 2100 }) ?? Number(services.today().slice(0, 4))
    const smallBusiness = (await services.master.settings())?.smallBusiness ?? true
    const depreciation = await yearDepreciation(services.pool, year)
    return withEuro({
      year,
      assets: depreciation.assets.map(({ asset, year: y }) => ({ ...asset, methodLabel: ASSET_METHODS[asset.method], page: `/erp/asset?id=${asset.id}`, thisYear: y })),
      totals: depreciation.totals,
      capitalized: depreciation.capitalized,
      warnings: depreciation.warnings,
      candidates: await new AssetRepository(services.pool).candidates(year, smallBusiness),
    })
  },
}

const createAsset: AssetTool = {
  name: 'create_asset',
  title: 'Anlagegut anlegen',
  description: 'Nimmt ein Anlagegut ins Anlagenverzeichnis auf: gekauft mit einer Eingangsrechnung (incomingInvoiceId) oder aus Privatbesitz eingelegt (origin contribution, '
    + 'cost = Einlagewert nach § 6 Abs. 1 Nr. 5 EStG). Bis 250 € netto ist etwas normale Ausgabe und gehört nicht hierher (außer als GWG). Vorher mit list_assets prüfen, '
    + 'ob es schon erfasst ist, und dem Benutzer die Werte zeigen. Ändern, Abgang und Löschen gehen nur im Cockpit.',
  area: 'super',
  writes: true,
  inputSchema: objectSchema({
    name: { type: 'string', maxLength: 150, description: 'Bezeichnung, z. B. "Laptop Lenovo ThinkPad T14".' },
    kind: { type: 'string', enum: Object.keys(ASSET_KINDS), description: `Art: ${labels(ASSET_KINDS)}.` },
    origin: { type: 'string', enum: Object.keys(ASSET_ORIGINS), description: `Herkunft: ${labels(ASSET_ORIGINS)}.` },
    incomingInvoiceId: { type: 'integer', minimum: 1, description: 'Optional, nur bei purchase: Eingangsrechnung (id aus list_incoming_invoices oder list_assets.candidates).' },
    acquiredOn: { type: 'string', format: 'date', description: 'Tag der Anschaffung (Lieferung) bzw. der Einlage, JJJJ-MM-TT.' },
    cost: { type: 'number', exclusiveMinimum: 0, description: 'Anschaffungskosten in Euro (Kleinunternehmer: brutto) bzw. Einlagewert.' },
    net: { type: 'number', exclusiveMinimum: 0, description: 'Davon netto in Euro (ohne Umsatzsteuer); entscheidet über die Grenzen 250/800/1.000 €. Bei Einlagen meist gleich cost.' },
    method: { type: 'string', enum: Object.keys(ASSET_METHODS), description: `Abschreibung: ${labels(ASSET_METHODS)}.` },
    usefulLifeYears: { type: 'number', exclusiveMinimum: 0, maximum: 50, description: 'Nur bei linear und declining: Nutzungsdauer in Jahren laut AfA-Tabelle.' },
    privateSharePercent: { type: 'number', minimum: 0, maximum: 90, description: 'Optional: privater Nutzungsanteil in Prozent.' },
    note: { type: 'string', maxLength: 500, description: 'Optional: Notiz, z. B. wie der Einlagewert berechnet wurde.' },
  }, ['name', 'kind', 'origin', 'acquiredOn', 'cost', 'net', 'method']),
  run: async (args, { services }) => {
    const body = args.all()
    const input = assetFromForm({
      ...body,
      cost: amount(body.cost),
      net: amount(body.net),
      usefulLife: body.usefulLifeYears === undefined ? '' : String(body.usefulLifeYears).replace('.', ','),
      privateShare: body.privateSharePercent === undefined ? '' : String(body.privateSharePercent).replace('.', ','),
      incomingInvoiceId: body.incomingInvoiceId ?? '',
      disposedOn: '',
    })
    if (typeof input === 'string') throw new ToolInputError(input)
    const repository = new AssetRepository(services.pool)
    const problem = await repository.invoiceProblem(input, null)
    if (problem !== null) throw new ToolInputError(problem)
    const id = await repository.create(input, services.now())
    return withEuro({
      created: 'asset', id, name: input.name, costCents: input.costCents, method: ASSET_METHODS[input.method],
      page: `/erp/asset?id=${id}`, message: 'Ins Anlagenverzeichnis aufgenommen. Bitte im Cockpit prüfen.',
    })
  },
}

export const ASSET_TOOLS: AssetTool[] = [listAssets, createAsset]
