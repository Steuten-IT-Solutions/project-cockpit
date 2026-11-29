import { MailFileRepository } from '../../../lib/erp/mailbox'
import { offlineMessage, offlineReceipt } from '../../../lib/erp/offline'

// A receipt captured on the phone without a network (public/offline.html), sent by the app
// once it is online and logged in again (app/components/OfflineSync.vue). Multipart form:
// "file", optional "note" and "capturedAt" (ISO time on the phone). The file then waits on
// the page "Eingangsrechnungen" like a mailbox attachment; an e-invoice PDF is entered at once.
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const erp = useErp(event)
  const parts = await readMultipartFormData(event) ?? []
  const file = parts.find(p => p.name === 'file' && p.filename !== undefined)
  if (file === undefined) refuse('Bitte eine Datei wählen.')
  const text = (name: string) => parts.find(p => p.name === name && p.filename === undefined)?.data.toString('utf8')
  const receipt = offlineReceipt({ name: file.filename, data: file.data, note: text('note'), capturedAt: text('capturedAt') }, new Date())
  if (typeof receipt === 'string') refuse(receipt)
  const result = await erpAction(() => new MailFileRepository(erp.pool).take(receipt.mail, receipt.file, erp.engine, erp.now()))
  return { result, message: offlineMessage(result) }
})
