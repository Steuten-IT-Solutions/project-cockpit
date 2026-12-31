import { parseRoles } from '#shared/lib/access'
import { DropError, dropFile } from '../../lib/erp/drop'
import { InvoiceError } from '../../lib/erp/invoices'
import { bearerToken, hasScope, SCOPE_DRAFT } from '../../lib/mcp/oauth'

// POST /mcp/upload: takes one file from Claude as a multipart form ("file"), so that a program on
// Claude's side (curl) sends the bytes. As an argument of a tool (drop_file) the model would have to
// write out the whole file as base64, which does not work for a normal PDF.
// The proof is the one-time token of the tool create_upload_link, sent as "Authorization: Bearer"
// and not in the address, so it does not end up in the web server's log. Like /mcp there is no
// cookie and no CSRF token. The file then takes the same way as on the page "Ablage".
export default defineEventHandler(async (event) => {
  const store = useOAuth(event)
  const token = bearerToken(getRequestHeader(event, 'authorization'))
  // Checked before the body is read, so nobody without a token can send files.
  const owner = token === null ? null : await store.verifyUpload(token)
  const invalid = () => oauthJson(event, 401, { error: 'invalid_token', message: 'Der Upload-Link ist abgelaufen oder schon benutzt. Hol mit create_upload_link einen neuen.' })
  if (token === null || owner === null || !hasScope(owner.scope, SCOPE_DRAFT)) return invalid()

  const parts = await readMultipartFormData(event).catch(() => undefined) ?? []
  const file = parts.find(p => p.name === 'file' && p.filename !== undefined)
  if (file === undefined || file.data.length === 0) return oauthJson(event, 422, { error: 'no_file', message: 'Es kam keine Datei an. Sende sie als Formularfeld „file“ (curl -F "file=@…").' })
  const paidFrom = parts.find(p => p.name === 'paidFrom' && p.filename === undefined)?.data.toString('utf8')
  // Used up only now, so a request without a file does not cost the link.
  if (!await store.claimUpload(token)) return invalid()

  const user = (await useCockpit(event).users.findById(owner.userId))!
  try {
    const result = await dropFile(useErp(event), parseRoles(user.roles), user.id, { name: file.filename ?? '', data: file.data, paidFrom })
    await store.logCall(owner, 'upload', true)
    return oauthJson(event, 200, result)
  }
  catch (e) {
    await store.logCall(owner, 'upload', false)
    if (e instanceof DropError || e instanceof InvoiceError) return oauthJson(event, 422, { error: 'refused', message: e.message })
    console.error('[cockpit mcp] upload:', (e as Error).message)
    return oauthJson(event, 500, { error: 'server_error', message: 'Beim Speichern ist ein Fehler aufgetreten.' })
  }
})
