import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'

// The pure rules of the cockpit's own OAuth server for the MCP endpoint: which programs may
// register, which redirect addresses count, PKCE and the metadata documents. No database here,
// so it is unit tested (test/unit/mcp-oauth.test.ts); server/lib/mcp/store.ts keeps the rows.
//
// Flow in plain words: Claude registers itself once (POST /oauth/register), sends the user to
// /oauth/authorize (the cockpit's login with TOTP, then "Zugriff erlauben"), gets a one-time
// code back on its own address, swaps it for tokens (POST /oauth/token) and calls /mcp with
// "Authorization: Bearer <token>".

/** Read the ERP. Every connection has it. */
export const SCOPE_READ = 'erp:read'
/** Also create drafts (invoices, quotes, orders, time entries, customers). Only if the user ticks it on the consent page. */
export const SCOPE_DRAFT = 'erp:draft'
/**
 * Also create and change articles and their price lists. A box of its own on the consent page,
 * because unlike drafts it changes existing records; connections made before it existed lack it.
 */
export const SCOPE_CATALOG = 'erp:catalog'
export const SCOPES = [SCOPE_READ, SCOPE_DRAFT, SCOPE_CATALOG] as const

/**
 * The scope a connection gets. The user decides on the consent page, whatever the program
 * asked for: drafts and articles only when ticked there.
 */
export function grantedScope(drafts: boolean, catalog = false): string {
  return [SCOPE_READ, ...(drafts ? [SCOPE_DRAFT] : []), ...(catalog ? [SCOPE_CATALOG] : [])].join(' ')
}

/** Whether a granted scope (space separated) contains a scope. */
export function hasScope(granted: string, scope: string): boolean {
  return granted.split(' ').includes(scope)
}

export const ACCESS_TOKEN_SECONDS = 3600
/** A refresh token is replaced on every use, so this is "30 days without use". */
export const REFRESH_TOKEN_SECONDS = 30 * 24 * 3600
export const CODE_SECONDS = 10 * 60
/** An upload link of the MCP tool create_upload_link: just long enough to send one file. */
export const UPLOAD_TOKEN_SECONDS = 15 * 60

/**
 * Where Claude may be sent back after the login. Claude's documentation (Authentication for
 * connectors, read 2026-12-02) names one address for claude.ai, the desktop and the phone apps,
 * and a loopback address on any port for Claude Code. Anything else is refused: the login of
 * the cockpit must not hand codes to other sites.
 */
export const HOSTED_REDIRECTS = ['https://claude.ai/api/mcp/auth_callback']
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1'])

/** Whether a redirect URI may be registered (exact hosted address, or loopback /callback). */
export function allowedRedirect(uri: string): boolean {
  if (HOSTED_REDIRECTS.includes(uri)) return true
  const url = parseUrl(uri)
  return url !== null && isLoopback(url)
}

function isLoopback(url: URL): boolean {
  return url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname) && url.pathname === '/callback'
    && url.search === '' && url.hash === '' && url.username === '' && url.password === ''
}

function parseUrl(value: string): URL | null {
  try {
    return new URL(value)
  }
  catch {
    return null
  }
}

/**
 * Whether the redirect URI of an authorization request is one the client registered. Exact
 * match, except that a loopback address may use any port (RFC 8252, 7.3): Claude Code picks a
 * free port each time.
 */
export function redirectMatches(registered: string[], requested: string): boolean {
  if (registered.includes(requested)) return true
  const url = parseUrl(requested)
  if (url === null || !isLoopback(url)) return false
  return registered.some((r) => {
    const reg = parseUrl(r)
    return reg !== null && isLoopback(reg) && reg.hostname === url.hostname
  })
}

/** PKCE (RFC 7636) with S256: the verifier the client keeps must hash to the challenge it sent first. */
export function pkceMatches(verifier: string, challenge: string): boolean {
  if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) return false
  const computed = createHash('sha256').update(verifier).digest('base64url')
  return safeEqual(computed, challenge)
}

export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

