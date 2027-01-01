import { resolve } from 'node:path'
import type { H3Event } from 'h3'
import { linesFromForm, today } from '#shared/lib/erp'
import { InvoiceEngine } from '../lib/erp/engine'
import { subscriptionFromBody, type TimeInput } from '../lib/erp/forms'
import { draftInput, salesInput, timeInput } from '../lib/erp/input'
import { type DraftInput, InvoiceError } from '../lib/erp/invoices'
import type { SignatureServices } from '../lib/erp/signatures'
import type { SalesInput, SalesKind } from '../lib/erp/sales'
import { sendmailSender } from '../lib/erp/mail'
import { MicrosoftGraph } from '../lib/graph/microsoft'
import { switchingSender } from '../lib/graph/send'
import type { CockpitConfig } from '../lib/config'
import type { Crypto } from '../lib/crypto'
import type { Pool } from 'mysql2/promise'
import { MasterData } from '../lib/erp/masterData'
import { utc } from '../lib/time'
import { GitHubClient } from '../lib/github/client'
import { MaintenanceVariableSync, VariableRepository } from '../lib/github/maintenanceVariable'
import { SubscriptionRepository } from '../lib/erp/subscriptions'
import { AnnualRepository, AnnualService } from '../lib/erp/annual'
import { Eric, ericRunner } from '../lib/erp/eric'
import { ElsterRepository, ElsterService } from '../lib/erp/elster'
import { VatRepository } from '../lib/erp/vat'

// Shared services of the ERP routes (server/api/erp). Auto-imported by Nuxt.

let engine: { key: string, instance: InvoiceEngine } | undefined

/** The e-invoice engine; also used by the background jobs, which have no request. */
export function erpEngine(event?: H3Event): InvoiceEngine {
  const runtime = useRuntimeConfig(event)
  // On the server the app runs in <app>/node, so the PHP code (bin/, vendor/) is one level up.
  const phpDir = runtime.erp.phpDir !== '' ? runtime.erp.phpDir : resolve(process.cwd(), '..')
  const phpBinary = runtime.erp.phpBinary !== '' ? runtime.erp.phpBinary : 'php'
  if (engine?.key !== `${phpBinary}\n${phpDir}`) {
    engine = { key: `${phpBinary}\n${phpDir}`, instance: new InvoiceEngine(phpBinary, phpDir) }
  }
  return engine.instance
}

/** ERiC for ELSTER: bin/eric-helper.py lies next to bin/invoice.php (see erpEngine). */
export function useEric(event: H3Event): Eric {
  const runtime = useRuntimeConfig(event)
  return new Eric(ericRunner(runtime.erp.phpDir !== '' ? runtime.erp.phpDir : resolve(process.cwd(), '..')))
}

/** Sending the VAT return over ELSTER (server/lib/erp/elster.ts). */
export function useElster(event: H3Event) {
  const erp = useErp(event)
  const repo = new ElsterRepository(erp.pool, erp.crypto)
  const service = new ElsterService({ repo, vat: new VatRepository(erp.pool), master: erp.master, eric: useEric(event) })
  return { erp, repo, service }
}

/** The yearly returns over ELSTER (server/lib/erp/annual.ts). */
export function useAnnual(event: H3Event) {
  const { erp, repo: elsterRepo, service: elster } = useElster(event)
  const repo = new AnnualRepository(erp.pool, erp.master)
  return { erp, repo, service: new AnnualService({ repo, pool: erp.pool, elsterRepo, elster, master: erp.master, eric: useEric(event) }) }
}

/** Microsoft 365 (Graph): settings, certificates and the client of the Entra app. */
export function microsoftGraph(pool: Pool, crypto: Crypto, config: CockpitConfig): MicrosoftGraph {
  return new MicrosoftGraph(pool, crypto, { login: config.mail.graphLogin, api: config.mail.graphApi })
}

export function useErp(event: H3Event) {
  const { pool, config, crypto } = useCockpit(event)
  const graph = microsoftGraph(pool, crypto, config)
  return {
    pool,
    config,
    crypto,
    master: new MasterData(pool),
    engine: erpEngine(event),
    graph,
    // Through Microsoft 365 when switched on in the settings, else through the server's sendmail.
    mail: switchingSender(graph, sendmailSender(config.mail.sendmail), utc),
    /** Today in the cockpit's time zone (invoice dates are local days). */
    today: () => today(config.timezone),
    now: () => utc(),
    timezone: config.timezone,
  }
}

/** What signing on site needs (server/lib/erp/signatures.ts). */
export function signatureServices(event: H3Event): SignatureServices {
  const { engine, master, timezone, now } = useErp(event)
  return { engine, master, timezone, now }
}

/**
 * The sync of the maintenance contracts to KOMPANIE_WARTUNG (server/lib/github), or null
 * without the github and releases sections. Used by the background jobs and after saving.
 */
