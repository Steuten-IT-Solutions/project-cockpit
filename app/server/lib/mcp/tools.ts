import { type Area, canAccess, type Role, ROLES } from '#shared/lib/access'
import type { ContentItem, ToolInfo, ToolOutcome } from './protocol'

// The tools of the MCP server and what they share: the definition, the check of the arguments
// and the role check. Each tool names the area of the ERP it reads (shared/lib/access.ts), so
// a user with the role Verkauf gets only the sales tools, exactly like the pages in the browser.
// Most tools only read. The few that write (writes: true) create drafts, enter incoming invoices or fill in what is missing, and
// only for a connection the user allowed to do so on the consent page (scope erp:draft). Two of them
// correct incoming invoices (changes: true). The article tools
// (catalog: true) also change existing articles and price lists; they need a box of their own
// on the consent page (scope erp:catalog).

/** Who calls, and the services a tool may use (the ERP's repositories, given by the route). */
export interface ToolContext<S> {
  user: { id: number, username: string, firstName: string | null, lastName: string | null, roles: Role[] }
  services: S
  /** Whether this connection may create drafts (scope erp:draft); missing means no. */
  drafts?: boolean
  /** Whether this connection may change articles and price lists (scope erp:catalog); missing means no. */
  catalog?: boolean
  /** Makes a one-time token to send one file to `url` (server/routes/mcp/upload.post.ts). */
  uploadLink?: () => Promise<{ url: string, token: string, expiresAt: string }>
}

export interface ToolDef<S> extends ToolInfo {
  area: Area
  /** Creates something (a draft or a new record), or changes one when `changes` is set as well. */
  writes?: true
  /** Changes what is already entered, so Claude asks the user before each call. */
  changes?: true
  /** Creates or changes articles and price lists: needs scope erp:catalog instead of erp:draft. */
  catalog?: true
  run: (args: Args, context: ToolContext<S>) => Promise<Record<string, unknown> | WithContent>
}

/** A tool result that carries more than data, e.g. the text and the file of a PDF. */
export class WithContent {
  constructor(readonly data: Record<string, unknown>, readonly content: ContentItem[]) {}
}

/** A wrong argument; the message goes back to Claude, so it can try again. */
export class ToolInputError extends Error {}

/** Whether a user with these roles may use the tool on a connection with or without drafts and articles. */
function usable<S>(tool: ToolDef<S>, roles: Role[], drafts: boolean, catalog: boolean): boolean {
  if (!canAccess(roles, tool.area)) return false
  if (tool.catalog === true) return catalog
  return tool.writes !== true || drafts
}

/**
 * The tools the roles and the connection open, as tools/list shows them. The annotations tell
 * Claude which tools only read; it then asks the user before a tool that writes.
 */
