import { createHmac, randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import nacl from 'tweetnacl'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { sha256, uploadText } from '../../server/lib/updates/signed'
import type { UpdateKey } from '../../shared/lib/updateKeys'
import { type Client, loggedIn } from './client'
import { BASE, resetDatabase, sql, startServer, stopServer } from './setup'

// Update keys end to end: created on the page, used by an app, packages sent by the release workflow.

const ORG = 'Org'
const REPO = `${ORG}/Kompanie-App-Template`
const REAL = 'a'.repeat(32)
const TEST = 'b'.repeat(32)
const OTHER = 'c'.repeat(32)
const dir = mkdtempSync(join(tmpdir(), 'cockpit-updates-'))
const pair = nacl.sign.keyPair()
const sign = (data: Buffer | string) => Buffer.from(nacl.sign.detached(new Uint8Array(Buffer.from(data)), pair.secretKey)).toString('base64')

const NEW = randomBytes(5000)
const OLD = randomBytes(3000)
const file = (content: Buffer, version: string) => ({ standalone: { url: `https://status.example.org/updates/packages/${version}/kompanie-app-standalone.zip`, sha256: sha256(content), size: content.length } })
const VERSIONS = [
  { version: '0.21.0.2', published: '2027-02-01', files: file(NEW, '0.21.0.2') },
  { version: '0.21.0.1', published: '2026-12-15', files: file(OLD, '0.21.0.1') },
]
function signedList(o: Record<string, unknown> = {}): string {
  const payload = Buffer.from(JSON.stringify({ format: 1, type: 'updates', kompanie: REPO, serial: 10, channels: { early: '0.21.0.2', stable: '0.21.0.1' }, stableHistory: ['0.21.0.1'], withdrawn: [], versions: VERSIONS, ...o }))
  return JSON.stringify({ format: 'kompanie-app-signed', keyId: 'test', payload: payload.toString('base64'), signature: sign(payload) })
}

type Json = Record<string, unknown>
async function post(path: string, body: string | Buffer, headers: Record<string, string> = {}) {
  const response = await fetch(`${BASE}/_receiver/updates/${path}`, { method: 'POST', body: typeof body === 'string' ? body : new Uint8Array(body), headers })
  return { status: response.status, json: await response.json() as Json }
}
const check = (key: string, installation: string, test = false) => post('check', JSON.stringify({ installation, version: '0.20.0.8', test }), { 'x-update-key': key })
const download = (key: string, installation: string, version: string) =>
  fetch(`${BASE}/_receiver/updates/packages/${version}/kompanie-app-standalone.zip`, { headers: { 'x-update-key': key, 'x-installation': installation } })
const upload = (content: Buffer, offset: number, end = content.length, signature?: string) => {
  const piece = content.subarray(offset, end)
  const sha = sha256(content)
  return post(`packages/${sha}`, piece, { 'x-size': String(content.length), 'x-offset': String(offset), 'x-signature': signature ?? sign(uploadText(sha, content.length, offset, piece)) })
}

describe('update keys', () => {
  let client: Client
  let id = 0
  let key = ''
  const send = async (method: string, path: string, body: unknown = {}) => {
    const response = await client.request(`/api/erp/update-keys${path}`, { method, body: JSON.stringify(body) })
    return { status: response.status, json: await response.json() as Json }
  }
  const list = () => client.json<{ keys: UpdateKey[], published: Json | null, contracts: Json[] }>('/api/erp/update-keys')

  beforeAll(async () => {
    await resetDatabase()
    await startServer({
      NUXT_RECEIVER_HOST: '127.0.0.1:3999', NUXT_STATUS_REPORTS_ORG: ORG, NUXT_RELEASES_REPO: REPO,
      NUXT_GITHUB_CLIENT_ID: 'Iv23test', NUXT_GITHUB_PRIVATE_KEY_FILE: '/nonexistent/key.pem', NUXT_GITHUB_ACCOUNTS: ORG, NUXT_GITHUB_API_BASE: 'http://127.0.0.1:9',
      NUXT_UPDATES_DIR: join(dir, 'packages'), NUXT_UPDATES_PUBLIC_KEY: Buffer.from(pair.publicKey).toString('base64'),
    })
    await sql(`INSERT INTO customers (id, kind, name, street, postcode, city, country, created_at) VALUES (9, 'business', 'Kompanie Höxter', 'Weg 1', '40668', 'Meerbusch', 'DE', UTC_TIMESTAMP())`)
    await sql(`INSERT INTO projects (id, full_name, owner, name, html_url, is_private, is_archived, is_fork, default_branch, synced_at) VALUES (2, '${ORG}/alt-app', '${ORG}', 'alt-app', 'https://github.com/${ORG}/alt-app', 0, 0, 0, 'main', UTC_TIMESTAMP())`)
    // 4: without repository, 5: with one, 6: no maintenance contract.
    for (const [sub, project, maintenance] of [[4, null, 1], [5, 2, 1], [6, null, 0]]) {
      await sql(`INSERT INTO subscriptions (id, customer_id, project_id, name, interval_months, next_date, end_date, note, active, maintenance, renews, created_at, updated_at)
        VALUES (?, 9, ?, 'Wartung', 12, '2099-01-01', NULL, NULL, 1, ?, 1, UTC_TIMESTAMP(), UTC_TIMESTAMP())`, [sub, project, maintenance])
      await sql(`INSERT INTO subscription_lines (subscription_id, position, name, quantity_milli, unit, unit_price_cents, vat_rate, discount_bp) VALUES (?, 1, 'Wartung jährlich', 1000, 'LS', 12000, 0, 0)`, [sub])
    }
    client = await loggedIn()
  }, 60000)
  afterAll(() => {
    stopServer()
    rmSync(dir, { recursive: true, force: true })
  })

  it('are created with an identity and one contract each', async () => {
    const input = { name: 'Kompanie Höxter', slug: 'kompanie-hoexter', subscriptionId: 4, offer: 'app', note: '' }
    expect((await send('POST', '', { ...input, name: ' ' })).status).toBe(422)
    expect((await send('POST', '', { ...input, slug: '../x' })).status).toBe(422)
    expect((await send('POST', '', { ...input, offer: 'toString' })).status).toBe(422)
    expect((await send('POST', '', { ...input, subscriptionId: 6 })).json.statusMessage).toBe('Diesen Wartungsvertrag gibt es nicht.')
    const created = await send('POST', '', input)
    expect(created.status).toBe(200)
    id = Number(created.json.id)
    key = String(created.json.key)
    expect(key).toMatch(/^KA(-[0-9A-Z]{5}){5}$/)
    expect((await send('POST', '', { ...input, slug: 'zwei' })).json.statusMessage).toContain('gehört schon zum Schlüssel von Kompanie Höxter')
    expect((await send('POST', '', { ...input, subscriptionId: null })).json.statusMessage).toBe('Diese Kennung hat schon einen Schlüssel.')

    // The repository of the contract's project is the identity, whatever was typed.
    await send('POST', '', { ...input, name: 'Alt', slug: 'x', subscriptionId: 5 })
    const page = await list()
    expect(page.keys.map(k => k.kompanie)).toEqual([`${ORG}/alt-app`, `${ORG}/kompanie-hoexter`])
    expect(page.published).toBeNull()
    // Neither list nor database holds the key in clear text.
    expect(JSON.stringify(page)).not.toContain(key)
    expect(JSON.stringify(await sql('SELECT * FROM update_keys'))).not.toContain(key)
    expect((await send('POST', `/${id}/reveal`)).json.key).toBe(key)
  })

  it('admit one real and one test installation', async () => {
    const answer = await check(key.toLowerCase(), REAL)
    expect(answer).toMatchObject({ status: 200, json: { ok: true, kompanie: `${ORG}/kompanie-hoexter`, state: 'active', offer: 'app', maintenance: { until: '2098-12-31' }, allowed: [], list: null } })
    expect((await check(key, TEST, true)).status).toBe(200)
    expect((await check(key, OTHER)).json.code).toBe('installation_limit')
    expect((await check(key, OTHER, true)).json.code).toBe('installation_limit')
    // The test installation cannot become a second real one.
    expect((await check(key, TEST)).json.code).toBe('installation_limit')
    expect((await check(key, REAL)).status).toBe(200)
    expect((await check('KA-00000-00000-00000-00000-00000', REAL)).json.code).toBe('unknown_key')
    expect((await check('', REAL)).json.code).toBe('unknown_key')
    expect((await check(key, 'x')).status).toBe(400)
    expect((await post('check', 'nonsense', { 'x-update-key': key })).status).toBe(400)

    expect((await send('DELETE', `/${id}/installations/${REAL}`)).status).toBe(200)
    expect((await check(key, OTHER)).status).toBe(200)
    expect((await list()).keys.find(k => k.id === id)!.installations).toMatchObject([
      { installationId: OTHER, testSystem: false, version: '0.20.0.8' }, { installationId: TEST, testSystem: true },
    ])
  })

  it('take packages and lists only with the release signature', async () => {
    expect((await post('list', signedList())).json).toMatchObject({ code: 'packages_missing', missing: [sha256(NEW), sha256(OLD)] })
    expect((await upload(NEW, 0, 2000, Buffer.alloc(64).toString('base64'))).status).toBe(401)
    expect((await upload(NEW, 0, 2000)).json).toEqual({ ok: true, complete: false, offset: 2000 })
    expect((await upload(NEW, 3000)).json).toMatchObject({ code: 'offset', offset: 2000 })
    expect((await upload(NEW, 2000)).status).toBe(201)
    expect((await upload(NEW, 0, 2000)).status).toBe(201)
    expect((await post('list', signedList())).json).toMatchObject({ missing: [sha256(OLD)] })
    expect((await upload(OLD, 0)).status).toBe(201)
    // A list of a single company is signed with the same key, but is not the common one.
    expect((await post('list', signedList({ kompanie: `${ORG}/alt-app` }))).status).toBe(400)
    const forged = JSON.parse(signedList()) as Json
    expect((await post('list', JSON.stringify({ ...forged, signature: Buffer.alloc(64).toString('base64') }))).status).toBe(401)
    expect((await post('list', signedList())).json).toEqual({ ok: true, serial: 10 })
    expect((await post('list', signedList({ serial: 9 }))).json.code).toBe('older')
    expect((await list()).published).toMatchObject({ early: '0.21.0.2', stable: '0.21.0.1' })
  })

  it('hand out exactly the versions of the contract', async () => {
    const answer = await check(key, OTHER)
    expect(answer.json).toMatchObject({ allowed: ['0.21.0.2', '0.21.0.1'], list: JSON.parse(signedList()) as Json })
    const response = await download(key, OTHER, '0.21.0.2')
    expect([response.status, response.headers.get('content-type'), response.headers.get('content-length')]).toEqual([200, 'application/zip', '5000'])
    expect(Buffer.from(await response.arrayBuffer()).equals(NEW)).toBe(true)
    expect((await download(key, REAL, '0.21.0.2')).status).toBe(403)
    expect((await download('', OTHER, '0.21.0.2')).status).toBe(403)
    expect((await download(key, OTHER, '0.21.0.3')).status).toBe(404)

    // The contract ended on 19 December 2026: the version of February is not included.
    await sql(`UPDATE subscriptions SET renews = 0, next_date = '2026-12-20' WHERE id = 4`)
    expect((await check(key, OTHER)).json).toMatchObject({ state: 'ended', allowed: ['0.21.0.1'] })
    expect((await download(key, OTHER, '0.21.0.2')).status).toBe(403)
    expect((await download(key, OTHER, '0.21.0.1')).status).toBe(200)
    await sql(`UPDATE subscriptions SET renews = 1, next_date = '2099-01-01' WHERE id = 4`)

    // Withdrawn: gone for everybody at once.
    expect((await post('list', signedList({ serial: 11, withdrawn: ['0.21.0.2'] }))).status).toBe(200)
    expect((await check(key, OTHER)).json.allowed).toEqual(['0.21.0.1'])
    expect((await download(key, OTHER, '0.21.0.2')).status).toBe(403)
  })

  it('stop at once when blocked, replaced or without contract', async () => {
    expect((await send('POST', `/${id}/block`, { blocked: true })).status).toBe(200)
    expect((await check(key, OTHER)).json.code).toBe('blocked')
    expect((await download(key, OTHER, '0.21.0.1')).status).toBe(403)
    await send('POST', `/${id}/block`, { blocked: false })
    expect((await check(key, OTHER)).status).toBe(200)

    const next = String((await send('POST', `/${id}/replace`)).json.key)
    expect((await check(key, OTHER)).json.code).toBe('unknown_key')
    expect((await check(next, OTHER)).status).toBe(200)

    expect((await send('PUT', `/${id}`, { name: 'Kompanie Höxter', subscriptionId: null, offer: null, note: 'x' })).status).toBe(200)
    expect((await check(next, OTHER)).json.code).toBe('no_contract')
    await send('PUT', `/${id}`, { name: 'Kompanie Höxter', subscriptionId: 4, offer: null, note: '' })
    expect((await send('DELETE', `/${id}`)).status).toBe(422)
    const unused = (await list()).keys.find(k => k.name === 'Alt')!
    expect((await send('DELETE', `/${unused.id}`)).status).toBe(200)
  })

  it('make a company without repository known to the status reports', async () => {
    const report = async (kompanie: string) => {
      const secret = 'd'.repeat(64)
      const now = Math.floor(Date.now() / 1000)
      const body = JSON.stringify({
        format: 2, installation: OTHER, kompanie, version: '0.20.0.8', variant: 'standalone', php: '8.3', database: 'sqlite', kind: 'heartbeat', checks: { updates: 'ok' }, errors: {},
        cron: { kind: 'real', last: now - 300 }, features: ['events'], update: { ok: true, at: now - 3600, to: '0.20.0.8' }, updateCheckOk: true, sent: now - 5, nonce: randomBytes(8).toString('hex'), key: secret,
      })
      const response = await fetch(`${BASE}/_receiver/`, { method: 'POST', body, headers: { 'content-type': 'application/json', 'x-kompanie-signature': `sha256=${createHmac('sha256', secret).update(body).digest('hex')}` } })
      return { status: response.status, json: await response.json() as Json }
    }
    expect((await report(`${ORG}/fremd`)).status).toBe(403)
    expect(await report(`${ORG}/kompanie-hoexter`)).toMatchObject({ status: 201, json: { maintenance: { until: '2098-12-31' } } })
  })

  it('are closed to visitors without login', async () => {
    expect((await fetch(`${BASE}/api/erp/update-keys`)).status).toBe(401)
  })
})
