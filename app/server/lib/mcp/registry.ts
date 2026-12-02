import type { ToolDef } from './tools'
import { whoami } from './tools'

/** The services the tools read with: the ERP of the request (server/utils/erp.ts). */
export type ErpServices = ReturnType<typeof useErp>

/** Every tool of the MCP server. Which ones a user gets depends on their roles (tools.ts). */
export const TOOLS: ToolDef<ErpServices>[] = [whoami as ToolDef<ErpServices>]