export function toolList<S>(tools: ToolDef<S>[], roles: Role[], drafts = false, catalog = false): ToolInfo[] {
  return tools.filter(t => usable(t, roles, drafts, catalog)).map(t => ({
    name: t.name,
    title: t.title,
    description: t.description,
    inputSchema: t.inputSchema,
    annotations: t.catalog === true || t.changes === true
      // Changes or deletes existing records, so destructive: Claude asks first.
      ? { title: t.title, readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false }
      : t.writes === true
      // Creating twice makes two drafts, so not idempotent; nothing existing is changed, so not destructive.
      ? { title: t.title, readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }
      : { title: t.title, readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }))
}

/**
 * Runs a tool the user may use. Wrong arguments come back as a readable error; anything else
 * is logged and answered with a general message (no internals to the client).
 */
export async function runTool<S>(tools: ToolDef<S>[], name: string, raw: Record<string, unknown>, context: ToolContext<S>): Promise<ToolOutcome> {
  const tool = tools.find(t => t.name === name)
  if (tool === undefined || !usable(tool, context.user.roles, context.drafts === true, context.catalog === true)) return { ok: false, message: `Unbekanntes Tool: ${name}` }
  try {
    const result = await tool.run(new Args(raw), context)
    return result instanceof WithContent ? { ok: true, data: result.data, content: result.content } : { ok: true, data: result }
  }
  catch (e) {
    if (e instanceof ToolInputError) return { ok: false, message: e.message }
    console.error(`[cockpit mcp] ${name}:`, (e as Error).message)
    return { ok: false, message: tool.writes === true ? 'Beim Speichern ist ein Fehler aufgetreten.' : 'Beim Lesen der Daten ist ein Fehler aufgetreten.' }
  }
}

/** JSON Schema of an object with the given properties (none required unless listed). */
export function objectSchema(properties: Record<string, unknown> = {}, required: string[] = []): Record<string, unknown> {
  return { type: 'object', properties, ...(required.length > 0 ? { required } : {}), additionalProperties: false }
}

/** Reads and checks the arguments of a call. Unknown arguments are ignored. */
export class Args {
  constructor(private readonly raw: Record<string, unknown>) {}

  string(name: string): string | null {
    const value = this.raw[name]
    if (value === undefined || value === null || value === '') return null
    if (typeof value !== 'string') throw new ToolInputError(`${name} muss ein Text sein.`)
    return value.trim().slice(0, 200)
  }

  requiredString(name: string): string {
    const value = this.string(name)
    if (value === null) throw new ToolInputError(`${name} fehlt.`)
    return value
  }

  int(name: string, options: { min?: number, max?: number } = {}): number | null {
    const value = this.raw[name]
    if (value === undefined || value === null || value === '') return null
    const n = typeof value === 'string' && /^-?\d+$/.test(value.trim()) ? Number(value) : value
    if (typeof n !== 'number' || !Number.isInteger(n)) throw new ToolInputError(`${name} muss eine ganze Zahl sein.`)
    if (options.min !== undefined && n < options.min) throw new ToolInputError(`${name} muss mindestens ${options.min} sein.`)
    if (options.max !== undefined && n > options.max) throw new ToolInputError(`${name} darf höchstens ${options.max} sein.`)
    return n
  }

  id(name: string): number {
    const value = this.int(name, { min: 1 })
    if (value === null) throw new ToolInputError(`${name} fehlt.`)
    return value
  }

  /** A calendar day YYYY-MM-DD. */
  date(name: string): string | null {
    const value = this.string(name)
    if (value === null) return null
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`))) {
      throw new ToolInputError(`${name} muss ein Datum im Format JJJJ-MM-TT sein.`)
    }
    return value
  }

  oneOf<T extends string>(name: string, values: readonly T[]): T | null {
    const value = this.string(name)
    if (value === null) return null
    if (!(values as readonly string[]).includes(value)) throw new ToolInputError(`${name} muss einer dieser Werte sein: ${values.join(', ')}.`)
    return value as T
  }

  /** All arguments, for the tools that hand them to the ERP's form checks (server/lib/erp/input.ts). */
  all(): Record<string, unknown> {
    return { ...this.raw }
  }

  boolean(name: string): boolean | null {
    const value = this.raw[name]
    if (value === undefined || value === null) return null
    if (typeof value !== 'boolean') throw new ToolInputError(`${name} muss true oder false sein.`)
    return value
  }
}

/** The tool every user has: who is connected, with which roles. Also the first test of a connection. */
export const whoami: ToolDef<unknown> = {
  name: 'whoami',
  title: 'Angemeldeter Benutzer',
  description: 'Zeigt, als welcher Cockpit-Benutzer Claude verbunden ist und welche Rollen (Rechte) er hat.',
  area: 'user',
  inputSchema: objectSchema(),
  run: async (_args, { user }) => ({
    username: user.username,
    firstName: user.firstName,
    lastName: user.lastName,
    roles: user.roles.map(r => ({ role: r, label: ROLES[r].label, description: ROLES[r].description })),
  }),
}
