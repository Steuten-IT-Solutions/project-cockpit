import { accountKind, BankRepository, compactIban } from '../../../lib/erp/bank'

// Upload of a CAMT file (XML, or a ZIP of XML files) as multipart form ("file").
// The business account (the IBAN in the settings) is stored at once, file and all bookings.
// Any other account counts as private and takes two steps: without "assignments" the answer
// lists the bookings that may belong to an incoming invoice and stores nothing; with
// "assignments" (JSON: [{ key, invoiceId }]) the same file is read again and only those
// bookings are stored, assigned to their invoices.
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const erp = useErp(event)
  const parts = await readMultipartFormData(event) ?? []
  const file = parts.find(p => p.name === 'file' && p.filename !== undefined)
  if (file === undefined || file.data.length === 0) refuse('Bitte eine Datei wählen.')
  if (file.data.length > 10_000_000) refuse('Die Datei darf höchstens 10 MB groß sein.')
  const assignmentsPart = parts.find(p => p.name === 'assignments')
  const bank = new BankRepository(erp.pool)
  const settings = await erp.master.settings()
  return erpAction(async () => {
    const { kind, accounts } = accountKind(file.data, settings?.iban ?? null)
    if (kind === 'business') {
      // Own accounts: the business IBAN; own names: the company and its owner (Einlage, Entnahme).
      const own = { ibans: settings?.iban ? [compactIban(settings.iban)] : [], names: [settings?.name, settings?.contactName].filter((v): v is string => !!v) }
      const result = await bank.importBusiness({ name: file.filename ?? 'kontoauszug.xml', data: file.data }, own, erp.now())
      const known = result.known > 0 ? ` ${result.known} waren schon aus einer früheren Datei bekannt.` : ''
      const transfers = result.transfers > 0 ? ` ${result.transfers} davon brauchen keine Rechnung (Umbuchungen zwischen eigenen Konten, Zahlungen ans Finanzamt) und wurden beiseitegelegt.` : ''
      return { kind, stored: true, message: `Geschäftskonto: ${result.added} ${result.added === 1 ? 'Buchung' : 'Buchungen'} eingelesen.${transfers}${known}` }
    }
    if (assignmentsPart === undefined) {
      const preview = await bank.previewPrivate(file.data)
      return { kind, stored: false, accounts, ...preview }
    }
    const assignments = parseAssignments(assignmentsPart.data.toString('utf8'))
    if (assignments === null) refuse('Die Zuordnungen sind ungültig.')
    if (assignments.size === 0) refuse('Bitte mindestens eine Buchung zuordnen.')
    const stored = await bank.importPrivate(file.data, assignments, erp.now())
    return { kind, stored: true, message: `Privatkonto: ${stored} ${stored === 1 ? 'Buchung' : 'Buchungen'} zugeordnet und als privat bezahlt (Einlage) markiert. Alle anderen Umsätze wurden verworfen.` }
  })
})

/** [{ key, invoiceId }] → key → invoice id; null if it is not that shape. */
function parseAssignments(json: string): Map<string, number> | null {
  let value: unknown
  try {
    value = JSON.parse(json)
  }
  catch {
    return null
  }
  if (!Array.isArray(value) || value.length > 1000) return null
  const out = new Map<string, number>()
  for (const item of value) {
    const key = (item as { key?: unknown })?.key
    const invoiceId = (item as { invoiceId?: unknown })?.invoiceId
    if (typeof key !== 'string' || !/^[0-9a-f]{64}$/.test(key) || typeof invoiceId !== 'number' || !Number.isSafeInteger(invoiceId) || invoiceId <= 0 || out.has(key)) return null
    out.set(key, invoiceId)
  }
  return out
}
