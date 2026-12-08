import { grantedScope, withParams } from '../../lib/mcp/oauth'

// "Zugriff erlauben" or "Ablehnen" on the consent page. The request is checked again (the page
// sends its query back); allowing makes a one-time code that the program swaps for tokens at
// /oauth/token. With the box "Entwürfe anlegen" ticked (drafts: true) the connection may also
// create drafts, with "Artikel und Preislisten pflegen" (catalog: true) also change articles.
// The answer is the address the page sends the browser to.
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const body = await readBody<{ query?: unknown, allow?: unknown, drafts?: unknown, catalog?: unknown }>(event)
  const search = typeof body?.query === 'string' ? body.query : ''
  const query = Object.fromEntries(new URLSearchParams(search))
  const check = await checkAuthorize(event, query)
  if (check.kind === 'invalid') throw createError({ statusCode: 422, statusMessage: check.message })
  if (check.kind === 'redirect') return { redirect: check.url }

  const { request } = check
  if (body?.allow !== true) {
    return { redirect: withParams(request.redirectUri, { error: 'access_denied', error_description: 'The user declined.', state: request.state }) }
  }
  const code = await useOAuth(event).createCode({
    clientId: request.clientId, userId: user.id, redirectUri: request.redirectUri, challenge: request.challenge, scope: grantedScope(body.drafts === true, body.catalog === true),
  })
  await useCockpit(event).log.record('mcp_connected', user.id, clientIp(event))
  return { redirect: withParams(request.redirectUri, { code, state: request.state }) }
})
