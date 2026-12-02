import type { ErpReader } from '../erp/overview'
import { getDocument } from './documents'
import { PURCHASING_TOOLS } from './purchasing'
import { SALES_TOOLS } from './sales'
import type { ToolDef } from './tools'
import { whoami } from './tools'

/**
 * Every tool of the MCP server, in the order tools/list shows them. Which ones a user gets
 * depends on their roles (tools.ts). They read with the ERP of the request (server/utils/erp.ts).
 */
export const TOOLS: ToolDef<ErpReader>[] = [whoami as ToolDef<ErpReader>, ...SALES_TOOLS, ...PURCHASING_TOOLS, getDocument]
