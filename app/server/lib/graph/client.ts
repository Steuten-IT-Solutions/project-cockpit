import { certificateDer } from './certificate'
import { clientAssertion, proofOfPossession, type SigningCertificate } from './jwt'

// A small Microsoft Graph client for app-only access (no signed-in user): it gets an access
// token with a certificate and calls the few Graph endpoints the cockpit needs. The base URLs
// can be changed so the integration tests talk to a fake server.

export interface GraphEndpoints {
  /** https://login.microsoftonline.com */
  login: string
  /** https://graph.microsoft.com */
  api: string
}

export const MICROSOFT: GraphEndpoints = { login: 'https://login.microsoftonline.com', api: 'https://graph.microsoft.com' }

/** An answer of Microsoft that is not a success; `code` is Graph's or the login's error code. */
export class GraphError extends Error {
  constructor(message: string, readonly status: number, readonly code: string | null) {
    super(message)
  }
}

export type Fetch = typeof fetch

/** A certificate with its database id, so the caller learns which one Microsoft accepted. */
export interface ClientCertificate extends SigningCertificate { id: number }

const TIMEOUT = 30_000

export class GraphClient {
  private token: { value: string, expires: number } | null = null
  /** The certificate the current token was obtained with. */
  usedCertificate: ClientCertificate | null = null

  constructor(
    private readonly tenantId: string,
    private readonly clientId: string,
    /** Tried in this order; the next one only if Microsoft refuses the one before. */
    private readonly certificates: ClientCertificate[],
    private readonly endpoints: GraphEndpoints = MICROSOFT,
    private readonly fetchImpl: Fetch = fetch,
    private readonly clock: () => number = Date.now,
  ) {}

  /** An access token for Graph, kept until 5 minutes before it runs out. */
  async accessToken(): Promise<string> {
    if (this.token !== null && this.token.expires > this.clock() + 300_000) return this.token.value
    const url = `${this.endpoints.login}/${encodeURIComponent(this.tenantId)}/oauth2/v2.0/token`
    // The audience is always Microsoft's real token address, also when a test server answers.
    const audience = `${MICROSOFT.login}/${this.tenantId}/oauth2/v2.0/token`
    let last: GraphError | null = null
    for (const certificate of this.certificates) {
      const body = new URLSearchParams({
        client_id: this.clientId,
        scope: 'https://graph.microsoft.com/.default',
        grant_type: 'client_credentials',
        client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer',
        client_assertion: clientAssertion(audience, this.clientId, certificate, Math.floor(this.clock() / 1000)),
      })
      const response = await this.fetchImpl(url, { method: 'POST', body, signal: AbortSignal.timeout(TIMEOUT) })
      const data = await response.json().catch(() => ({})) as { access_token?: string, expires_in?: number, error?: string, error_description?: string }
      if (response.ok && typeof data.access_token === 'string') {
        this.token = { value: data.access_token, expires: this.clock() + (data.expires_in ?? 3600) * 1000 }
        this.usedCertificate = certificate
        return data.access_token
      }
      // "AADSTS700027: ..." – only the first line, the rest are trace ids.
      last = new GraphError((data.error_description ?? data.error ?? `HTTP ${response.status}`).split(/\r?\n/)[0]!, response.status, data.error ?? null)
    }
    throw last ?? new GraphError('Es ist kein Zertifikat für Microsoft hinterlegt.', 0, null)
  }

  /** One Graph call; throws GraphError unless the answer is 2xx. */
  async call(method: string, path: string, body?: { json: unknown } | { text: string }, extra: Record<string, string> = {}): Promise<Response> {
    const headers: Record<string, string> = { ...extra, Authorization: `Bearer ${await this.accessToken()}` }
    let payload: string | undefined
    if (body !== undefined && 'json' in body) {
      headers['Content-Type'] = 'application/json'
      payload = JSON.stringify(body.json)
    }
    else if (body !== undefined) {
      headers['Content-Type'] = 'text/plain'
      payload = body.text
    }
    const response = await this.fetchImpl(`${this.endpoints.api}/v1.0${path}`, { method, headers, body: payload, redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT) })
    if (!response.ok) {
      const data = await response.json().catch(() => ({})) as { error?: { code?: string, message?: string } }
      throw new GraphError(data.error?.message ?? `HTTP ${response.status}`, response.status, data.error?.code ?? null)
    }
    return response
  }

  /** @param extra further request headers, e.g. Prefer */
  async json<T>(method: string, path: string, body?: { json: unknown }, extra: Record<string, string> = {}): Promise<T> {
    return await (await this.call(method, path, body, extra)).json() as T
  }

  /** The bytes of an answer, e.g. a message's MIME source; at most `limit` bytes, else null. */
  async bytes(path: string, limit: number): Promise<Buffer | null> {
    const response = await this.call('GET', path)
    const declared = Number(response.headers.get('content-length') ?? '0')
    if (declared > limit) {
      await response.body?.cancel()
      return null
    }
    const data = Buffer.from(await response.arrayBuffer())
    return data.length > limit ? null : data
  }

  /** Registers a new certificate for the app, proven with one Microsoft already knows. Returns its key id. */
  async addKey(appObjectId: string, newCertificatePem: string, proofWith: SigningCertificate): Promise<string> {
    const result = await this.json<{ keyId: string }>('POST', `/applications/${encodeURIComponent(appObjectId)}/addKey`, { json: {
      keyCredential: { type: 'AsymmetricX509Cert', usage: 'Verify', key: certificateDer(newCertificatePem).toString('base64'), displayName: 'Cockpit' },
      passwordCredential: null,
      proof: proofOfPossession(appObjectId, proofWith, Math.floor(this.clock() / 1000)),
    } })
    return result.keyId
  }

  /** Removes a certificate of the app by its key id. */
  async removeKey(appObjectId: string, keyId: string, proofWith: SigningCertificate): Promise<void> {
    await this.call('POST', `/applications/${encodeURIComponent(appObjectId)}/removeKey`, { json: {
      keyId,
      proof: proofOfPossession(appObjectId, proofWith, Math.floor(this.clock() / 1000)),
    } })
  }
}
