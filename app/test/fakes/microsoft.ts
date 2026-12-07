import { createHash, randomUUID, verify, X509Certificate } from 'node:crypto'

// A stand-in for Microsoft's login and Graph endpoints, as a fetch function. It checks the
// signed tokens like Microsoft does (signature by a registered certificate, audience,
// issuer), so the tests prove the cockpit's JWTs, not just that some request was made.

interface Message { id: string, folder: string, mime: Buffer, isRead?: boolean }
/** A calendar event as the cockpit sends it (start/end in UTC). */
export interface CalendarEvent { id: string, subject: string, body?: { contentType: string, content: string }, start: { dateTime: string, timeZone: string }, end: { dateTime: string, timeZone: string }, showAs: string, sensitivity: string, categories?: string[], type?: string, seriesMasterId?: string }

export interface FakeMicrosoft {
  fetch: typeof fetch
  /** Registers a certificate as if uploaded in the Entra portal; returns its key id. */
  upload(certificatePem: string): string
  keys: Map<string, X509Certificate>
  messages: Message[]
  folders: Map<string, string>
  sent: { from: string, mime: string }[]
  /** Events in the mailbox's calendar. */
  events: Map<string, CalendarEvent>
  calls: string[]
}

export const TENANT = '11111111-2222-3333-4444-555555555555'
export const CLIENT = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'
export const OBJECT = 'ffffffff-0000-1111-2222-333333333333'

