import { createHmac, randomBytes } from 'node:crypto'
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Crypto, deriveAppKey } from '../../server/lib/crypto'
import type { BugReport } from '../../shared/lib/bugReports'
import { loggedIn } from './client'
import { APP_KEY, BASE, resetDatabase, sql, startServer, stopServer } from './setup'

// The status subdomain end to end against MariaDB, with the expectations of the PHP
// cockpit's tests (tests/Unit/StatusFormat2Test.php, StatusReportTest.php, BugReportTest.php,
// ReleaseTest.php). Apache forwards status.steuten-it-solutions.de/<path> to /_receiver/<path>.

const ORG = 'Org'
const ID = '0123456789abcdef0123456789abcdef'
const SECRET = 'a'.repeat(64)
const WEBHOOK_SECRET = 'webhook-secret-with-at-least-32-chars'
const HOST = '127.0.0.1:3999'
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAQAAAADCAIAAAA7ljmRAAAACXBIWXMAAA7EAAAOxAGVKw4bAAAADElEQVQImWNgIAoAAAAnAAGfWjwcAAAAAElFTkSuQmCC'
const dir = mkdtempSync(join(tmpdir(), 'cockpit-receiver-'))
const mails = join(dir, 'mails.txt')
const now = () => Math.floor(Date.now() / 1000)
const nonce = () => randomBytes(8).toString('hex')
const signature = (body: string, secret: string) => `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`

function heartbeat(o: Record<string, unknown> = {}) {
  return {
    format: 2, installation: ID, kompanie: `${ORG}/kompanie-musterstadt`, version: '1.4.0.3', variant: 'standalone', php: '8.3', database: 'sqlite',
    kind: 'heartbeat', checks: { updates: 'ok', gallery: 'error' }, errors: { GALLERY_SYNC: 2 }, cron: { kind: 'real', last: now() - 300 },
    features: ['events', 'gallery'], update: { ok: true, at: now() - 3600, to: '1.4.0.3' }, updateCheckOk: true, sent: now() - 5, nonce: nonce(), ...o,
  }
}

/** POSTs a report; signs it with `secret` unless that is null. Returns status and the JSON "code". */
async function post(path: string, payload: unknown, secret: string | null = SECRET, headers: Record<string, string> = {}) {
  const body = typeof payload === 'string' ? payload : JSON.stringify(payload)
  const response = await fetch(`${BASE}/_receiver${path}`, {
    method: 'POST', body, headers: { 'content-type': 'application/json', ...(secret === null ? {} : { 'x-kompanie-signature': signature(body, secret) }), ...headers },
  })
  const data = await response.json() as Record<string, unknown>
  return [response.status, String(data.code ?? (data.duplicate ? 'duplicate' : ''))] as const
}

