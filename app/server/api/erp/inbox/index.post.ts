import { parseRoles } from '#shared/lib/access'
import { DropError, dropFile } from '../../../lib/erp/drop'

// The Ablage (pages/erp/inbox.vue): one file per request as multipart form ("file"), recognized
// and processed in server/lib/erp/drop.ts. "paidFrom" (business or private) answers the question
// for a transfer confirmation to the tax office whose account the file does not name.
// The route belongs to Einkauf; bank statements and tax payments check for super in dropFile.
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const erp = useErp(event)
  const parts = await readMultipartFormData(event) ?? []
  const file = parts.find(p => p.name === 'file' && p.filename !== undefined)
  if (file === undefined || file.data.length === 0) refuse('Bitte eine Datei wählen.')
  const paidFrom = parts.find(p => p.name === 'paidFrom' && p.filename === undefined)?.data.toString('utf8')
  try {
    return await erpAction(() => dropFile(erp, parseRoles(user.roles), user.id, { name: file.filename ?? '', data: file.data, paidFrom }))
  }
  catch (e) {
    if (e instanceof DropError) refuse(e.message)
    throw e
  }
})
