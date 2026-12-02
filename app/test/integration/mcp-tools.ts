import { createHash, randomBytes } from 'node:crypto'
import { BASE, sql } from './setup'

// Helpers for the tests of the MCP tools: an access token for a user without the OAuth flow
// (test/integration/mcp.test.ts covers that), and a tools/call.

let clients = 0

/** Stores a client, a grant with the scope and an access token for the user; returns the token. */
export async function accessToken(userId: number, scope = 'erp:read'): Promise<string> {
  const clientId = createHash('md5').update(`client-${++clients}-${Date.now()}`).digest('hex')
  const now = new Date().toISOString().slice(0, 19).replace('T', ' ')
  const later = new Date(Date.now() + 3600_000).toISOString().slice(0, 19).replace('T', ' ')
  await sql("INSERT INTO oauth_clients (id, name, redirect_uris, auth_method, created_at) VALUES (?, 'Test', '[]', 'none', ?)", [clientId, now])
  const grant = await sql("INSERT INTO oauth_grants (user_id, client_id, scope, created_at) VALUES (?, ?, ?, ?)", [userId, clientId, scope, now]) as { insertId: number }
  const token = `cka_${randomBytes(32).toString('base64url')}`
  await sql("INSERT INTO oauth_tokens (token_hash, grant_id, kind, created_at, expires_at) VALUES (?, ?, 'access', ?, ?)", [createHash('sha256').update(token).digest('hex'), grant.insertId, now, later])
  return token
}

export interface ToolAnswer {
  isError?: boolean
  content: { type: string, text: string }[]
  structuredContent?: Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any -- test data of many shapes
}

let ids = 0

async function rpc(token: string, method: string, params: unknown): Promise<Record<string, unknown>> {
  const response = await fetch(`${BASE}/mcp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'authorization': `Bearer ${token}`, 'mcp-protocol-version': '2025-11-25' },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++ids, method, params }),
  })
  if (response.status !== 200) throw new Error(`/mcp ${method}: ${response.status}`)
  return response.json() as Promise<Record<string, unknown>>
}

export async function callTool(token: string, name: string, args: Record<string, unknown> = {}): Promise<ToolAnswer> {
  const answer = await rpc(token, 'tools/call', { name, arguments: args })
  if (answer.error !== undefined) throw new Error(`${name}: ${JSON.stringify(answer.error)}`)
  return answer.result as ToolAnswer
}

export async function toolNames(token: string): Promise<string[]> {
  const answer = await rpc(token, 'tools/list', {})
  return (answer.result as { tools: { name: string }[] }).tools.map(t => t.name)
}