describe('receiver', () => {
  beforeAll(async () => {
    const sendmail = join(dir, 'sendmail')
    writeFileSync(sendmail, `#!/bin/sh\ncat >> '${mails}'\n`)
    chmodSync(sendmail, 0o755)
    await resetDatabase()
    await startServer({
      NUXT_RECEIVER_HOST: HOST,
      NUXT_STATUS_REPORTS_ORG: ORG,
      NUXT_BASE_URL: 'https://cockpit.example.org',
      NUXT_ALERTS_EMAIL: 'ops@example.org',
      NUXT_ALERTS_FROM: 'Cockpit <noreply@example.org>',
      NUXT_MAIL_SENDMAIL: sendmail,
      NUXT_GITHUB_CLIENT_ID: 'Iv23test',
      NUXT_GITHUB_PRIVATE_KEY_FILE: '/nonexistent/key.pem',
      NUXT_GITHUB_ACCOUNTS: ORG,
      NUXT_GITHUB_API_BASE: 'http://127.0.0.1:9',
      NUXT_RELEASES_REPO: `${ORG}/Kompanie-App-Template`,
      NUXT_RELEASES_WEBHOOK_SECRET: WEBHOOK_SECRET,
    })
  }, 60000)
  afterAll(() => {
    stopServer()
    rmSync(dir, { recursive: true, force: true })
  })

  it('answers 404 JSON with strict headers for anything else', async () => {
    const response = await fetch(`${BASE}/_receiver/`)
    expect(response.status).toBe(404)
    expect(await response.json()).toEqual({ error: 'not found' })
    expect(response.headers.get('content-type')).toBe('application/json; charset=utf-8')
    expect(response.headers.get('content-security-policy')).toBe('default-src \'none\'; frame-ancestors \'none\'')
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(response.headers.get('set-cookie')).toBeNull()
    expect((await fetch(`${BASE}/_receiver/other`, { method: 'POST', body: '{}' })).status).toBe(404)
  })

  it('answers only for the status host', async () => {
    const status = await new Promise<number>((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port: 3999, path: '/_receiver/', method: 'POST', headers: { host: 'cockpit.example.org' } }, res => resolve(res.statusCode ?? 0))
      req.on('error', reject)
      req.end(JSON.stringify(heartbeat({ key: SECRET })))
    })
    expect(status).toBe(404)
  })

  it('trusts on first use and checks signatures (format 2)', async () => {
    expect(await post('/', heartbeat())).toEqual([409, 'unknown_installation'])
    expect(await post('/', heartbeat({ key: SECRET }), 'b'.repeat(64))).toEqual([401, 'bad_signature'])
    expect(await sql('SELECT id FROM installations')).toEqual([])
    expect(await post('/', heartbeat({ key: SECRET }))).toEqual([201, ''])
    const [row] = await sql('SELECT secret_enc, checks, errors, features, last_heartbeat IS NOT NULL AS beat FROM installations WHERE id = ?', [ID]) as Record<string, unknown>[]
    expect(row!.secret_enc).not.toBe(SECRET)
    expect(new Crypto(deriveAppKey(APP_KEY)).decrypt(String(row!.secret_enc))).toBe(SECRET)
    expect([row!.checks, row!.errors, row!.features, row!.beat]).toEqual(['{"updates":"ok","gallery":"error"}', '{"GALLERY_SYNC":2}', 'events,gallery', 1])

    // Later reports: the stored secret decides; another key never replaces it.
    expect(await post('/', heartbeat({ kind: 'event', event: 'UPDATE_FAILED', detail: 'download_http_503' }))).toEqual([201, ''])
    const other = 'c'.repeat(64)
    expect(await post('/', heartbeat({ key: other }), other)).toEqual([401, 'bad_signature'])
    expect(await post('/', heartbeat(), null)).toEqual([401, 'bad_signature'])
    // The signature proves the installation: a renamed company repository is taken over.
    expect(await post('/', heartbeat({ kompanie: `${ORG}/kompanie-neu` }))).toEqual([201, ''])
    expect(await sql('SELECT kompanie FROM installations')).toEqual([{ kompanie: `${ORG}/kompanie-neu` }])
    expect(await sql('SELECT code, detail FROM status_events')).toEqual([{ code: 'UPDATE_FAILED', detail: 'download_http_503' }])
    expect(await sql('SELECT COUNT(*) AS n FROM status_heartbeats')).toEqual([{ n: 2 }])

    // An app marked as a test system says so in every report, and no longer once the mark is gone.
    const marked = async () => (await sql('SELECT test_system FROM installations WHERE id = ?', [ID]) as Record<string, unknown>[])[0]!.test_system
    expect(await marked()).toBe(0)
    expect(await post('/', heartbeat({ test: true }))).toEqual([201, ''])
    expect(await marked()).toBe(1)
    expect(await post('/', heartbeat())).toEqual([201, ''])
    expect(await marked()).toBe(0)
  })

  it('blocks replays', async () => {
    const payload = heartbeat()
    expect(await post('/', payload)).toEqual([201, ''])
    expect(await post('/', payload)).toEqual([409, 'replay'])
    expect(await post('/', heartbeat({ sent: now() - 601 }))).toEqual([409, 'replay'])
    expect(await post('/', heartbeat({ sent: now() + 601 }))).toEqual([409, 'replay'])
  })

  it('notes refused reports of a known installation for the cockpit warning', async () => {
    const refused = async () => (await sql('SELECT rejected_code AS code, rejected_at >= last_seen AS latest FROM installations WHERE id = ?', [ID]))[0]
    expect(await post('/', heartbeat({ sent: now() - 601 }))).toEqual([409, 'replay'])
    expect(await refused()).toEqual({ code: 'clock', latest: 1 })
    expect(await post('/', heartbeat({ kompanie: 'Fremde/kompanie' }))).toEqual([400, 'invalid'])
    expect(await refused()).toEqual({ code: 'invalid:kompanie', latest: 1 })
    expect(await post('/', heartbeat({ key: 'not-hex' }))).toEqual([400, 'invalid'])
    expect(await refused()).toEqual({ code: 'invalid:key', latest: 1 })
    expect(await post('/', heartbeat(), 'b'.repeat(64))).toEqual([401, 'bad_signature'])
    expect(await refused()).toEqual({ code: 'signature', latest: 1 })
    // An unknown installation writes nothing.
    expect(await post('/', heartbeat({ installation: 'f'.repeat(32), sent: 'gestern' }))).toEqual([400, 'invalid'])
    expect(await sql('SELECT COUNT(*) AS n FROM installations WHERE id = ?', ['f'.repeat(32)])).toEqual([{ n: 0 }])
    // An accepted report is newer again (same second counts as accepted).
    await new Promise(resolve => setTimeout(resolve, 1100))
    expect(await post('/', heartbeat())).toEqual([201, ''])
    expect(await refused()).toEqual({ code: 'signature', latest: 0 })
  })

  it('stores usage figures of format 3 per day', async () => {
    const usage = { users: 42, active: { d1: 12, d7: 30, d30: 38 }, areas: { app: 20, events: 35 } }
    expect(await post('/', heartbeat({ format: 3, usage }))).toEqual([201, ''])
    const [row] = await sql('SELECT usage_counts FROM installations WHERE id = ?', [ID]) as { usage_counts: string }[]
    expect(JSON.parse(row!.usage_counts)).toEqual({ users: 42, d1: 12, d7: 30, d30: 38, areas: { app: 20, events: 35 } })
    expect(await sql('SELECT users, d1, d7, d30, areas FROM status_usage')).toEqual([{ users: 42, d1: 12, d7: 30, d30: 38, areas: '{"app":20,"events":35}' }])
    // Unreadable figures count as none: the heartbeat is kept, the figures of the day stay as they were.
    expect(await post('/', heartbeat({ format: 3, usage: { ...usage, users: -1 } }))).toEqual([201, ''])
    expect(await sql('SELECT users FROM status_usage')).toEqual([{ users: 42 }])
  })

  it('lets only companies with a repository register', async () => {
    await sql(`INSERT INTO projects (id, full_name, owner, name, html_url, is_private, is_archived, is_fork, default_branch, synced_at) VALUES (1, '${ORG}/Kompanie-B', '${ORG}', 'Kompanie-B', 'https://github.com/${ORG}/Kompanie-B', 1, 0, 0, 'main', UTC_TIMESTAMP())`)
    expect(await post('/', heartbeat({ installation: 'e'.repeat(32), kompanie: `${ORG}/erfunden`, key: SECRET }))).toEqual([403, 'unknown_company'])
    expect(await post('/', heartbeat({ installation: 'e'.repeat(32), kompanie: `${ORG}/kompanie-b`, key: SECRET }))).toEqual([201, ''])
  })

  it('answers with the signed maintenance contract of the company', async () => {
    const id = '9'.repeat(32)
    const secret = 'd'.repeat(64)
    await sql(`INSERT INTO projects (id, full_name, owner, name, html_url, is_private, is_archived, is_fork, default_branch, synced_at) VALUES (2, '${ORG}/kompanie-c', '${ORG}', 'kompanie-c', 'https://github.com/${ORG}/kompanie-c', 0, 0, 0, 'main', UTC_TIMESTAMP())`)
    const send = async (payload: Record<string, unknown>) => {
      const body = JSON.stringify(payload)
      const response = await fetch(`${BASE}/_receiver/`, { method: 'POST', body, headers: { 'content-type': 'application/json', 'x-kompanie-signature': signature(body, secret) } })
      const text = await response.text()
      // The app checks the answer with its own secret before trusting it.
      expect(response.headers.get('x-cockpit-signature')).toBe(signature(text, secret))
      return JSON.parse(text) as Record<string, unknown>
    }
    const first = heartbeat({ installation: id, kompanie: `${ORG}/kompanie-c`, key: secret })
    expect(await send(first)).toEqual({ ok: true, nonce: first.nonce, maintenance: null })

    await sql(`INSERT INTO customers (id, kind, name, street, postcode, city, country, created_at) VALUES (9, 'business', 'Kompanie C', 'Weg 1', '40668', 'Meerbusch', 'DE', UTC_TIMESTAMP())`)
    await sql(`INSERT INTO subscriptions (id, customer_id, project_id, name, interval_months, next_date, end_date, note, active, maintenance, renews, created_at, updated_at)
      VALUES (4, 9, 2, 'Wartung', 12, '2027-01-01', NULL, NULL, 1, 1, 1, UTC_TIMESTAMP(), UTC_TIMESTAMP())`)
    await sql(`INSERT INTO subscription_lines (subscription_id, position, name, quantity_milli, unit, unit_price_cents, vat_rate, discount_bp) VALUES (4, 1, 'Wartung jährlich', 1000, 'LS', 12000, 0, 0)`)
    const second = heartbeat({ installation: id, kompanie: `${ORG}/kompanie-c` })
    expect(await send(second)).toEqual({
      ok: true, nonce: second.nonce, maintenance: { until: '2026-12-31', renewal: { date: '2027-01-01', months: 12, amountCents: 12000, currency: 'EUR' } },
    })
    await sql('UPDATE subscriptions SET renews = 0 WHERE id = 4')
    expect((await send(heartbeat({ installation: id, kompanie: `${ORG}/kompanie-c` }))).maintenance).toEqual({ until: '2026-12-31', renewal: null })
    // Free without end: no contract in the answer, the app shows "unbefristet" from the update list.
    await sql('UPDATE subscriptions SET free = 1 WHERE id = 4')
    expect((await send(heartbeat({ installation: id, kompanie: `${ORG}/kompanie-c` }))).maintenance).toBeNull()
  })

  it('accepts format 1 unsigned', async () => {
    const report = { format: 1, kompanie: `${ORG}/kompanie-alt`, version: '1.3.0.0', variant: 'wordpress', php: '8.2', database: 'mysql', updateCheckOk: true, sent: now() - 60 }
    const response = await fetch(`${BASE}/_receiver/`, { method: 'POST', body: JSON.stringify(report) })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ok: true })
    expect(await sql('SELECT kompanie, variant, version, php, db_driver, update_ok, update_check_ok FROM status_reports')).toEqual([
      { kompanie: `${ORG}/kompanie-alt`, variant: 'wordpress', version: '1.3.0.0', php: '8.2', db_driver: 'mysql', update_ok: null, update_check_ok: 1 },
    ])
  })

  describe('bug reports', () => {
    const installation = 'f'.repeat(32)
    const report = (o: Record<string, unknown> = {}, r: Record<string, unknown> = {}) => ({
      format: 1, installation, kompanie: `${ORG}/kompanie-b`, sent: now() - 5, nonce: nonce(),
      report: {
        id: randomBytes(16).toString('hex'), description: 'Der Knopf geht nicht\nZweite Zeile', expected: 'Dass er geht', page: '#/termine',
        version: '1.4.0.3', variant: 'standalone', userAgent: 'Mozilla/5.0 (Test)', role: 'Mitglied', name: null, lastError: null, created: now() - 60, ...r,
      },
      screenshot: null,
      ...o,
    })

    it('learns the secret from the first report and stores the screenshot', async () => {
      expect(await post('/reports', report())).toEqual([409, 'unknown_installation'])
      const first = report({ key: SECRET, screenshot: { type: 'image/png', data: PNG } }, { name: 'Max' })
      expect(await post('/reports', first)).toEqual([201, ''])
      const [row] = await sql('SELECT kompanie, payload, screenshot, screenshot_type FROM bug_reports') as Record<string, unknown>[]
      expect(row!.screenshot_type).toBe('image/png')
      expect(Buffer.from(row!.screenshot as Buffer).toString('base64')).toBe(PNG)
      expect(JSON.parse(String(row!.payload))).toMatchObject({ description: 'Der Knopf geht nicht\nZweite Zeile', name: 'Max', variant: 'standalone' })
      // Sent again because the app missed the answer: no second report.
      expect(await post('/reports', { ...first, nonce: nonce() })).toEqual([200, 'duplicate'])
      expect(await sql('SELECT COUNT(*) AS n FROM bug_reports')).toEqual([{ n: 1 }])
      // The learned secret decides from now on.
      expect(await post('/reports', report({ key: 'c'.repeat(64) }), 'c'.repeat(64))).toEqual([401, 'bad_signature'])
      expect(await post('/reports', report())).toEqual([201, ''])
    })

    it('accepts a large screenshot and refuses an oversized body', async () => {
      // A PNG header followed by filler: about 2.6 MB of base64, under MAX_BODY (3 MB).
      const png = Buffer.concat([Buffer.from(PNG, 'base64'), Buffer.alloc(1_900_000)])
      expect(await post('/reports', report({ screenshot: { type: 'image/png', data: png.toString('base64') } }))).toEqual([201, ''])
      const response = await fetch(`${BASE}/_receiver/reports`, { method: 'POST', body: ' '.repeat(3_000_001) })
      expect(response.status).toBe(413)
    })

    it('shows reports only to super users, marks them done and really deletes them', async () => {
      expect((await fetch(`${BASE}/api/bug-reports`)).status).toBe(401)
      const client = await loggedIn()
      const get = async () => (await (await client.request('/api/bug-reports')).json() as { reports: BugReport[] }).reports
      const all = await get()
      expect(all).toHaveLength(3)
      const named = all.find(r => r.name === 'Max')!
      expect(named).toMatchObject({ hasScreenshot: true, doneAt: null, description: 'Der Knopf geht nicht\nZweite Zeile' })
      const shot = await client.request(`/api/bug-reports/${named.id}/screenshot`)
      expect(shot.headers.get('content-type')).toBe('image/png')
      expect(Buffer.from(await shot.arrayBuffer()).toString('base64')).toBe(PNG)
      expect(await (await client.request('/api/badges')).json()).toMatchObject({ bugReports: 3 })
      expect((await client.request(`/api/bug-reports/${named.id}/done`, { method: 'POST' })).status).toBe(200)
      expect(await (await client.request('/api/badges')).json()).toMatchObject({ bugReports: 2 })
      expect((await get()).at(-1)).toMatchObject({ id: named.id })
      expect(await (await client.request('/bug-reports')).text()).toContain('Der Knopf geht nicht')
      expect((await client.request(`/api/bug-reports/${named.id}`, { method: 'DELETE' })).status).toBe(200)
      expect(await sql('SELECT COUNT(*) AS n FROM bug_reports WHERE id = ?', [named.id])).toEqual([{ n: 0 }])
      // The notice about a new report names the club, never the member or the text.
      const mail = readFileSync(mails, 'utf8')
      expect(mail).toContain(`/bug-reports`)
      expect(mail).not.toContain('Max')
      expect(mail).not.toContain('Knopf')
    })

    it('rejects invalid reports', async () => {
      expect(await post('/reports', report({}, { variant: 'other' }))).toEqual([400, 'invalid'])
      expect(await post('/reports', report({ screenshot: { type: 'image/jpeg', data: PNG } }))).toEqual([400, 'invalid'])
      expect(await post('/reports', '{nope')).toEqual([400, 'invalid'])
    })
  })

  describe('GitHub webhook', () => {
    const run = {
      id: 39664542607, name: 'Kompanien abgleichen', display_title: 'Merge pull request #103', event: 'push', status: 'in_progress', conclusion: null,
      head_branch: 'develop', head_sha: 'fa3a5f5491ba2023a2833b808987d0519252f21f', path: '.github/workflows/kompanien-abgleichen.yml',
      html_url: 'https://github.com/Org/Kompanie-App-Template/actions/runs/39664542607', created_at: '2026-10-21T19:46:26Z', updated_at: '2026-10-21T19:46:30Z',
      run_started_at: '2026-10-21T19:46:26Z',
    }
    const deliver = async (event: string, payload: unknown, secret = WEBHOOK_SECRET) => {
      const body = JSON.stringify(payload)
      const response = await fetch(`${BASE}/_receiver/github`, {
        method: 'POST', body, headers: { 'x-github-event': event, 'x-hub-signature-256': signature(body, secret) },
      })
      return response.status
    }

    it('checks the signature and the repository', async () => {
      expect(await deliver('workflow_run', { repository: { full_name: 'Org/Kompanie-App-Template' }, workflow_run: run }, 'wrong-secret-with-at-least-32-chars!')).toBe(401)
      expect(await deliver('ping', { zen: 'Keep it logically awesome.' })).toBe(200)
      expect(await deliver('workflow_run', { repository: { full_name: 'Org/other' }, workflow_run: run })).toBe(200)
      expect(await sql('SELECT id FROM release_runs')).toEqual([])
    })

    it('records runs and publishing jobs', async () => {
      expect(await deliver('workflow_run', { repository: { full_name: 'org/kompanie-app-template' }, workflow_run: run })).toBe(200)
      expect(await sql('SELECT workflow, channel, status, publishing FROM release_runs')).toEqual([{ workflow: 'sync', channel: 'early', status: 'in_progress', publishing: null }])
      expect(await deliver('workflow_job', { repository: { full_name: 'Org/Kompanie-App-Template' }, workflow_job: { run_id: run.id, name: 'veroeffentlichen (Org/kompanie-b) / build', conclusion: null } })).toBe(200)
      expect(await sql('SELECT publishing FROM release_runs')).toEqual([{ publishing: 1 }])
      // An older delivery does not restore an older state.
      expect(await deliver('workflow_run', { repository: { full_name: 'Org/Kompanie-App-Template' }, workflow_run: { ...run, status: 'completed', conclusion: 'success', updated_at: '2026-10-21T19:50:00Z' } })).toBe(200)
      expect(await deliver('workflow_run', { repository: { full_name: 'Org/Kompanie-App-Template' }, workflow_run: run })).toBe(200)
      expect(await sql('SELECT status, conclusion FROM release_runs')).toEqual([{ status: 'completed', conclusion: 'success' }])
    })
  })
})
