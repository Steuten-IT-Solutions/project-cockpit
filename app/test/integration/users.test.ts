import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { codeAt } from '../../server/lib/totp'
import { Client, loggedIn } from './client'
import { resetDatabase, sql, startServer, stopServer } from './setup'

// Users and roles: a super user creates and invites a user, who sets password and authenticator
// app through the link; the roles are enforced by the server on every API route.

const totp = (secret: string) => codeAt(secret, Math.floor(Date.now() / 30000))

describe('users and roles', () => {
  let admin: Client
  let annaSecret = ''
  const send = async (client: Client, method: string, path: string, body?: unknown) => {
    const response = await client.request(path, { method, body: body === undefined ? undefined : JSON.stringify(body) })
    return { status: response.status, json: await response.json().catch(() => ({})) as Record<string, unknown> }
  }

  /** Accepts an invitation like the page /invite does; returns the TOTP secret. */
  async function accept(link: string, password: string): Promise<string> {
    const token = new URL(link).searchParams.get('token')!
    const client = new Client()
    await client.session()
    expect((await client.request(`/api/invite?token=${token}`)).status).toBe(200)
    expect((await send(client, 'POST', '/api/invite/start', { token, password: 'short', passwordConfirm: 'short' })).status).toBe(422)
    const started = await send(client, 'POST', '/api/invite/start', { token, password, passwordConfirm: password })
    expect(started.status).toBe(200)
    const secret = (started.json.secret as string).replace(/ /g, '')
    expect((await send(client, 'POST', '/api/invite/confirm', { token, code: '000000' })).status).toBe(422)
    const confirmed = await send(client, 'POST', '/api/invite/confirm', { token, code: totp(secret) })
    expect(confirmed.status).toBe(200)
    expect(confirmed.json.codes).toHaveLength(10)
    // The link works once.
    expect((await client.request(`/api/invite?token=${token}`)).status).toBe(404)
    return secret
  }

  beforeAll(async () => {
    await resetDatabase()
    await startServer()
    admin = await loggedIn()
  }, 60000)
  afterAll(stopServer)

  it('makes the existing user super', async () => {
    expect((await admin.session()).user).toMatchObject({ username: 'christian', roles: ['super'] })
  })

  it('creates, invites and enforces a sales user', async () => {
    expect((await send(admin, 'POST', '/api/users', { username: 'anna', firstName: 'Anna', lastName: 'Muster', roles: [] })).status).toBe(422)
    expect((await send(admin, 'POST', '/api/users', { username: 'a', firstName: 'Anna', lastName: 'Muster', roles: ['sales'] })).status).toBe(422)
    const created = await send(admin, 'POST', '/api/users', { username: 'anna', firstName: 'Anna', lastName: 'Muster', roles: ['sales'] })
    expect(created.status).toBe(200)
    expect(created.json).toMatchObject({ mailed: false })
    expect((await send(admin, 'POST', '/api/users', { username: 'anna', firstName: 'Anna', lastName: 'Muster', roles: ['sales'] })).status).toBe(422)

    // Not set up yet: no login with any password.
    const early = new Client()
    await early.session()
    expect((await early.post('/api/login', { username: 'anna', password: '' })).status).toBe(401)

    const secret = await accept(created.json.link as string, 'anna has a long password')
    annaSecret = secret
    const anna = await loggedIn({ username: 'anna', password: 'anna has a long password', totp: secret })
    expect((await anna.session()).user).toMatchObject({ username: 'anna', firstName: 'Anna', roles: ['sales'] })

    // Her area works, everything else is refused by the server.
    expect((await anna.request('/api/erp/invoices')).status).toBe(200)
    expect((await anna.request('/api/erp/customers')).status).toBe(200)
    for (const path of ['/api/erp/incoming', '/api/erp/suppliers', '/api/erp/settings', '/api/erp/report', '/api/dashboard', '/api/users', '/api/costs', '/api/erp/%73ettings']) {
      expect((await anna.request(path)).status, path).toBe(403)
    }
    expect((await send(anna, 'PUT', '/api/erp/settings', { name: 'x' })).status).toBe(403)
    expect((await send(anna, 'POST', '/api/users', { username: 'evil', firstName: 'E', lastName: 'Muster', roles: ['super'] })).status).toBe(403)
    // The start page's data answers with her part only.
    expect((await anna.request('/api/erp/overview')).status).toBe(200)
    expect(await anna.json('/api/badges')).toMatchObject({ alerts: 0, mailWaiting: 0, incomingDueSoon: 0, redCi: 0, missingSettings: false })
    // The icons come from an API route of Nuxt Icon, for everyone.
    expect((await anna.request('/api/_nuxt_icon/lucide.json?icons=house')).status).toBe(200)
    // A page outside her roles leads to the start page.
    const settingsPage = await anna.request('/erp/settings')
    expect(settingsPage.status).toBe(302)
    expect(settingsPage.headers.get('location')).toBe('/')
  })

  it('changes roles and disables users at once', async () => {
    const list = await admin.json<{ users: { id: number, username: string, status: string }[] }>('/api/users')
    const id = list.users.find(u => u.username === 'anna')!.id
    expect(list.users.find(u => u.username === 'anna')!.status).toBe('active')
    const secret = annaSecret
    const anna = await loggedIn({ username: 'anna', password: 'anna has a long password', totp: secret })

    // Roles are read on every request: the open session follows the change right away.
    expect((await send(admin, 'PUT', `/api/users/${id}`, { username: 'anna', firstName: 'Anni', lastName: 'Muster', roles: ['purchasing'] })).status).toBe(200)
    expect((await anna.request('/api/erp/incoming')).status).toBe(200)
    expect((await anna.request('/api/erp/invoices')).status).toBe(403)
    expect((await anna.session()).user).toMatchObject({ firstName: 'Anni', roles: ['purchasing'] })

    // Disabling ends the session at once and blocks the login.
    expect((await send(admin, 'POST', `/api/users/${id}/disable`)).status).toBe(200)
    expect((await anna.request('/api/erp/incoming')).status).toBe(401)
    expect(await sql('SELECT id FROM web_sessions WHERE user_id = ?', [id])).toEqual([])
    const again = new Client()
    await again.session()
    expect((await again.post('/api/login', { username: 'anna', password: 'anna has a long password' })).status).toBe(401)
    expect((await send(admin, 'POST', `/api/users/${id}/enable`)).status).toBe(200)
    expect((await again.post('/api/login', { username: 'anna', password: 'anna has a long password' })).status).toBe(200)
  })

  it('never leaves the company without an active super user', async () => {
    const me = (await admin.session()).user as unknown as { id: number }
    expect((await send(admin, 'PUT', `/api/users/${me.id}`, { username: 'christian', firstName: 'Christian', lastName: 'Muster', roles: ['sales'] })).status).toBe(422)
    expect((await send(admin, 'POST', `/api/users/${me.id}/disable`)).status).toBe(422)
    expect((await send(admin, 'POST', `/api/users/${me.id}/invite`, { reset: true })).status).toBe(422)

    // A second super user may take super from the first one, but not from the last one.
    const created = await send(admin, 'POST', '/api/users', { username: 'boss', firstName: 'Bea', lastName: 'Muster', roles: ['super'] })
    const bossId = created.json.id as number
    const boss = await loggedIn({ username: 'boss', password: 'bea has a long password', totp: await accept(created.json.link as string, 'bea has a long password') })
    expect((await send(boss, 'PUT', `/api/users/${me.id}`, { username: 'christian', firstName: 'Christian', lastName: 'Muster', roles: ['sales'] })).status).toBe(200)
    expect((await send(boss, 'PUT', `/api/users/${bossId}`, { username: 'boss', firstName: 'Bea', lastName: 'Muster', roles: ['sales'] })).status).toBe(422)
    expect((await send(boss, 'PUT', `/api/users/${me.id}`, { username: 'christian', firstName: 'Christian', lastName: 'Muster', roles: ['super'] })).status).toBe(200)
  })

  it('resets the access of a user with a new link', async () => {
    const list = await admin.json<{ users: { id: number, username: string }[] }>('/api/users')
    const id = list.users.find(u => u.username === 'anna')!.id
    expect((await send(admin, 'POST', `/api/users/${id}/invite`)).status).toBe(422)
    const reset = await send(admin, 'POST', `/api/users/${id}/invite`, { reset: true })
    expect(reset.status).toBe(200)
    const login = new Client()
    await login.session()
    expect((await login.post('/api/login', { username: 'anna', password: 'anna has a long password' })).status).toBe(401)
    expect(await sql('SELECT id FROM recovery_codes WHERE user_id = ?', [id])).toEqual([])
    // A newer link replaces the older one.
    const again = await send(admin, 'POST', `/api/users/${id}/invite`)
    const oldToken = new URL(reset.json.link as string).searchParams.get('token')
    expect((await login.request(`/api/invite?token=${oldToken}`)).status).toBe(404)
    await accept(again.json.link as string, 'anna has a new password')
  })

  it('deletes only users who never set up their access', async () => {
    const created = await send(admin, 'POST', '/api/users', { username: 'tippfehler', firstName: 'X', lastName: 'Muster', roles: ['sales'] })
    expect((await send(admin, 'DELETE', `/api/users/${created.json.id as number}`)).status).toBe(200)
    const list = await admin.json<{ users: { id: number, username: string }[] }>('/api/users')
    expect((await send(admin, 'DELETE', `/api/users/${list.users.find(u => u.username === 'anna')!.id}`)).status).toBe(422)
  })

  it('renames a user; a taken or invalid username is refused', async () => {
    const list = await admin.json<{ users: { id: number, username: string }[] }>('/api/users')
    const id = list.users.find(u => u.username === 'anna')!.id
    const profile = { firstName: 'Anna', lastName: 'Muster', roles: ['sales'] }
    expect((await send(admin, 'PUT', `/api/users/${id}`, { ...profile, username: 'boss' })).status).toBe(422)
    expect((await send(admin, 'PUT', `/api/users/${id}`, { ...profile, username: 'a b' })).status).toBe(422)
    expect((await send(admin, 'PUT', `/api/users/${id}`, { ...profile, username: 'AnnaMuster' })).status).toBe(200)
    expect((await admin.json<{ users: { id: number, username: string }[] }>('/api/users')).users.find(u => u.id === id)?.username).toBe('AnnaMuster')
  })
})
