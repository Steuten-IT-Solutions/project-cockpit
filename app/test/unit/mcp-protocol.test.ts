import { describe, expect, it } from 'vitest'
import { handleMessage, type McpServer, negotiateVersion, toolResult } from '../../server/lib/mcp/protocol'
import { Args, objectSchema, runTool, type ToolDef, toolList, ToolInputError, whoami, WithContent } from '../../server/lib/mcp/tools'

const server: McpServer = {
  tools: [{ name: 'whoami', title: 'Wer', description: 'x', inputSchema: objectSchema() }],
  call: async (name, args) => (args.fail === true ? { ok: false, message: 'kaputt' } : { ok: true, data: { name } }),
}
const rpc = (method: string, params?: unknown, id: unknown = 1) => handleMessage({ jsonrpc: '2.0', id, method, params }, server)

describe('MCP protocol', () => {
  it('negotiates the version', async () => {
    expect(negotiateVersion('2025-06-18')).toBe('2025-06-18')
    expect(negotiateVersion('2024-11-05')).toBe('2025-11-25')
    const init = await rpc('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'test', version: '1' } })
    expect(init?.result).toMatchObject({ protocolVersion: '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'steuten-cockpit-erp' } })
  })

  it('lists and calls tools', async () => {
    expect((await rpc('tools/list'))?.result).toEqual({ tools: server.tools })
    expect((await rpc('tools/call', { name: 'whoami', arguments: {} }))?.result).toEqual({
      content: [{ type: 'text', text: '{"name":"whoami"}' }], structuredContent: { name: 'whoami' },
    })
    expect((await rpc('tools/call', { name: 'whoami', arguments: { fail: true } }))?.result).toEqual({ content: [{ type: 'text', text: 'kaputt' }], isError: true })
    expect((await rpc('tools/call', { name: 'secret' }))?.error?.code).toBe(-32602)
    expect((await rpc('tools/call', { name: 'whoami', arguments: [] }))?.error?.code).toBe(-32602)
  })

  it('answers ping, ignores notifications, refuses the rest', async () => {
    expect((await rpc('ping'))?.result).toEqual({})
    expect(await handleMessage({ jsonrpc: '2.0', method: 'notifications/initialized' }, server)).toBeNull()
    expect(await handleMessage({ jsonrpc: '2.0', id: 3, result: {} }, server)).toBeNull()
    expect((await rpc('resources/list'))?.error?.code).toBe(-32601)
    expect((await handleMessage([{ jsonrpc: '2.0', id: 1, method: 'ping' }], server))?.error?.code).toBe(-32600)
    expect((await handleMessage({ id: 1, method: 'ping' }, server))?.error?.code).toBe(-32600)
    expect((await rpc('ping', undefined, { x: 1 }))?.error?.code).toBe(-32600)
  })
})

describe('tools', () => {
  const user = { id: 1, username: 'anna', firstName: 'Anna', lastName: 'Muster', roles: ['sales' as const] }
  const secret: ToolDef<null> = { name: 'report', title: 'r', description: 'r', area: 'super', inputSchema: objectSchema(), run: async () => ({ x: 1 }) }
  const broken: ToolDef<null> = { name: 'broken', title: 'b', description: 'b', area: 'user', inputSchema: objectSchema(), run: async () => { throw new Error('db down') } }
  const strict: ToolDef<null> = { name: 'strict', title: 's', description: 's', area: 'user', inputSchema: objectSchema(), run: async args => ({ n: args.id('id') }) }
  const tools = [whoami as ToolDef<null>, secret, broken, strict]

  it('lists only what the roles open, as read-only', () => {
    const list = toolList(tools, ['sales'])
    expect(list.map(t => t.name)).toEqual(['whoami', 'broken', 'strict'])
    expect(list[0]!.annotations).toMatchObject({ readOnlyHint: true })
    expect(toolList(tools, ['super']).map(t => t.name)).toContain('report')
  })

  it('runs tools with the role check and readable errors', async () => {
    const context = { user, services: null }
    expect(await runTool(tools, 'whoami', {}, context)).toMatchObject({ ok: true, data: { username: 'anna', roles: [{ role: 'sales', label: 'Verkauf' }] } })
    expect(await runTool(tools, 'report', {}, context)).toEqual({ ok: false, message: 'Unbekanntes Tool: report' })
    expect(await runTool(tools, 'strict', { id: 'x' }, context)).toEqual({ ok: false, message: 'id muss eine ganze Zahl sein.' })
    expect(await runTool(tools, 'strict', { id: '7' }, context)).toEqual({ ok: true, data: { n: 7 } })
    const errors: unknown[] = []
    const log = console.error
    console.error = (...args: unknown[]) => errors.push(args)
    try {
      expect(await runTool(tools, 'broken', {}, context)).toEqual({ ok: false, message: 'Beim Lesen der Daten ist ein Fehler aufgetreten.' })
    }
    finally {
      console.error = log
    }
    expect(errors).toHaveLength(1)
  })

  it('offers tools that write only on connections allowed to create drafts', async () => {
    const draft: ToolDef<null> = { name: 'draft', title: 'd', description: 'd', area: 'sales', writes: true, inputSchema: objectSchema(), run: async () => ({ id: 1 }) }
    const all = [...tools, draft]
    expect(toolList(all, ['sales']).map(t => t.name)).not.toContain('draft')
    const listed = toolList(all, ['sales'], true).find(t => t.name === 'draft')
    expect(listed?.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false, idempotentHint: false })
    expect(toolList(all, ['purchasing'], true).map(t => t.name)).not.toContain('draft')
    expect(await runTool(all, 'draft', {}, { user, services: null })).toEqual({ ok: false, message: 'Unbekanntes Tool: draft' })
    expect(await runTool(all, 'draft', {}, { user, services: null, drafts: true })).toEqual({ ok: true, data: { id: 1 } })
  })

  it('checks arguments', () => {
    const args = new Args({ d: '2026-12-02', bad: '2026-13-45', n: 5, s: ' x ', e: 'open', b: true })
    expect(args.date('d')).toBe('2026-12-02')
    expect(() => args.date('bad')).toThrow(ToolInputError)
    expect(args.int('n', { max: 5 })).toBe(5)
    expect(() => args.int('n', { max: 4 })).toThrow(ToolInputError)
    expect(args.string('s')).toBe('x')
    expect(args.string('missing')).toBeNull()
    expect(() => args.requiredString('missing')).toThrow(ToolInputError)
    expect(args.oneOf('e', ['open', 'paid'])).toBe('open')
    expect(() => args.oneOf('e', ['paid'])).toThrow(ToolInputError)
    expect(args.boolean('b')).toBe(true)
  })
})

describe('tool results with files', () => {
  it('puts files after the data', async () => {
    const tool: ToolDef<null> = { name: 'doc', title: 'd', description: 'd', area: 'user', inputSchema: objectSchema(), run: async () => new WithContent({ name: 'a.png' }, [{ type: 'image', data: 'AA==', mimeType: 'image/png' }]) }
    const outcome = await runTool([tool], 'doc', {}, { user: { id: 1, username: 'a', firstName: null, lastName: null, roles: [] }, services: null })
    expect(toolResult(outcome)).toEqual({
      content: [{ type: 'text', text: '{"name":"a.png"}' }, { type: 'image', data: 'AA==', mimeType: 'image/png' }], structuredContent: { name: 'a.png' },
    })
  })
})
