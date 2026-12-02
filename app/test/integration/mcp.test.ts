import { createHash, randomBytes } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { codeAt } from '../../server/lib/totp'
import { Client } from './client'
import { BASE, resetDatabase, sql, startServer, stopServer, USER } from './setup'

// The MCP server end to end, as Claude uses it: read the metadata, register, send the user
// through login and consent, swap the code for tokens, call /mcp, refresh, disconnect.

const REDIRECT = 'https://claude.ai/api/mcp/auth_callback'

interface RpcAnswer {
  result?: { tools?: { name: string }[], structuredContent?: Record<string, unknown>, [key: string]: unknown }
  error?: { code: number }
}

function pkce() {
  const verifier = randomBytes(32).toString('base64url')
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') }
}

async function form(path: string, fields: Record<string, string>, headers: Record<string, string> = {}) {
  const response = await fetch(`${BASE}${path}`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers }, body: new URLSearchParams(fields) })
  return { status: response.status, json: await response.json() as Record<string, unknown> }
}

async function mcp(token: string | null, body: unknown, headers: Record<string, string> = {}) {
  const response = await fetch(`${BASE}/mcp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'accept': 'application/json, text/event-stream', ...(token === null ? {} : { authorization: `Bearer ${token}` }), ...headers },
    body: JSON.stringify(body),
  })
  const text = await response.text()
  return { status: response.status, headers: response.headers, json: text === '' ? null : JSON.parse(text) as RpcAnswer }
}

describe('MCP server', () => {
  let clientId = ''
  let tokens: Record<string, string> = {}
  const browser = new Client()

  beforeAll(async () => {
    await resetDatabase()
    await startServer()
  }, 60000)
  afterAll(stopServer)

  it('publishes its metadata and asks for a token', async () => {
    const resource = await (await fetch(`${BASE}/.well-known/oauth-protected-resource/mcp`)).json()
    expect(resource).toMatchObject({ resource: `${BASE}/mcp`, authorization_servers: [BASE] })
    const server = await (await fetch(`${BASE}/.well-known/oauth-authorization-server`)).json()
    expect(server).toMatchObject({ issuer: BASE, authorization_endpoint: `${BASE}/oauth/authorize`, registration_endpoint: `${BASE}/oauth/register` })

    const anonymous = await mcp(null, { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })
    expect(anonymous.status).toBe(401)
    expect(anonymous.headers.get('www-authenticate')).toContain(`resource_metadata="${BASE}/.well-known/oauth-protected-resource/mcp"`)
    expect((await mcp('cka_wrong', { jsonrpc: '2.0', id: 1, method: 'ping' })).headers.get('www-authenticate')).toContain('invalid_token')
    expect((await fetch(`${BASE}/mcp`)).status).toBe(405)
  })

  it('registers Claude, but no other redirect address', async () => {
    const register = (body: unknown) => fetch(`${BASE}/oauth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    const evil = await register({ client_name: 'Evil', redirect_uris: ['https://evil.example/cb'] })
    expect(evil.status).toBe(400)
    expect(await evil.json()).toMatchObject({ error: 'invalid_redirect_uri' })
    const ok = await register({ client_name: 'Claude', redirect_uris: [REDIRECT], token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] })
    expect(ok.status).toBe(201)
    const json = await ok.json() as Record<string, unknown>
    expect(json).toMatchObject({ client_name: 'Claude', token_endpoint_auth_method: 'none' })
    expect(json.client_secret).toBeUndefined()
    clientId = json.client_id as string
  })

  it('logs in, asks for consent and swaps the code for tokens', async () => {
    const { verifier, challenge } = pkce()
    const query = new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: 'S256', state: 'st4te', scope: 'erp:read', resource: `${BASE}/mcp` }).toString()

    // Unknown client or foreign redirect: an error on the page, nothing goes back.
    await browser.session()
    expect(await browser.json(`/api/oauth/authorize?${query.replace(clientId, 'f'.repeat(32))}`)).toHaveProperty('error')
    expect(await browser.json(`/api/oauth/authorize?${query.replace(encodeURIComponent(REDIRECT), encodeURIComponent('https://evil.example/cb'))}`)).toHaveProperty('error')
    // A wrong PKCE method goes back to Claude as an error.
    const plain = await browser.json<{ redirect: string }>(`/api/oauth/authorize?${query.replace('S256', 'plain')}`)
    expect(plain.redirect).toMatch(/^https:\/\/claude\.ai\/api\/mcp\/auth_callback\?error=invalid_request/)

    // Not logged in: the page is sent to the login, which comes back to the consent page.
    expect(await browser.json(`/api/oauth/authorize?${query}`)).toEqual({ login: true })
    await sql('UPDATE users SET totp_last_step = 0')
    await browser.session()
    expect((await browser.post('/api/login', { username: USER.username, password: USER.password })).status).toBe(200)
    await browser.session()
    const code = await browser.post('/api/login/code', { code: codeAt(USER.totp, Math.floor(Date.now() / 30000)) })
    expect(await code.json()).toEqual({ next: `/oauth/authorize?${query}` })
    await browser.session()
    expect(await browser.json(`/api/oauth/authorize?${query}`)).toEqual({ client: { name: 'Claude', redirectHost: 'claude.ai' }, username: USER.username })

    // Declining goes back with access_denied; allowing with a code.
    const denied = await (await browser.post('/api/oauth/consent', { query, allow: false })).json() as { redirect: string }
    expect(denied.redirect).toContain('error=access_denied')
    expect(denied.redirect).toContain('state=st4te')
    const allowed = await (await browser.post('/api/oauth/consent', { query, allow: true })).json() as { redirect: string }
    const back = new URL(allowed.redirect)
    expect(back.origin + back.pathname).toBe(REDIRECT)
    expect(back.searchParams.get('state')).toBe('st4te')
    const authCode = back.searchParams.get('code')!

    const exchange = (extra: Record<string, string>) => form('/oauth/token', { grant_type: 'authorization_code', client_id: clientId, code: authCode, redirect_uri: REDIRECT, code_verifier: verifier, resource: `${BASE}/mcp`, ...extra })
    expect((await exchange({ code_verifier: pkce().verifier })).json).toMatchObject({ error: 'invalid_grant' })
    expect((await exchange({ client_id: 'f'.repeat(32) })).status).toBe(401)
    const ok = await exchange({})
    expect(ok.status).toBe(200)
    expect(ok.json).toMatchObject({ token_type: 'Bearer', expires_in: 3600, scope: 'erp:read' })
    tokens = ok.json as Record<string, string>
    // A code works once.
    expect((await exchange({})).json).toMatchObject({ error: 'invalid_grant' })
  })

  it('answers MCP requests with the user\'s rights', async () => {
    const init = await mcp(tokens.access_token!, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } })
    expect(init.status).toBe(200)
    expect(init.json!.result).toMatchObject({ protocolVersion: '2025-06-18', serverInfo: { name: 'steuten-cockpit-erp' } })
    expect((await mcp(tokens.access_token!, { jsonrpc: '2.0', method: 'notifications/initialized' })).status).toBe(202)

    const headers = { 'mcp-protocol-version': '2025-06-18' }
    const list = await mcp(tokens.access_token!, { jsonrpc: '2.0', id: 2, method: 'tools/list' }, headers)
    expect(list.json!.result!.tools!.map(t => t.name)).toContain('whoami')
    const who = await mcp(tokens.access_token!, { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'whoami', arguments: {} } }, headers)
    expect(who.json!.result!.structuredContent).toMatchObject({ username: USER.username, roles: [{ role: 'super' }] })
    expect(await sql("SELECT tool, ok FROM mcp_calls WHERE tool = 'whoami'")).toEqual([{ tool: 'whoami', ok: 1 }])

    expect((await mcp(tokens.access_token!, { jsonrpc: '2.0', id: 4, method: 'ping' }, { 'mcp-protocol-version': '1999-01-01' })).status).toBe(400)
    expect((await mcp(tokens.access_token!, { jsonrpc: '2.0', id: 5, method: 'ping' }, { origin: 'https://evil.example' })).status).toBe(403)
    expect((await mcp(tokens.access_token!, 'not json')).status).toBe(400)
  })

  it('refreshes tokens once and revokes on reuse', async () => {
    const refresh = (token: string) => form('/oauth/token', { grant_type: 'refresh_token', client_id: clientId, refresh_token: token })
    const next = await refresh(tokens.refresh_token!)
    expect(next.status).toBe(200)
    const fresh = next.json as Record<string, string>
    expect((await mcp(fresh.access_token!, { jsonrpc: '2.0', id: 1, method: 'ping' })).status).toBe(200)

    // The old refresh token again: someone has a copy, so the whole connection ends.
    expect((await refresh(tokens.refresh_token!)).json).toMatchObject({ error: 'invalid_grant' })
    expect((await mcp(fresh.access_token!, { jsonrpc: '2.0', id: 1, method: 'ping' })).status).toBe(401)
    expect((await refresh(fresh.refresh_token!)).json).toMatchObject({ error: 'invalid_grant' })
  })

  it('lists and disconnects connections', async () => {
    const { verifier, challenge } = pkce()
    const query = new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: 'S256' }).toString()
    const allowed = await (await browser.post('/api/oauth/consent', { query, allow: true })).json() as { redirect: string }
    const code = new URL(allowed.redirect).searchParams.get('code')!
    const issued = (await form('/oauth/token', { grant_type: 'authorization_code', client_id: clientId, code, redirect_uri: REDIRECT, code_verifier: verifier })).json as Record<string, string>

    const { connections } = await browser.json<{ connections: { id: number, clientName: string }[] }>('/api/connections')
    expect(connections).toHaveLength(1)
    expect(connections[0]!.clientName).toBe('Claude')
    expect((await browser.post(`/api/connections/${connections[0]!.id}/revoke`, {})).status).toBe(200)
    expect((await mcp(issued.access_token!, { jsonrpc: '2.0', id: 1, method: 'ping' })).status).toBe(401)
    expect((await browser.json<{ connections: unknown[] }>('/api/connections')).connections).toHaveLength(0)
    expect((await browser.post(`/api/connections/${connections[0]!.id}/revoke`, {})).status).toBe(404)
  })

  it('stops working for a disabled user', async () => {
    const { verifier, challenge } = pkce()
    const query = new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: 'S256' }).toString()
    const allowed = await (await browser.post('/api/oauth/consent', { query, allow: true })).json() as { redirect: string }
    const code = new URL(allowed.redirect).searchParams.get('code')!
    const issued = (await form('/oauth/token', { grant_type: 'authorization_code', client_id: clientId, code, redirect_uri: REDIRECT, code_verifier: verifier })).json as Record<string, string>
    expect((await mcp(issued.access_token!, { jsonrpc: '2.0', id: 1, method: 'ping' })).status).toBe(200)
    await sql('UPDATE users SET disabled_at = UTC_TIMESTAMP()')
    try {
      expect((await mcp(issued.access_token!, { jsonrpc: '2.0', id: 1, method: 'ping' })).status).toBe(401)
    }
    finally {
      await sql('UPDATE users SET disabled_at = NULL')
    }
  })
})