function decode(token: string): { header: Record<string, string>, payload: Record<string, unknown>, input: string, signature: Buffer } {
  const [h, p, s] = token.split('.') as [string, string, string]
  return { header: JSON.parse(Buffer.from(h, 'base64url').toString()), payload: JSON.parse(Buffer.from(p, 'base64url').toString()), input: `${h}.${p}`, signature: Buffer.from(s, 'base64url') }
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

export function fakeMicrosoft(mailbox: string, senders: string[]): FakeMicrosoft {
  const keys = new Map<string, X509Certificate>()
  const tokens = new Set<string>()
  const fake: FakeMicrosoft = { fetch: null as unknown as typeof fetch, upload, keys, messages: [], folders: new Map([['inbox', 'inbox-id']]), sent: [], events: new Map(), calls: [] }

  function upload(certificatePem: string): string {
    const id = randomUUID()
    keys.set(id, new X509Certificate(certificatePem))
    return id
  }

  /** The registered certificate that signed the token, if any. */
  function signer(token: string): X509Certificate | null {
    const { header, input, signature } = decode(token)
    if (header.alg !== 'RS256') return null
    for (const cert of keys.values()) {
      if (createHash('sha1').update(cert.raw).digest('base64url') !== header.x5t) continue
      if (verify('sha256', Buffer.from(input), cert.publicKey, signature)) return cert
    }
    return null
  }

  function proofOk(proof: string): boolean {
    const { payload } = decode(proof)
    const now = Math.floor(Date.now() / 1000)
    return signer(proof) !== null && payload.aud === '00000002-0000-0000-c000-000000000000' && payload.iss === OBJECT
      && (payload.exp as number) - (payload.nbf as number) <= 600 && (payload.nbf as number) <= now + 60
  }

  fake.fetch = async (input, init) => {
    const url = new URL(String(input))
    const method = init?.method ?? 'GET'
    fake.calls.push(`${method} ${url.pathname}`)
    if (url.host === 'login.test') {
      const form = new URLSearchParams(String(init?.body))
      if (url.pathname !== `/${TENANT}/oauth2/v2.0/token`) return json(400, { error: 'invalid_request', error_description: 'AADSTS90002: Tenant not found.' })
      const assertion = form.get('client_assertion') ?? ''
      const { payload } = decode(assertion)
      if (form.get('client_id') !== CLIENT || payload.iss !== CLIENT || payload.sub !== CLIENT
        || payload.aud !== `https://login.microsoftonline.com/${TENANT}/oauth2/v2.0/token` || signer(assertion) === null) {
        return json(401, { error: 'invalid_client', error_description: 'AADSTS700027: The certificate with identifier used to sign the client assertion is not registered on application.\r\nTrace ID: x' })
      }
      const token = randomUUID()
      tokens.add(token)
      return json(200, { access_token: token, expires_in: 3599, token_type: 'Bearer' })
    }
    if (!tokens.has(String((init?.headers as Record<string, string>)?.Authorization ?? '').replace('Bearer ', ''))) return json(401, { error: { code: 'InvalidAuthenticationToken', message: 'Access token is empty.' } })
    const path = decodeURIComponent(url.pathname.replace(/^\/v1\.0/, ''))
    const body = typeof init?.body === 'string' ? init.body : ''
    if (path === `/applications/${OBJECT}/addKey` && method === 'POST') {
      const data = JSON.parse(body) as { keyCredential: { key: string, type: string, usage: string }, proof: string }
      if (!proofOk(data.proof) || data.keyCredential.type !== 'AsymmetricX509Cert' || data.keyCredential.usage !== 'Verify') return json(401, { error: { code: 'Authorization_RequestDenied', message: 'Invalid proof.' } })
      const keyId = randomUUID()
      keys.set(keyId, new X509Certificate(Buffer.from(data.keyCredential.key, 'base64')))
      return json(200, { keyId })
    }
    if (path === `/applications/${OBJECT}/removeKey` && method === 'POST') {
      const data = JSON.parse(body) as { keyId: string, proof: string }
      if (!proofOk(data.proof)) return json(401, { error: { code: 'Authorization_RequestDenied', message: 'Invalid proof.' } })
      if (!keys.delete(data.keyId)) return json(404, { error: { code: 'Request_ResourceNotFound', message: 'No such key.' } })
      return new Response(null, { status: 204 })
    }
    const send = /^\/users\/([^/]+)\/sendMail$/.exec(path)
    if (send !== null && method === 'POST') {
      if (!senders.includes(send[1]!)) return json(403, { error: { code: 'ErrorAccessDenied', message: 'Access is denied. Check credentials and try again.' } })
      fake.sent.push({ from: send[1]!, mime: Buffer.from(body, 'base64').toString('utf8') })
      return new Response(null, { status: 202 })
    }
    const prefix = `/users/${mailbox}`
    if (!path.startsWith(prefix)) return json(403, { error: { code: 'ErrorAccessDenied', message: 'Access is denied.' } })
    const rest = path.slice(prefix.length)
    if (rest === '/mailFolders' && method === 'GET') {
      const name = /displayName eq '(.*)'/.exec(url.searchParams.get('$filter') ?? '')?.[1]?.replace(/''/g, '\'')
      const id = name === undefined ? undefined : fake.folders.get(name)
      return json(200, { value: id === undefined ? [] : [{ id }] })
    }
    if (rest === '/mailFolders' && method === 'POST') {
      const name = (JSON.parse(body) as { displayName: string }).displayName
      fake.folders.set(name, `folder-${name}`)
      return json(201, { id: `folder-${name}` })
    }
    if (rest === '/mailFolders/inbox' && method === 'GET') return json(200, { totalItemCount: fake.messages.filter(m => m.folder === 'inbox-id').length })
    if (rest === '/mailFolders/inbox/messages' && method === 'GET') {
      const top = Number(url.searchParams.get('$top') ?? '10')
      return json(200, { value: fake.messages.filter(m => m.folder === 'inbox-id').slice(0, top).map(m => ({ id: m.id })) })
    }
    const raw = /^\/messages\/([^/]+)\/\$value$/.exec(rest)
    if (raw !== null) {
      const message = fake.messages.find(m => m.id === raw[1])
      return message === undefined ? json(404, { error: { code: 'ErrorItemNotFound', message: 'Not found.' } }) : new Response(new Uint8Array(message.mime), { status: 200, headers: { 'Content-Length': String(message.mime.length) } })
    }
    const update = /^\/messages\/([^/]+)$/.exec(rest)
    if (update !== null && method === 'PATCH') {
      const message = fake.messages.find(m => m.id === update[1])
      if (message === undefined) return json(404, { error: { code: 'ErrorItemNotFound', message: 'Not found.' } })
      Object.assign(message, JSON.parse(body) as { isRead?: boolean })
      return json(200, { id: message.id })
    }
    const move = /^\/messages\/([^/]+)\/move$/.exec(rest)
    if (move !== null && method === 'POST') {
      const message = fake.messages.find(m => m.id === move[1])!
      message.folder = (JSON.parse(body) as { destinationId: string }).destinationId
      message.id = randomUUID() // Graph gives a moved message a new id
      return json(201, { id: message.id })
    }
    if (rest === '/calendarView' && method === 'GET') {
      // Two events per page, to exercise the paging.
      const all = [...fake.events.keys()]
      const skip = Number(url.searchParams.get('$skip') ?? '0')
      const next = skip + 2 < all.length ? `https://graph.test/v1.0${prefix}/calendarView?$skip=${skip + 2}` : undefined
      return json(200, { 'value': all.slice(skip, skip + 2).map(id => fake.events.get(id)!), '@odata.nextLink': next })
    }
    if (rest === '/events' && method === 'POST') {
      const event = { ...(JSON.parse(body) as Omit<CalendarEvent, 'id'>), id: randomUUID() }
      fake.events.set(event.id, event)
      return json(201, event)
    }
    // The appointments of a series (the fake keeps them as events with seriesMasterId).
    const instances = /^\/events\/([^/]+)\/instances$/.exec(rest)
    if (instances !== null && method === 'GET') {
      return json(200, { value: [...fake.events.values()].filter(e => e.seriesMasterId === instances[1]) })
    }
    const calendarEvent = /^\/events\/([^/]+)$/.exec(rest)
    if (calendarEvent !== null && method === 'GET') {
      const event = fake.events.get(calendarEvent[1]!)
      return event === undefined ? json(404, { error: { code: 'ErrorItemNotFound', message: 'The specified object was not found in the store.' } }) : json(200, event)
    }
    if (calendarEvent !== null && (method === 'PATCH' || method === 'DELETE')) {
      const event = fake.events.get(calendarEvent[1]!)
      if (event === undefined) return json(404, { error: { code: 'ErrorItemNotFound', message: 'The specified object was not found in the store.' } })
      if (method === 'DELETE') {
        fake.events.delete(event.id)
        return new Response(null, { status: 204 })
      }
      Object.assign(event, JSON.parse(body) as Partial<CalendarEvent>)
      return json(200, event)
    }
    return json(404, { error: { code: 'NotFound', message: `No route ${method} ${path}` } })
  }
  return fake
}
