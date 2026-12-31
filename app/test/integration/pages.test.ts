import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type Client, loggedIn } from './client'
import { addMonths } from '../../shared/lib/erp'
import { resetDatabase, sql, startServer, stopServer } from './setup'

// Costs (from incoming invoices), alerts, installations and push subscriptions through the API.

const INSTALLATION = 'b'.repeat(32)

describe('costs, alerts, installations', () => {
  let client: Client

  beforeAll(async () => {
    await resetDatabase()
    const now = new Date().toISOString().slice(0, 19).replace('T', ' ')
    await sql(`INSERT INTO projects (id, full_name, owner, name, html_url, is_private, is_archived, is_fork, default_branch, synced_at) VALUES (5, 'Org/p', 'Org', 'p', 'https://github.com/Org/p', 0, 0, 0, 'main', ?)`, [now])
    await sql(`INSERT INTO installations (id, kompanie, variant, secret_enc, version, php, db_driver, cron_kind, checks, errors, details, features, update_check_ok, usage_counts, first_seen, last_seen)
      VALUES (?, 'Org/p', 'wordpress', 'secret', '1.0.0', '8.3', 'mysql', 'wp', '{}', '[]', NULL, '', 1, '{"users":3,"d1":1,"d7":2,"d30":3,"areas":{"news":2}}', ?, ?)`, [INSTALLATION, now, now])
    await sql(`INSERT INTO status_events (installation_id, code, detail, version, received_at) VALUES (?, 'DB_ERROR', NULL, '1.0.0', ?)`, [INSTALLATION, now])
    await sql(`INSERT INTO alerts (installation_id, kompanie, variant, alert_key, detail, opened_at, last_seen_at) VALUES (?, 'Org/p', 'wordpress', 'silent', 'still', ?, ?)`, [INSTALLATION, now, now])
    await startServer()
    client = await loggedIn()
  }, 60000)
  afterAll(stopServer)

  it('derives the costs from the incoming invoices', async () => {
    // Two monthly invoices of one supplier for project 5 (gross 11,90 €, then 12,10 €) and
    // a credit note without a project; a discarded invoice counts for nothing.
    const today = new Date().toISOString().slice(0, 10)
    const first = addMonths(today, -2)
    const second = addMonths(today, -1)
    await sql(`INSERT INTO suppliers (id, name, created_at) VALUES (7, 'Hoster', NOW())`)
    const invoice = (id: number, kind: string, status: string, date: string, net: number, gross: number) => sql(`INSERT INTO incoming_invoices
      (id, supplier_id, status, kind, number, issue_date, net_cents, tax_cents, gross_cents, category, format, file_name, file_type, file_sha256, created_at, updated_at)
      VALUES (?, 7, ?, ?, ?, ?, ?, ?, ?, 'hosting', 'other', 'x.pdf', 'application/pdf', ?, NOW(), NOW())`,
    [id, status, kind, `N-${id}`, date, net, gross - net, gross, String(id).repeat(64).slice(0, 64)])
    await invoice(1, 'invoice', 'paid', first, 1000, 1190)
    await invoice(2, 'invoice', 'open', second, 1017, 1210)
    await invoice(3, 'credit', 'open', second, 100, 119)
    await invoice(4, 'invoice', 'discarded', second, 9000, 9000)
    await sql('INSERT INTO incoming_invoice_projects (incoming_invoice_id, project_id, share_bp) VALUES (1, 5, 10000), (2, 5, 10000)')

    type Page = { summary: { total: number, byProject: { key: string, cents: number }[] }, recurring: { supplierName: string, intervalMonths: number, monthlyCents: number, missing: boolean }[] }
    const sums = new Map<number, number>()
    for (const [date, cents] of [[first, 1190], [second, 1210 - 119]] as const) {
      sums.set(Number(date.slice(0, 4)), (sums.get(Number(date.slice(0, 4))) ?? 0) + cents)
    }
    for (const [year, total] of sums) {
      const page = await client.json<Page>(`/api/costs?year=${year}`)
      expect(page.summary.total).toBe(total)
    }
    const page = await client.json<Page>('/api/costs')
    // Credit notes do not make a supplier recurring, but invoices do: on average 12,00 €.
    expect(page.recurring).toMatchObject([{ supplierName: 'Hoster', intervalMonths: 1, monthlyCents: 1200, missing: false }])

    const project = await client.json<{ costs: { yearCents: number, recurring: { monthlyCents: number }[] } }>('/api/projects/5')
    expect(project.costs.recurring).toMatchObject([{ monthlyCents: 1200 }])
    const thisYear = today.slice(0, 4)
    expect(project.costs.yearCents).toBe((first.startsWith(thisYear) ? 1190 : 0) + (second.startsWith(thisYear) ? 1210 : 0))

    // Costs are no longer entered by hand.
    // (No API route takes the POST; Nuxt's page handler answers it, so only "not 200" is checked.)
    expect((await client.post('/api/costs', { name: 'Server', amount: '12,5' })).status).not.toBe(200)
  })

  it('shows an installation without its secret', async () => {
    const page = await client.json<{ installation: { errors: object }, history: { type: string, code: string | null }[], alerts: unknown[], usage: { users: number } | null }>(`/api/installations/${INSTALLATION}`)
    expect(page.installation.errors).toEqual({})
    expect(page.history).toMatchObject([{ type: 'event', code: 'DB_ERROR' }])
    expect(page.alerts).toHaveLength(1)
    expect(page.usage?.users).toBe(3)
    expect(JSON.stringify(page)).not.toContain('secret')
    expect((await client.request('/api/installations/xyz')).status).toBe(404)
    expect((await client.request(`/api/installations/${'c'.repeat(32)}`)).status).toBe(404)
  })

  it('lists alerts and refuses push without configuration', async () => {
    const page = await client.json<{ alerts: unknown[], pushConfigured: boolean }>('/api/alerts')
    expect(page.alerts).toHaveLength(1)
    expect(page.pushConfigured).toBe(false)
    const response = await client.post('/api/push/subscribe', { endpoint: 'https://fcm.googleapis.com/fcm/send/x' })
    expect(response.status).toBe(400)
  })

  it('removes a silent installation with its alerts, but not one that still reports', async () => {
    const path = `/api/installations/${INSTALLATION}`
    const other = 'd'.repeat(32)
    await sql(`INSERT INTO installations (id, kompanie, variant, secret_enc, version, php, db_driver, cron_kind, checks, errors, features, update_check_ok, first_seen, last_seen)
      SELECT ?, kompanie, 'standalone', secret_enc, version, php, db_driver, cron_kind, checks, errors, features, update_check_ok, first_seen, last_seen FROM installations WHERE id = ?`, [other, INSTALLATION])
    await sql(`INSERT INTO alerts (installation_id, kompanie, variant, alert_key, detail, opened_at, last_seen_at) SELECT ?, kompanie, 'standalone', alert_key, detail, opened_at, last_seen_at FROM alerts`, [other])
    expect((await client.request(path, { method: 'DELETE' })).status).toBe(422)

    await sql('UPDATE installations SET last_seen = last_seen - INTERVAL 3 HOUR WHERE id = ?', [INSTALLATION])
    const csrf = client.csrf
    client.csrf = 'wrong'
    expect((await client.request(path, { method: 'DELETE' })).status).toBe(403)
    client.csrf = csrf
    const response = await client.request(path, { method: 'DELETE' })
    expect(await response.json()).toEqual({ message: 'Installation entfernt.' })
    expect((await client.request(path)).status).toBe(404)
    expect((await client.request(path, { method: 'DELETE' })).status).toBe(404)
    // Only the other installation and its alert are left.
    expect(await sql('SELECT id FROM installations')).toEqual([{ id: other }])
    expect(await sql('SELECT installation_id AS id FROM alerts')).toEqual([{ id: other }])
    expect(await sql('SELECT id FROM status_events')).toEqual([])
  })
})
