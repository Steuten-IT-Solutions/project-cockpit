import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  allowedRedirect, AuthorizeRedirectError, authorizationServerMetadata, basicCredentials, bearerToken, grantedScope, hasScope, OAuthError, parseAuthorize,
  parseRegistration, pkceMatches, protectedResourceMetadata, redirectMatches, resourceMatches, withParams,
} from '../../server/lib/mcp/oauth'

const ORIGIN = 'https://intern.steuten-it-solutions.de'
const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'
const challenge = createHash('sha256').update(verifier).digest('base64url')

describe('redirect addresses', () => {
  it('accepts only Claude and loopback callbacks', () => {
    expect(allowedRedirect('https://claude.ai/api/mcp/auth_callback')).toBe(true)
    expect(allowedRedirect('http://localhost:33418/callback')).toBe(true)
    expect(allowedRedirect('http://127.0.0.1/callback')).toBe(true)
    expect(allowedRedirect('https://claude.ai/api/mcp/auth_callback?x=1')).toBe(false)
    expect(allowedRedirect('https://evil.example/api/mcp/auth_callback')).toBe(false)
    expect(allowedRedirect('http://localhost:8080/other')).toBe(false)
    expect(allowedRedirect('http://localhost.evil.example/callback')).toBe(false)
    expect(allowedRedirect('https://localhost/callback')).toBe(false)
    expect(allowedRedirect('not a url')).toBe(false)
  })

  it('matches registered addresses, loopback on any port', () => {
    const registered = ['https://claude.ai/api/mcp/auth_callback', 'http://localhost:5000/callback']
    expect(redirectMatches(registered, 'https://claude.ai/api/mcp/auth_callback')).toBe(true)
    expect(redirectMatches(registered, 'http://localhost:61234/callback')).toBe(true)
    expect(redirectMatches(registered, 'http://127.0.0.1:61234/callback')).toBe(false)
    expect(redirectMatches(['https://claude.ai/api/mcp/auth_callback'], 'http://localhost:1/callback')).toBe(false)
  })
})

describe('PKCE', () => {
  it('checks the verifier against the S256 challenge', () => {
    expect(pkceMatches(verifier, challenge)).toBe(true)
    expect(pkceMatches(`${verifier}x`, challenge)).toBe(false)
    expect(pkceMatches('short', challenge)).toBe(false)
  })
})

describe('client registration', () => {
  it('takes Claude\'s registration', () => {
    expect(parseRegistration({ client_name: 'Claude', redirect_uris: ['https://claude.ai/api/mcp/auth_callback'], token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'] }))
      .toEqual({ name: 'Claude', redirectUris: ['https://claude.ai/api/mcp/auth_callback'], authMethod: 'none' })
    expect(parseRegistration({ redirect_uris: ['http://localhost:1/callback'] }).authMethod).toBe('client_secret_basic')
    expect(parseRegistration({ redirect_uris: ['http://localhost:1/callback'], client_name: '\u0007' }).name).toBe('Unbenanntes Programm')
  })

  it('refuses other addresses and unsupported options', () => {
    expect(() => parseRegistration({ redirect_uris: ['https://evil.example/cb'] })).toThrow(OAuthError)
    expect(() => parseRegistration({ redirect_uris: [] })).toThrow(OAuthError)
    expect(() => parseRegistration(null)).toThrow(OAuthError)
    expect(() => parseRegistration({ redirect_uris: ['http://localhost:1/callback'], grant_types: ['client_credentials'] })).toThrow(OAuthError)
    expect(() => parseRegistration({ redirect_uris: ['http://localhost:1/callback'], token_endpoint_auth_method: 'private_key_jwt' })).toThrow(OAuthError)
  })
})

describe('authorization request', () => {
  const query = { client_id: 'a'.repeat(32), redirect_uri: 'https://claude.ai/api/mcp/auth_callback', response_type: 'code', code_challenge: challenge, code_challenge_method: 'S256', state: 'xyz', scope: 'erp:read' }

  it('reads a valid request', () => {
    expect(parseAuthorize(query)).toEqual({ clientId: 'a'.repeat(32), redirectUri: query.redirect_uri, state: 'xyz', challenge, scope: 'erp:read' })
    expect(parseAuthorize({ ...query, scope: undefined }).scope).toBe('erp:read')
  })

  it('needs PKCE with S256 and a known scope', () => {
    expect(() => parseAuthorize({ ...query, code_challenge_method: 'plain' })).toThrow(AuthorizeRedirectError)
    expect(() => parseAuthorize({ ...query, code_challenge: undefined })).toThrow(AuthorizeRedirectError)
    expect(() => parseAuthorize({ ...query, response_type: 'token' })).toThrow(AuthorizeRedirectError)
    expect(() => parseAuthorize({ ...query, scope: 'erp:write' })).toThrow(AuthorizeRedirectError)
    expect(() => parseAuthorize({ ...query, client_id: 'x' })).toThrow(OAuthError)
  })

  it('adds parameters to the redirect address', () => {
    expect(withParams('http://localhost:5/callback', { code: 'a b', state: null })).toBe('http://localhost:5/callback?code=a+b')
  })
})

describe('metadata and headers', () => {
  it('describes the server', () => {
    expect(protectedResourceMetadata(ORIGIN)).toMatchObject({ resource: `${ORIGIN}/mcp`, authorization_servers: [ORIGIN] })
    expect(authorizationServerMetadata(ORIGIN)).toMatchObject({ issuer: ORIGIN, token_endpoint: `${ORIGIN}/oauth/token`, code_challenge_methods_supported: ['S256'] })
  })

  it('checks the resource parameter', () => {
    expect(resourceMatches(null, ORIGIN)).toBe(true)
    expect(resourceMatches(`${ORIGIN}/mcp`, ORIGIN)).toBe(true)
    expect(resourceMatches(`${ORIGIN}/mcp/`, ORIGIN)).toBe(true)
    expect(resourceMatches('https://INTERN.steuten-it-solutions.de/mcp', ORIGIN)).toBe(true)
    expect(resourceMatches('https://other.example/mcp', ORIGIN)).toBe(false)
    expect(resourceMatches(`${ORIGIN}/api`, ORIGIN)).toBe(false)
  })

  it('reads Basic and Bearer headers', () => {
    expect(basicCredentials(`Basic ${Buffer.from('id:se%3Acret').toString('base64')}`)).toEqual({ id: 'id', secret: 'se:cret' })
    expect(basicCredentials('Bearer x')).toBeNull()
    expect(bearerToken('Bearer cka_abc-DEF_1')).toBe('cka_abc-DEF_1')
    expect(bearerToken('bearer  cka_x')).toBe('cka_x')
    expect(bearerToken('Basic x')).toBeNull()
    expect(bearerToken(undefined)).toBeNull()
  })
})

describe('scopes', () => {
  it('grants drafts only when ticked', () => {
    expect(grantedScope(false)).toBe('erp:read')
    expect(grantedScope(true)).toBe('erp:read erp:draft')
    expect(grantedScope(false, true)).toBe('erp:read erp:catalog')
    expect(grantedScope(true, true)).toBe('erp:read erp:draft erp:catalog')
    expect(hasScope('erp:read erp:draft', 'erp:draft')).toBe(true)
    expect(hasScope('erp:read', 'erp:draft')).toBe(false)
    expect(hasScope('erp:readx', 'erp:read')).toBe(false)
  })
})
