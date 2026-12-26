import type { H3Event } from 'h3'
import { GitHubClient } from '../../lib/github/client'
import { switchingMailer } from '../../lib/graph/send'
import { GitHubWebhook, MAX_BODY as WEBHOOK_MAX_BODY } from '../../lib/releases/webhook'
import { ReleaseSync } from '../../lib/releases/sync'
import { BugReportReceiver, MAX_BODY as REPORT_MAX_BODY } from '../../lib/reports/receiver'
import { PushSubscriptionRepository } from '../../lib/repositories/push'
import { FormatOneRepository, IncomingReportRepository, InstallationWriter } from '../../lib/repositories/receiver'
import { ReleaseRepository } from '../../lib/repositories/releases'
import { type Answer, json, MAX_BODY as STATUS_MAX_BODY, Receiver } from '../../lib/status/receiver'
import { Notifier, sendmail } from '../../lib/status/notifier'
import { utc } from '../../lib/time'

// The status subdomain (receiver/index.php in the PHP cockpit). Apache forwards
// https://status.steuten-it-solutions.de/<path> to /_receiver/<path> here:
// - POST /         status reports of the company apps (formats 1–3)
// - POST /reports  bug reports of the company apps
// - POST /github   the GitHub App's webhook (with releases.webhook_secret)
// Everything else answers 404. No sessions, no pages: JSON only.

/** Like receiver/index.php: nothing may embed, sniff or cache these answers. */
const HEADERS: Record<string, string> = {
  'Content-Security-Policy': 'default-src \'none\'; frame-ancestors \'none\'',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex, nofollow',
  'Cache-Control': 'no-store',
  'Strict-Transport-Security': 'max-age=31536000',
  'Content-Type': 'application/json; charset=utf-8',
}

/**
 * The body, but at most limit + 1 bytes: one byte more than allowed, so an oversized
 * request is recognised without keeping all of it. The rest is read and dropped.
 */
async function readCapped(event: H3Event, limit: number): Promise<Buffer> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of event.node.req) {
    const buffer = chunk as Buffer
    if (size <= limit) chunks.push(buffer.subarray(0, limit + 1 - size))
    size += buffer.length
  }
  return Buffer.concat(chunks)
}

/** Work after the answer, so the sender gets it at once; failures only go to the log. */
function afterResponse(job: () => Promise<unknown>): void {
  setImmediate(() => {
    job().catch((e: unknown) => console.error('[cockpit receiver] after response:', e))
  })
}

async function dispatch(event: H3Event, path: string): Promise<Answer> {
  const runtime = useRuntimeConfig(event)
  const config = cockpitConfig(event)
  const method = event.method
  const header = (name: string) => getRequestHeader(event, name) ?? ''
  const now = () => Math.floor(Date.now() / 1000)
  const { crypto, pool, db } = useCockpit(event)

  // Only on the status subdomain, never through the cockpit's own address.
  if (runtime.receiverHost !== '' && getRequestHost(event, { xForwardedHost: false }) !== runtime.receiverHost) {
    return json(404, { error: 'not found' })
  }

  if (path === '/github') {
    const secret = config.releases?.webhookSecret ?? null
    if (config.releases === null || secret === null) return json(404, { error: 'not found' })
    const body = method === 'POST' ? await readCapped(event, WEBHOOK_MAX_BODY) : Buffer.alloc(0)
    const store = new ReleaseRepository(db)
    const [answer, recorded] = await new GitHubWebhook(() => store, config.releases.repo, secret)
      .handle(method, header('x-github-event'), body, header('x-hub-signature-256'))
    // Whether the run publishes and its core version, after the answer (GitHub waits at most 10 s).
    if (recorded && config.github !== null) {
      const github = config.github
      const repo = config.releases.repo
      afterResponse(async () => {
        const key = await readKeyFile(github.privateKeyFile)
        await new ReleaseSync(new GitHubClient(github.clientId, key, github.apiBase), store, repo).complete(now())
      })
    }
    return answer
  }

  const org = config.statusReports?.org ?? null
  const isReport = path === '/reports'
  if (org === null) return json(404, { error: 'not found' })

  if (isReport) {
    if (method !== 'POST') return json(404, { error: 'not found' })
    const body = await readCapped(event, REPORT_MAX_BODY)
    const answer = await new BugReportReceiver(() => new IncomingReportRepository(pool), org, crypto)
      .handle(body, header('x-kompanie-signature'), clientIp(event), now())
    if (answer.status === 201) {
      // The body is valid JSON with a checked company name, or it would not have been accepted.
      const { kompanie } = JSON.parse(body.toString('utf8')) as { kompanie: string }
      afterResponse(async () => {
        const push = await webPush(event)
        const mail = switchingMailer(useErp(event).graph, sendmail(config.mail.sendmail), utc)
        await new Notifier(config.baseUrl, config.alerts === null ? null : { to: config.alerts.email, from: config.alerts.from }, push, push === null ? null : new PushSubscriptionRepository(db), mail)
          .bugReport(kompanie, now())
      })
    }
    return answer
  }

  const body = method === 'POST' ? await readCapped(event, STATUS_MAX_BODY) : Buffer.alloc(0)
  return new Receiver(() => new FormatOneRepository(pool), org, () => new InstallationWriter(pool), crypto)
    .handle(method, path, body, now(), header('x-kompanie-signature'))
}

export default defineEventHandler(async (event) => {
  // /_receiver/reports → /reports, /_receiver/ and /_receiver → /
  const rest = event.path.replace(/^\/_receiver/, '').split('?')[0]!
  const path = rest === '' ? '/' : rest
  let answer: Answer
  try {
    answer = await dispatch(event, path)
  }
  catch (e) {
    // Details go to the server log only.
    console.error('[cockpit receiver]', e)
    answer = json(500, { error: 'internal' })
  }
  setResponseStatus(event, answer.status)
  setResponseHeaders(event, { ...HEADERS, ...answer.headers })
  // Exactly the text the receiver signed (JSON.stringify of the same object).
  return JSON.stringify(answer.body)
})
