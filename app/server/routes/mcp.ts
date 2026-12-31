import { parseRoles } from '#shared/lib/access'
import { bearerToken, hasScope, SCOPE_CATALOG, SCOPE_DRAFT, SCOPE_READ } from '../lib/mcp/oauth'
import { ERRORS, handleMessage, PROTOCOL_VERSIONS, rpcError } from '../lib/mcp/protocol'
import { TOOLS } from '../lib/mcp/registry'
import { runTool, toolList } from '../lib/mcp/tools'

// POST /mcp: the MCP endpoint Claude talks to. Every request carries an OAuth access token
// (server/routes/oauth); the tools then read the ERP with the rights of the user who allowed
// the access, and create drafts if the user allowed that too. No cookie and no CSRF token here (the session middleware skips this path): the
// token is the only proof, and a browser never sends one on its own.

/** Tool calls per user and minute. Claude rarely needs more than a few per question. */
const CALLS_PER_MINUTE = 120

/** Pages that may call /mcp from a browser besides the cockpit itself (DNS rebinding guard). */
const ALLOWED_ORIGINS = ['https://claude.ai']

export default defineEventHandler(async (event) => {
  if (event.method !== 'POST') {
    // No server-sent event stream (GET) and no sessions to end (DELETE): the protocol allows 405.
    setResponseHeader(event, 'Allow', 'POST')
    return oauthJson(event, 405, { error: 'method_not_allowed' })
  }
  const origin = publicOrigin(event)

  // The protocol asks servers to check Origin, so a web page cannot use a browser to reach
  // the server. Claude's own servers send none.
  const requestOrigin = getRequestHeader(event, 'origin')
  if (requestOrigin !== undefined && requestOrigin !== origin && !ALLOWED_ORIGINS.includes(requestOrigin)) {
    return oauthJson(event, 403, rpcError(null, ERRORS.invalidRequest, 'Origin not allowed.'))
  }
  const version = getRequestHeader(event, 'mcp-protocol-version')
  if (version !== undefined && !PROTOCOL_VERSIONS.includes(version)) {
    return oauthJson(event, 400, rpcError(null, ERRORS.invalidRequest, `Unsupported MCP-Protocol-Version. Supported: ${PROTOCOL_VERSIONS.join(', ')}.`))
  }

  const store = useOAuth(event)
  const token = bearerToken(getRequestHeader(event, 'authorization'))
  const owner = token === null ? null : await store.verifyAccess(token)
  if (owner === null) {
    // Tells Claude where to log in (RFC 9728, 5.1).
    const metadata = `${origin}/.well-known/oauth-protected-resource/mcp`
    setResponseHeader(event, 'WWW-Authenticate', `Bearer resource_metadata="${metadata}", scope="${SCOPE_READ}"${token === null ? '' : ', error="invalid_token"'}`)
    return oauthJson(event, 401, { error: token === null ? 'unauthorized' : 'invalid_token' })
  }
  if (!hasScope(owner.scope, SCOPE_READ)) {
    setResponseHeader(event, 'WWW-Authenticate', `Bearer error="insufficient_scope", scope="${SCOPE_READ}"`)
    return oauthJson(event, 403, { error: 'insufficient_scope' })
  }
  const user = (await useCockpit(event).users.findById(owner.userId))!

  let message: unknown
  try {
    message = JSON.parse((await readRawBody(event, 'utf8')) ?? '')
  }
  catch {
    return oauthJson(event, 400, rpcError(null, ERRORS.parse, 'The body is not valid JSON.'))
  }

  const context = {
    user: { id: user.id, username: user.username, firstName: user.firstName, lastName: user.lastName, roles: parseRoles(user.roles) },
    services: useErp(event),
    // Ticked on the consent page: the draft tools appear (server/lib/mcp/drafts.ts).
    drafts: hasScope(owner.scope, SCOPE_DRAFT),
    // Ticked separately: the article tools appear.
    catalog: hasScope(owner.scope, SCOPE_CATALOG),
    // For create_upload_link: the address and a one-time token for one file.
    uploadLink: async () => ({ url: `${origin}/mcp/upload`, ...await store.createUpload(owner.grantId) }),
  }
  const answer = await handleMessage(message, {
    tools: toolList(TOOLS, context.user.roles, context.drafts, context.catalog),
    call: async (name, args) => {
      if (await store.callsLastMinute(user.id) >= CALLS_PER_MINUTE) {
        return { ok: false, message: 'Zu viele Abfragen in kurzer Zeit. Bitte warte eine Minute.' }
      }
      const outcome = await runTool(TOOLS, name, args, context)
      await store.logCall(owner, name, outcome.ok)
      return outcome
    },
  })
  if (answer === null) {
    setResponseStatus(event, 202)
    return ''
  }
  return oauthJson(event, answer.error?.code === ERRORS.invalidRequest ? 400 : 200, answer)
})