/** SHA-256 of a code, token or secret; only this is stored. */
export function tokenHash(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

/** A new random value with a readable prefix, e.g. "cka_…" for an access token. */
export function newToken(prefix: string): string {
  return `${prefix}_${randomBytes(32).toString('base64url')}`
}

export function newClientId(): string {
  return randomBytes(16).toString('hex')
}

export type AuthMethod = 'none' | 'client_secret_post' | 'client_secret_basic'

export interface Registration {
  name: string
  redirectUris: string[]
  authMethod: AuthMethod
}

/** An OAuth error answer: the code from the RFC and a description. */
export class OAuthError extends Error {
  constructor(readonly code: string, description: string, readonly status = 400) {
    super(description)
  }

  get body() {
    return { error: this.code, error_description: this.message }
  }
}

/** Checks the body of a client registration (RFC 7591); throws OAuthError. */
export function parseRegistration(body: unknown): Registration {
  if (typeof body !== 'object' || body === null) throw new OAuthError('invalid_client_metadata', 'Expected a JSON object.')
  const b = body as Record<string, unknown>
  const uris = b.redirect_uris
  if (!Array.isArray(uris) || uris.length === 0 || uris.length > 10 || !uris.every(u => typeof u === 'string' && u.length <= 512)) {
    throw new OAuthError('invalid_redirect_uri', 'redirect_uris must be a list of addresses.')
  }
  const refused = (uris as string[]).filter(u => !allowedRedirect(u))
  if (refused.length > 0) throw new OAuthError('invalid_redirect_uri', `This server only accepts Claude's redirect addresses, not ${refused.join(', ')}.`)

  const method = b.token_endpoint_auth_method ?? 'client_secret_basic'
  if (method !== 'none' && method !== 'client_secret_post' && method !== 'client_secret_basic') {
    throw new OAuthError('invalid_client_metadata', 'token_endpoint_auth_method must be none, client_secret_post or client_secret_basic.')
  }
  const grants = b.grant_types ?? ['authorization_code']
  if (!Array.isArray(grants) || !grants.every(g => g === 'authorization_code' || g === 'refresh_token')) {
    throw new OAuthError('invalid_client_metadata', 'Only the grant types authorization_code and refresh_token are supported.')
  }
  const responses = b.response_types ?? ['code']
  if (!Array.isArray(responses) || !responses.every(r => r === 'code')) {
    throw new OAuthError('invalid_client_metadata', 'Only the response type code is supported.')
  }
  const rawName = typeof b.client_name === 'string' ? b.client_name.trim() : ''
  // Shown on the consent page and under "Verbundene Apps"; control characters removed.
  const name = rawName.replace(/\p{Cc}/gu, '').slice(0, 100) || 'Unbenanntes Programm'
  return { name, redirectUris: [...new Set(uris as string[])], authMethod: method }
}

/** What an authorization request asks for, checked. */
export interface AuthorizeRequest {
  clientId: string
  redirectUri: string
  state: string | null
  challenge: string
  scope: string
}

/**
 * Checks the query of /oauth/authorize that does not depend on the client. Errors that may be
 * sent back to the client's address carry redirect = true; without a valid client and redirect
 * URI (checked by the caller with the stored client) nothing may be sent back.
 */
export function parseAuthorize(query: Record<string, unknown>): AuthorizeRequest {
  const text = (key: string) => (typeof query[key] === 'string' ? query[key] as string : '')
  const clientId = text('client_id')
  const redirectUri = text('redirect_uri')
  if (!/^[a-f0-9]{32}$/.test(clientId)) throw new OAuthError('invalid_client', 'Unbekanntes Programm.')
  if (redirectUri === '') throw new OAuthError('invalid_request', 'Die Rücksprungadresse fehlt.')
  const state = text('state') || null
  if (text('response_type') !== 'code') throw new AuthorizeRedirectError('unsupported_response_type', 'Only response_type=code is supported.')
  const challenge = text('code_challenge')
  if (text('code_challenge_method') !== 'S256' || !/^[A-Za-z0-9_-]{43}$/.test(challenge)) {
    throw new AuthorizeRedirectError('invalid_request', 'PKCE with code_challenge_method=S256 is required.')
  }
  const requested = text('scope').split(' ').filter(s => s !== '')
  if (requested.some(s => !(SCOPES as readonly string[]).includes(s))) {
    throw new AuthorizeRedirectError('invalid_scope', `Supported scopes: ${SCOPES.join(' ')}.`)
  }
  return { clientId, redirectUri, state, challenge, scope: SCOPE_READ }
}

/** An authorization error that goes back to the client's redirect URI (RFC 6749, 4.1.2.1). */
export class AuthorizeRedirectError extends OAuthError {}

/** The redirect URI with the given parameters added (code and state, or error). */
export function withParams(redirectUri: string, params: Record<string, string | null>): string {
  const url = new URL(redirectUri)
  for (const [key, value] of Object.entries(params)) {
    if (value !== null) url.searchParams.set(key, value)
  }
  return url.toString()
}

/** The address of the MCP endpoint for an origin such as https://intern.steuten-it-solutions.de. */
export function resourceUrl(origin: string): string {
  return `${origin}/mcp`
}

/** Protected Resource Metadata (RFC 9728): where to get a token for /mcp. */
export function protectedResourceMetadata(origin: string) {
  return {
    resource: resourceUrl(origin),
    authorization_servers: [origin],
    scopes_supported: [...SCOPES],
    bearer_methods_supported: ['header'],
    resource_name: 'Cockpit ERP',
  }
}

/** Authorization Server Metadata (RFC 8414). The issuer is the cockpit's origin. */
export function authorizationServerMetadata(origin: string) {
  return {
    issuer: origin,
    authorization_endpoint: `${origin}/oauth/authorize`,
    token_endpoint: `${origin}/oauth/token`,
    registration_endpoint: `${origin}/oauth/register`,
    scopes_supported: [...SCOPES],
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    token_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
    code_challenge_methods_supported: ['S256'],
  }
}

/**
 * Whether a resource parameter (RFC 8707) names this server's /mcp. Missing is fine: older
 * clients do not send it. Host case and a trailing slash do not matter.
 */
export function resourceMatches(resource: string | null, origin: string): boolean {
  if (resource === null || resource === '') return true
  const url = parseUrl(resource)
  const own = parseUrl(resourceUrl(origin))
  if (url === null || own === null) return false
  return url.origin === own.origin && url.pathname.replace(/\/$/, '') === '/mcp' && url.search === '' && url.hash === ''
}

/** client_id and client_secret from an "Authorization: Basic …" header (RFC 6749, 2.3.1). */
export function basicCredentials(header: string | undefined): { id: string, secret: string } | null {
  if (header === undefined || !/^Basic\s+/i.test(header)) return null
  const decoded = Buffer.from(header.replace(/^Basic\s+/i, ''), 'base64').toString('utf8')
  const colon = decoded.indexOf(':')
  if (colon < 0) return null
  try {
    return { id: decodeURIComponent(decoded.slice(0, colon)), secret: decodeURIComponent(decoded.slice(colon + 1)) }
  }
  catch {
    return null
  }
}

/** The bearer token of an Authorization header, or null. */
export function bearerToken(header: string | undefined): string | null {
  const match = /^Bearer\s+([A-Za-z0-9._~+/-]+=*)$/i.exec(header?.trim() ?? '')
  return match?.[1] ?? null
}
