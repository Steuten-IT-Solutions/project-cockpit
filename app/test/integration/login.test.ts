import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { codeAt } from '../../server/lib/totp'
import { Client, loggedIn } from './client'
import { BASE, USER, resetDatabase, sql, startServer, stopServer } from './setup'

const totpNow = () => codeAt(USER.totp, Math.floor(Date.now() / 30000))

describe('login', () => {
  beforeAll(async () => {
    await resetDatabase()
    await startServer()
  }, 60000)
  afterAll(stopServer)

  it('sends the security headers', async () => {
    const response = await fetch(`${BASE}/login`)
    expect(response.status).toBe(200)
    const csp = response.headers.get('content-security-policy') ?? ''
    expect(csp).toContain("script-src 'self' 'nonce-")
    expect(csp).not.toMatch(/script-src[^;]*unsafe-inline/)
    expect(csp).toContain("frame-ancestors 'none'")
    expect(response.headers.get('x-frame-options')).toBe('DENY')
    expect(response.headers.get('access-control-allow-origin')).toBeNull()
    expect(response.headers.get('cache-control')).toBe('no-store')
    const cookie = response.headers.getSetCookie().join()
    expect(cookie).toContain('HttpOnly')
    expect(cookie).toContain('SameSite=Lax')
  })

  it('redirects pages to the login when logged out', async () => {
    const response = await fetch(`${BASE}/`, { redirect: 'manual' })
    expect(response.status).toBe(302)
    expect(response.headers.get('location')).toBe('/login')
  })

  it('rejects requests without a valid CSRF token', async () => {
    const client = new Client()
    await client.session()
    client.csrf = 'wrong'
    const response = await client.post('/api/login', { username: USER.username, password: USER.password })
    expect(response.status).toBe(403)
  })

  it('rejects requests from another origin', async () => {
    const client = new Client()
    await client.session()
    const response = await client.request('/api/login', {
      method: 'POST',
      body: JSON.stringify({ username: USER.username, password: USER.password }),
      headers: { origin: 'https://evil.example' },
    })
    expect(response.status).toBe(403)
  })

  it('logs in with password and TOTP code, then logs out', async () => {
    const client = new Client()
    expect((await client.session()).user).toBeNull()

    const wrong = await client.post('/api/login', { username: USER.username, password: 'wrong' })
    expect(wrong.status).toBe(401)

    const before = client.cookie
    const first = await client.post('/api/login', { username: USER.username, password: USER.password })
    expect(first.status).toBe(200)
    expect(client.cookie).not.toBe(before) // new session id after the password step
    expect((await client.session()).pending).toBe(true)

    const second = await client.post('/api/login/code', { code: totpNow() })
    expect(second.status).toBe(200)
    const state = await client.session()
    expect(state.user?.username).toBe(USER.username)

    // The same code cannot be used twice.
    const other = new Client()
    await other.session()
    await other.post('/api/login', { username: USER.username, password: USER.password })
    await other.session()
    expect((await other.post('/api/login/code', { code: totpNow() })).status).toBe(401)

    expect((await client.post('/api/logout', {})).status).toBe(200)
    expect((await client.session()).user).toBeNull()
  })

  it('keeps a remembered session longer and only then gives the cookie an expiry', async () => {
    await sql('UPDATE users SET totp_last_step = 0')
    const client = new Client()
    await client.session()
    const first = await client.post('/api/login', { username: USER.username, password: USER.password, remember: true })
    // Before the second factor, nothing is remembered yet: no expiry on the cookie.
    expect(first.headers.getSetCookie().join()).not.toContain('Max-Age')
    await client.session()
    const second = await client.post('/api/login/code', { code: totpNow() })
    expect(second.status).toBe(200)
    expect(second.headers.getSetCookie().join()).toContain(`Max-Age=${14 * 86400}`)
    const state = await client.session() as Awaited<ReturnType<Client['session']>> & { rememberUntil: string | null }
    expect(state.user?.username).toBe(USER.username)
    // Shown under "Mehr": the latest end, 30 days after the login.
    expect(Date.parse(`${state.rememberUntil!.replace(' ', 'T')}Z`) - Date.now()).toBeGreaterThan(29 * 86400 * 1000)
    // The list of logins shows the kind of login.
    expect(await sql("SELECT id FROM auth_events WHERE event = 'login_remember'")).toHaveLength(1)

    // A normal session of the same user next to it.
    const normal = await loggedIn()
    const normalState = await normal.request('/api/session')
    expect(normalState.headers.getSetCookie().join()).not.toContain('Max-Age')
    expect(((await normalState.json()) as { rememberUntil: string | null }).rememberUntil).toBeNull()

    // Three hours without use and 13 hours after the login: past the normal timeouts only.
    await sql('UPDATE web_sessions SET seen_at = UTC_TIMESTAMP() - INTERVAL 3 HOUR, created_at = UTC_TIMESTAMP() - INTERVAL 13 HOUR WHERE user_id IS NOT NULL')
    expect((await normal.session()).user).toBeNull()
    expect((await client.session()).user?.username).toBe(USER.username)

    // 15 days without use: the remembered session ends too.
    await sql('UPDATE web_sessions SET seen_at = UTC_TIMESTAMP() - INTERVAL 15 DAY WHERE remember = 1')
    expect((await client.session()).user).toBeNull()
  })

  it('keeps the login when a page is opened from another site (installed app start on Android)', async () => {
    const client = await loggedIn()
    const before = client.cookie
    // Android sends the start of the installed app as a cross-site navigation. With a Lax cookie
    // the browser still sends it, so the server must recognise the user and keep the cookie.
    const page = await client.request('/', { headers: { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate' } })
    expect(page.status).toBe(200)
    expect(client.cookie).toBe(before)
    expect((await client.session()).user?.username).toBe(USER.username)
  })

  it('ends a remembered session 30 days after the login, even when it is used', async () => {
    await sql('UPDATE users SET totp_last_step = 0')
    const client = new Client()
    await client.session()
    await client.post('/api/login', { username: USER.username, password: USER.password, remember: true })
    await client.session()
    expect((await client.post('/api/login/code', { code: totpNow() })).status).toBe(200)
    await sql('UPDATE web_sessions SET created_at = UTC_TIMESTAMP() - INTERVAL 31 DAY WHERE remember = 1')
    expect((await client.session()).user).toBeNull()
  })

  it('logs in with a recovery code once and says how many are left', async () => {
    const client = new Client()
    await client.session()
    await client.post('/api/login', { username: USER.username, password: USER.password })
    await client.session()
    expect((await client.post('/api/login/code', { code: USER.recovery.toLowerCase() })).status).toBe(200)
    const state = await client.session()
    expect(state.user?.username).toBe(USER.username)
    expect(state.flash).toContain('noch 0 übrig')

    const again = new Client()
    await again.session()
    await again.post('/api/login', { username: USER.username, password: USER.password })
    await again.session()
    expect((await again.post('/api/login/code', { code: USER.recovery })).status).toBe(401)
  })

  it('refuses the code step without a password step', async () => {
    const client = new Client()
    await client.session()
    expect((await client.post('/api/login/code', { code: totpNow() })).status).toBe(409)
  })

  it('stores no session for requests that do not need one', async () => {
    const sessions = async () => Number(((await sql('SELECT COUNT(*) AS n FROM web_sessions')) as { n: unknown }[])[0]!.n)
    const before = await sessions()
    // A bot asking for an API route without a cookie: refused, nothing stored, no cookie.
    const api = await fetch(`${BASE}/api/dashboard`)
    expect(api.status).toBe(401)
    expect(api.headers.getSetCookie()).toEqual([])
    expect(await sessions()).toBe(before)
    // The login page hands out a CSRF token, so its session is stored.
    const page = await fetch(`${BASE}/login`)
    expect(page.headers.getSetCookie().join()).toContain('cockpit_session_dev=')
    expect(await sessions()).toBe(before + 1)
  })

  it('counts parallel failures one by one', async () => {
    const client = new Client()
    await client.session()
    // Ten wrong passwords at once for one account: only five may be checked, the rest
    // must already see the block (before, all ten passed the count at the same time).
    const statuses = await Promise.all(Array.from({ length: 10 }, () =>
      client.post('/api/login', { username: 'parallel', password: 'wrong' }).then(r => r.status)))
    expect(statuses.filter(s => s === 401)).toHaveLength(5)
    expect(statuses.filter(s => s === 429)).toHaveLength(5)
  })

  it('blocks an account after five failures', async () => {
    const client = new Client()
    await client.session()
    // Earlier tests left at most one failure for the account; at the latest the
    // fifth failure from here blocks it, and then even the right password is refused.
    const statuses: number[] = []
    for (let i = 0; i < 5; i++) {
      statuses.push((await client.post('/api/login', { username: USER.username, password: 'wrong' })).status)
    }
    expect(statuses).toContain(429)
    const response = await client.post('/api/login', { username: USER.username, password: USER.password })
    expect(response.status).toBe(429)
  })
})
