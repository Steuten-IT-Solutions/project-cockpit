import { APP_ORDER_TOOLS } from './appOrders'
import { ASSET_TOOLS } from './assets'
import { BANK_TOOLS } from './bank'
import { DRAFT_TOOLS, type ErpWriter } from './drafts'
import { getDocument } from './documents'
import { EUER_TOOLS } from './euer'
import { INBOX_TOOLS } from './inbox'
import { PURCHASING_TOOLS } from './purchasing'
import { SALES_TOOLS } from './sales'
import { SIGNATURE_TOOLS } from './signatures'
import type { ToolDef } from './tools'
import { TRIP_TOOLS } from './trips'
import { UPDATE_KEY_TOOLS } from './updateKeys'
import { VAT_TOOLS } from './vat'
import { whoami } from './tools'

/**
 * Every tool of the MCP server, in the order tools/list shows them. Which ones a user gets
 * depends on their roles and, for the draft tools, on the connection (tools.ts). They use the
 * ERP of the request (server/utils/erp.ts).
 */
export const TOOLS: ToolDef<ErpWriter>[] = [whoami as ToolDef<ErpWriter>, ...SALES_TOOLS, ...SIGNATURE_TOOLS, ...PURCHASING_TOOLS, ...INBOX_TOOLS, getDocument, ...DRAFT_TOOLS, ...ASSET_TOOLS, ...VAT_TOOLS, ...EUER_TOOLS, ...BANK_TOOLS, ...TRIP_TOOLS, ...APP_ORDER_TOOLS, ...UPDATE_KEY_TOOLS]