export function maintenanceSync(pool: Pool, config: CockpitConfig, key: string): MaintenanceVariableSync | null {
  if (config.github === null || config.releases === null) return null
  return new MaintenanceVariableSync(new GitHubClient(config.github.clientId, key, config.github.apiBase), new VariableRepository(pool),
    () => new SubscriptionRepository(pool).contracts(), config.releases.repo)
}

/**
 * After a recurring invoice was saved or deleted: update KOMPANIE_WARTUNG right away, so a
 * changed contract counts at once. Never fails the save; the background job tries again
 * within 15 minutes and the ERP shows the error. Returns a German note for the message.
 */
export async function syncMaintenanceNow(event: H3Event): Promise<string> {
  const { pool, config } = useErp(event)
  if (config.github === null || config.releases === null) return ''
  try {
    const sync = maintenanceSync(pool, config, await readKeyFile(config.github.privateKeyFile))
    const result = await sync?.run(Math.floor(Date.now() / 1000), utc())
    return result?.changed ? ' Wartungsliste in GitHub aktualisiert.' : ''
  }
  catch (e) {
    console.error('[cockpit erp] maintenance variable:', e)
    return ' Die Wartungsliste in GitHub konnte nicht aktualisiert werden (siehe Wiederkehrende Rechnungen).'
  }
}

/** Answers 422 with the German message. */
export function refuse(message: string): never {
  throw createError({ statusCode: 422, statusMessage: message })
}

/** Turns an InvoiceError into a 422 answer; everything else stays a 500. */
export async function erpAction<T>(action: () => Promise<T>): Promise<T> {
  try {
    return await action()
  }
  catch (e) {
    if (e instanceof InvoiceError) refuse(e.message)
    throw e
  }
}

/** The JSON body as an object ({} if it is none). */
export async function readObject(event: H3Event): Promise<Record<string, unknown>> {
  const body: unknown = await readBody(event).catch(() => null)
  return body !== null && typeof body === 'object' && !Array.isArray(body) ? body as Record<string, unknown> : {}
}

/** Sends a stored file as a download (or inline, e.g. a PDF shown in the browser). */
export function sendFile(event: H3Event, content: Buffer, filename: string, type: string, inline = false) {
  // Received files come from strangers (e-mail, uploads). Shown in the browser, an XML file
  // could carry XHTML with scripts on the cockpit's origin, so it is shown as plain text.
  setResponseHeader(event, 'Content-Type', inline && type === 'application/xml' ? 'text/plain; charset=utf-8' : type)
  setResponseHeader(event, 'X-Content-Type-Options', 'nosniff')
  setResponseHeader(event, 'Content-Length', content.length)
  const safe = filename.replace(/[^\w.-]+/g, '_')
  setResponseHeader(event, 'Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename="${safe}"`)
  return content
}

/** The fields of an invoice draft from the request body; 422 with the German message otherwise. */
export async function readDraft(event: H3Event): Promise<DraftInput> {
  const draft = await draftInput(useErp(event).master, await readObject(event))
  return typeof draft === 'string' ? refuse(draft) : draft
}

/** Choices for the document editors: active customers, projects, the catalog with its price lists, the tax rules. */
export async function editorData(event: H3Event) {
  const { master } = useErp(event)
  const [customers, projects, catalog, settings, paymentTerms] = await Promise.all([master.customers(false), master.projects(), master.catalogWithPrices(false), master.settings(), master.paymentTerms()])
  return {
    customers: customers.map(c => ({ id: c.id, name: c.name, email: c.email, projectId: c.projectId, contactName: c.contactName, paymentTermId: c.paymentTermId, categoryId: c.categoryId })),
    // For the invoice form: a customer's payment term fills payment period and Skonto.
    paymentTerms,
    projects,
    catalog,
    smallBusiness: settings?.smallBusiness ?? true,
    paymentDays: settings?.paymentDays ?? 14,
    hasSettings: settings !== null,
  }
}

/** A recurring invoice from the request body; 422 with the German message otherwise. */
export async function readSubscription(event: H3Event) {
  const { master } = useErp(event)
  const body = await readObject(event)
  const [settings, customers, projects] = await Promise.all([master.settings(), master.customerIds(), master.projects()])
  const subscription = subscriptionFromBody(body, { customers, projects: projects.map(p => p.id) })
  if (typeof subscription === 'string') refuse(subscription)
  const lines = linesFromForm(body.lines, settings?.smallBusiness ?? true)
  if (typeof lines === 'string') refuse(lines)
  return { subscription, lines }
}

/** A quote or order from the request body; 422 with the German message otherwise. */
export async function readSales(event: H3Event): Promise<SalesInput & { kind: SalesKind }> {
  const sales = await salesInput(useErp(event).master, await readObject(event))
  return typeof sales === 'string' ? refuse(sales) : sales
}

/** A time entry from the request body; 422 with the German message otherwise. */
export async function readTimeEntry(event: H3Event): Promise<TimeInput> {
  const { master, pool } = useErp(event)
  const entry = await timeInput(master, pool, await readObject(event))
  return typeof entry === 'string' ? refuse(entry) : entry
}
