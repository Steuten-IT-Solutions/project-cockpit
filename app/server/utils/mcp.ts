import type { H3Event } from 'h3'
import { type AuthorizeRequest, AuthorizeRedirectError, OAuthError, parseAuthorize, redirectMatches, resourceMatches, withParams } from '../lib/mcp/oauth'
import { type Client, OAuthStore } from '../lib/mcp/store'

// Shared steps of the MCP server's routes (server/routes/mcp.ts, server/routes/oauth,
// server/mcp, server/api/oauth). Auto-imported by Nuxt.

export function useOAuth(event: H3Event): OAuthStore {
  return new OAuthStore(useCockpit(event).db)
}

/**
 * The cockpit's public origin as the client sees it, e.g. https://intern.steuten-it-solutions.de.
 * Taken from the Host header (Apache passes it on unchanged and serves only the cockpit's own
 * host names), so the metadata fits the address Claude was given.
 */
export function publicOrigin(event: H3Event): string {
  const host = getRequestHeader(event, 'host')
  if (host === undefined || host === '') return cockpitConfig(event).baseUrl
  return `${useRuntimeConfig(event).secureCookies ? 'https' : 'http'}://${host}`
}

/** A JSON answer that no cache keeps (tokens, metadata). */
export function oauthJson(event: H3Event, status: number, body: unknown) {
  setResponseStatus(event, status)
  setResponseHeaders(event, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Pragma': 'no-cache' })
  return body
}

/** Answers an OAuthError as the RFC wants it; rethrows anything else. */
export function oauthFailure(event: H3Event, e: unknown) {
  if (!(e instanceof OAuthError)) throw e
  if (e.status === 401) setResponseHeader(event, 'WWW-Authenticate', 'Basic realm="cockpit"')
  return oauthJson(event, e.status, e.body)
}

/** What the consent page shows, or where it must send the browser instead. */
export type AuthorizeCheck =
  | { kind: 'invalid', message: string }
  | { kind: 'redirect', url: string }
  | { kind: 'ok', request: AuthorizeRequest, client: Client }

/**
 * Checks an authorization request (the query of /oauth/authorize) against the stored client.
 * Without a known client and a registered redirect URI nothing may go back to that address
 * (RFC 6749, 4.1.2.1): the page shows the error itself. Other errors go back to the client.
 */
export async function checkAuthorize(event: H3Event, query: Record<string, unknown>): Promise<AuthorizeCheck> {
  const text = (key: string) => (typeof query[key] === 'string' ? query[key] as string : '')
  const client = await useOAuth(event).client(text('client_id'))
  const redirectUri = text('redirect_uri')
  if (client === null || !redirectMatches(client.redirectUris, redirectUri)) {
    return { kind: 'invalid', message: 'Dieser Anmeldelink ist ungültig: unbekanntes Programm oder falsche Rücksprungadresse. Verbinde den Connector in Claude bitte neu.' }
  }
  const state = text('state') || null
  try {
    const request = parseAuthorize(query)
    if (!resourceMatches(text('resource') || null, publicOrigin(event))) {
      throw new AuthorizeRedirectError('invalid_target', 'This server issues tokens only for its /mcp endpoint.')
    }
    return { kind: 'ok', request, client }
  }
  catch (e) {
    if (e instanceof AuthorizeRedirectError) {
      return { kind: 'redirect', url: withParams(redirectUri, { error: e.code, error_description: e.message, state }) }
    }
    if (e instanceof OAuthError) return { kind: 'invalid', message: e.message }
    throw e
  }
}
