import { XMLParser } from 'fast-xml-parser'
import { unzip } from './unzip'

// Reads the first sheet of an Excel file (.xlsx) as text rows. Revolut's app offers its
// statement as "Excel"; such a file (or a CSV opened and saved in Excel) holds the statement
// either in real columns or as whole CSV lines in column A. Both come back as CSV text, which
// revolutCsv.ts reads. Only cell values are read: no formulas run, no entities are expanded.

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@',
  removeNSPrefix: true,
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: false,
  processEntities: false,
  isArray: name => ['si', 'r', 'row', 'c', 'sheet', 'Relationship'].includes(name),
})

type Node = Record<string, unknown>

const XML_ESCAPES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': '\'' }
const unescape = (v: string) => v.replace(/&(amp|lt|gt|quot|apos);/g, m => XML_ESCAPES[m]!)

/** The text of a <t> element (plain, or with attributes like xml:space). */
function textOf(node: unknown): string {
  if (typeof node === 'string') return unescape(node)
  if (typeof node === 'number') return String(node)
  if (node !== null && typeof node === 'object' && '#text' in node) return textOf((node as Node)['#text'])
  return ''
}

/** A shared string or inline string: one <t>, or rich text runs <r><t>. */
function richText(si: unknown): string {
  if (si === null || typeof si !== 'object') return ''
  const node = si as Node
  if ('t' in node) return textOf(node.t)
  return ((node.r as unknown[] | undefined) ?? []).map(r => textOf((r as Node).t)).join('')
}

/** "C12" → 2 (zero-based column). */
function column(ref: string): number {
  const letters = /^[A-Z]+/.exec(ref)?.[0] ?? 'A'
  return [...letters].reduce((n, l) => n * 26 + l.charCodeAt(0) - 64, 0) - 1
}

/** Whether the ZIP is an Excel workbook. */
export function isXlsx(files: { name: string }[]): boolean {
  return files.some(f => f.name === 'xl/workbook.xml')
}

/** The rows of the first sheet, each a list of cell texts. */
export function xlsxRows(data: Buffer): string[][] {
  const files = unzip(data, 20_000_000)
  const file = (name: string) => files.find(f => f.name === name)?.content.toString('utf8')
  const shared = ((parser.parse(file('xl/sharedStrings.xml') ?? '<sst/>') as Node).sst as Node | undefined)?.si as unknown[] | undefined ?? []
  const strings = shared.map(richText)
  // The first sheet of the workbook; its file is named in the workbook's relationships.
  const workbook = parser.parse(file('xl/workbook.xml') ?? '') as Node
  const firstSheet = (((workbook.workbook as Node | undefined)?.sheets as Node | undefined)?.sheet as Node[] | undefined)?.[0]
  const relId = firstSheet?.['@id'] as string | undefined
  const rels = ((parser.parse(file('xl/_rels/workbook.xml.rels') ?? '<Relationships/>') as Node).Relationships as Node | undefined)?.Relationship as Node[] | undefined ?? []
  const target = rels.find(r => r['@Id'] === relId)?.['@Target'] as string | undefined
  const path = target === undefined ? 'xl/worksheets/sheet1.xml' : target.startsWith('/') ? target.slice(1) : `xl/${target}`
  const sheet = parser.parse(file(path) ?? '') as Node
  const rows = (((sheet.worksheet as Node | undefined)?.sheetData as Node | undefined)?.row as Node[] | undefined) ?? []
  return rows.map((row) => {
    const out: string[] = []
    for (const c of (row.c as Node[] | undefined) ?? []) {
      const type = c['@t']
      const value = textOf(c.v)
      const text = type === 's' ? strings[Number(value)] ?? '' : type === 'inlineStr' ? richText(c.is) : value
      out[column(String(c['@r'] ?? ''))] = text
    }
    return Array.from(out, v => v ?? '')
  })
}

/** The rows as CSV text: a row with one cell is taken as a CSV line already. */
export function xlsxAsCsv(data: Buffer): string {
  const quote = (v: string) => /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v
  return xlsxRows(data).map(r => r.length === 1 ? r[0]! : r.map(quote).join(',')).join('\n')
}
