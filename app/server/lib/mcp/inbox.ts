import { VAT_PAYMENT_ACCOUNTS } from '#shared/lib/vat'
import { DropError, dropFile, MAX_DROP_BYTES } from '../erp/drop'
import { InvoiceError } from '../erp/invoices'
import { MailFileRepository } from '../erp/mailbox'
import type { ErpWriter } from './drafts'
import { objectSchema, type ToolDef, ToolInputError } from './tools'

// The Ablage for Claude (server/lib/erp/drop.ts): create_upload_link lets a program on Claude's side
// send a file (server/routes/mcp/upload.post.ts), drop_file takes a small one as text; both hand it to
// the ERP exactly like the page "Ablage" does. list_waiting_files shows what still
// waits to be entered under "Eingangsrechnungen" (from the mailbox, the Ablage or the phone).
// get_document (kind waiting_file) reads such a file, record_incoming_invoice (purchasing.ts) enters it.

type InboxTool = ToolDef<ErpWriter>

export const listWaitingFiles: InboxTool = {
  name: 'list_waiting_files',
  title: 'Wartende Belege auflisten',
  description: 'Dateien, die unter Eingangsrechnungen noch auf das Erfassen warten: Anhänge aus dem Postfach, Belege aus der Ablage und offline am Handy erfasste. '
    + 'Mit Absender, Betreff, Eingangsdatum und einem Hinweis, falls das Erfassen schon einmal scheiterte. Den Inhalt liest get_document mit kind waiting_file; erfasst werden sie mit record_incoming_invoice oder im Cockpit.',
  area: 'purchasing',
  inputSchema: objectSchema({}),
  run: async (_args, { services }) => {
    const files = await new MailFileRepository(services.pool).waiting()
    return { count: files.length, files: files.map(f => ({ ...f, page: `/erp/incoming?erfassen=${f.id}` })) }
  },
}

export const createUploadLink: InboxTool = {
  name: 'create_upload_link',
  title: 'Datei hochladen (Einmal-Link)',
  description: 'Der normale Weg, eine Datei (z. B. eine Rechnung als PDF) ins ERP zu bringen, wenn du Befehle ausführen kannst: liefert eine Adresse und einen Einmal-Schlüssel, mit denen curl die Datei direkt sendet, ohne dass du ihren Inhalt als Text schreibst. '
    + 'Gilt 15 Minuten für genau eine Datei bis 7,5 MB; je Datei einen eigenen Link holen. Danach verarbeitet das ERP sie wie die Seite „Ablage“ (siehe drop_file): Die Antwort von curl nennt bei einem Beleg waitingFileId, damit erfasst ihn record_incoming_invoice; eine E-Rechnung ist sofort erfasst. '
    + 'Stecken mehrere Rechnungen in einer PDF, trenne sie vorher in einzelne Dateien. Bei next = vat-account den Benutzer nach dem Konto fragen und mit neuem Link und -F "paidFrom=business" oder "paidFrom=private" noch einmal senden. '
    + 'Vorher dem Benutzer sagen, welche Datei du hochlädst. Den Schlüssel nicht im Chat zeigen.',
  area: 'purchasing',
  writes: true,
  inputSchema: objectSchema({}),
  run: async (_args, { uploadLink }) => {
    if (uploadLink === undefined) throw new Error('no upload link on this connection')
    const { url, token, expiresAt } = await uploadLink()
    return {
      url, method: 'POST', header: `Authorization: Bearer ${token}`, field: 'file', expiresAt, maxBytes: MAX_DROP_BYTES,
      command: `curl -sS -H "Authorization: Bearer ${token}" -F "file=@PFAD_ZUR_DATEI" ${url}`,
    }
  },
}

export const dropFileTool: InboxTool = {
  name: 'drop_file',
  title: 'Datei in die Ablage legen',
  description: 'Nur für kleine Dateien (wenige KB) oder wenn du keine Befehle ausführen kannst; sonst create_upload_link nehmen. Legt eine Datei in die Ablage des ERP, wie auf der Seite „Ablage“: Das ERP erkennt sie am Inhalt und verarbeitet sie. '
    + 'E-Rechnung (ZUGFeRD oder XRechnung, CII und UBL) → sofort als Eingangsrechnung erfasst; andere Rechnung/Beleg (PDF, Foto) → wartet unter Eingangsrechnungen auf das Erfassen (waitingFileId für record_incoming_invoice); '
    + 'Kontoauszug des Geschäftskontos (CAMT, Revolut CSV/Excel) → eingelesen (Rolle Super); Überweisungsbestätigung ans Finanzamt („… Umsatzsteuer MM/JJJJ“) → als Zahlung vermerkt (Rolle Super). '
    + 'Antwortet mit next = vat-account, wenn das Konto unklar ist: dann den Benutzer fragen und mit paidFrom erneut aufrufen. Auszüge eines Privatkontos werden nicht gespeichert, die Zuordnung geht nur im Cockpit. '
    + 'Vorher dem Benutzer sagen, welche Datei du ablegst.',
  area: 'purchasing',
  writes: true,
  inputSchema: objectSchema({
    name: { type: 'string', maxLength: 190, description: 'Dateiname mit Endung, z. B. "rechnung-2026-12.pdf".' },
    contentBase64: { type: 'string', description: `Inhalt der Datei als Base64, höchstens 7,5 MB.` },
    paidFrom: { type: 'string', enum: Object.keys(VAT_PAYMENT_ACCOUNTS), description: 'Nur bei einer Überweisung ans Finanzamt, wenn nach dem Konto gefragt wurde: business = Geschäftskonto, private = Privatkonto (Einlage).' },
  }, ['name', 'contentBase64']),
  run: async (args, { services, user }) => {
    const base64 = args.requiredString('contentBase64').replace(/\s+/g, '')
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(base64) || base64.length % 4 !== 0) throw new ToolInputError('contentBase64 ist kein gültiges Base64.')
    if (base64.length > Math.ceil(MAX_DROP_BYTES / 3) * 4) throw new ToolInputError(`Die Datei darf höchstens 7,5 MB groß sein.`)
    const data = Buffer.from(base64, 'base64')
    try {
      return { ...await dropFile(services, user.roles, user.id, { name: args.requiredString('name'), data, paidFrom: args.oneOf('paidFrom', ['business', 'private'] as const) ?? undefined }) }
    }
    catch (e) {
      if (e instanceof DropError || e instanceof InvoiceError) throw new ToolInputError(e.message)
      throw e
    }
  },
}

export const INBOX_TOOLS: InboxTool[] = [listWaitingFiles, createUploadLink, dropFileTool]
