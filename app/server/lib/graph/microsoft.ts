import type { Pool } from 'mysql2/promise'
import type { GraphCertificateInfo, GraphSettings } from '#shared/types/erp'
import type { Crypto } from '../crypto'
import { exec, one, rows } from '../erp/sql'
import { createCertificate } from './certificate'
import { type ClientCertificate, type Fetch, GraphClient, type GraphEndpoints, GraphError, MICROSOFT } from './client'

// Microsoft 365 for the cockpit: the settings of the Entra app (tenant, app ids, which parts
// use Graph) and its certificates. The cockpit makes the certificate itself; Christian uploads
// the public part once in the Entra portal. Later certificates are added and old ones removed
// by the cockpit (renew()), proven with the current certificate, so nothing has to be
// done by hand when a certificate runs out.

/** Days a certificate is valid, and how long before its end the next one is made. */
export const CERTIFICATE_DAYS = 365
export const RENEW_DAYS_BEFORE = 30

export type { GraphCertificateInfo, GraphSettings }

export interface GraphSettingsInput {
  tenantId: string | null
  clientId: string | null
  appObjectId: string | null
  mailbox: string | null
  fetchEnabled: boolean
  sendEnabled: boolean
}

const CERT_COLUMNS = `id, thumbprint, not_before AS notBefore, not_after AS notAfter, status, last_used_at AS lastUsedAt, key_id IS NOT NULL AS addedByCockpit`

/** German message for an error of Microsoft, for the settings page and the job log. */
export function graphProblem(e: unknown): string {
  if (!(e instanceof GraphError)) return (e as Error).message
  const text = e.message.slice(0, 300)
  if (e.code === 'invalid_client' || /AADSTS700027|AADSTS700016|AADSTS7000215/.test(text)) {
    return `Microsoft kennt dieses Zertifikat oder die App nicht. Ist das Zertifikat in der App-Registrierung hochgeladen und stimmen Mandanten- und Anwendungs-ID? (${text})`
  }
  if (/AADSTS90002|AADSTS900023/.test(text)) return `Die Mandanten-ID ist unbekannt. (${text})`
  if (e.status === 403 || e.code === 'ErrorAccessDenied' || e.code === 'Authorization_RequestDenied') {
    return `Microsoft hat den Zugriff verweigert. Prüfe die Rechte der App (RBAC für Anwendungen in Exchange Online). (${text})`
  }
  if (e.status === 404 || e.code === 'ErrorInvalidUser' || e.code === 'MailboxNotEnabledForRESTAPI') return `Das Postfach wurde bei Microsoft nicht gefunden. (${text})`
  return `Microsoft meldet einen Fehler: ${text}`
}

export class MicrosoftGraph {
  constructor(
    private readonly pool: Pool,
    private readonly crypto: Crypto,
    private readonly endpoints: GraphEndpoints = MICROSOFT,
    private readonly fetchImpl: Fetch = fetch,
  ) {}

  async settings(): Promise<GraphSettings> {
    const row = await one<{ tenantId: string | null, clientId: string | null, appObjectId: string | null, mailbox: string | null, fetchEnabled: number, sendEnabled: number }>(this.pool,
      `SELECT tenant_id AS tenantId, client_id AS clientId, app_object_id AS appObjectId, mailbox, fetch_enabled AS fetchEnabled,
        send_enabled AS sendEnabled FROM graph_settings WHERE id = 1`)
    const certificates = (await rows<GraphCertificateInfo & { addedByCockpit: number | boolean }>(this.pool,
      `SELECT ${CERT_COLUMNS} FROM graph_certificates WHERE status <> 'retired' ORDER BY id DESC`))
      .map(c => ({ ...c, addedByCockpit: Boolean(c.addedByCockpit) }))
    return {
      tenantId: row?.tenantId ?? null,
      clientId: row?.clientId ?? null,
      appObjectId: row?.appObjectId ?? null,
      mailbox: row?.mailbox ?? null,
      fetchEnabled: Boolean(row?.fetchEnabled),
      sendEnabled: Boolean(row?.sendEnabled),
      certificates,
    }
  }

  async save(input: GraphSettingsInput, now: string): Promise<void> {
    await exec(this.pool, `INSERT INTO graph_settings (id, tenant_id, client_id, app_object_id, mailbox, fetch_enabled, send_enabled, updated_at)
      VALUES (1, ?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE tenant_id = VALUES(tenant_id), client_id = VALUES(client_id),
      app_object_id = VALUES(app_object_id), mailbox = VALUES(mailbox), fetch_enabled = VALUES(fetch_enabled), send_enabled = VALUES(send_enabled),
      updated_at = VALUES(updated_at)`,
    [input.tenantId, input.clientId, input.appObjectId, input.mailbox, input.fetchEnabled ? 1 : 0, input.sendEnabled ? 1 : 0, now])
  }

  /** Is fetching or sending through Graph switched on? (Cheap: one row, no call to Microsoft.) */
  async enabled(part: 'fetch' | 'send'): Promise<boolean> {
    const row = await one<{ on: number }>(this.pool, `SELECT ${part === 'fetch' ? 'fetch_enabled' : 'send_enabled'} AS \`on\` FROM graph_settings WHERE id = 1`)
    return Boolean(row?.on)
  }

  /**
   * Makes a new key and certificate to be uploaded in the Entra portal. A certificate made
   * before and not yet confirmed is replaced; active ones stay until the new one works.
   */
  async createCertificate(now: Date, nowSql: string): Promise<GraphCertificateInfo> {
    await exec(this.pool, `DELETE FROM graph_certificates WHERE status = 'pending'`)
    return this.store(createCertificate('Steuten IT Solutions Cockpit', now, CERTIFICATE_DAYS), 'pending', null, nowSql)
  }

  private async store(cert: ReturnType<typeof createCertificate>, status: GraphCertificateInfo['status'], keyId: string | null, now: string): Promise<GraphCertificateInfo> {
    const result = await exec(this.pool, `INSERT INTO graph_certificates (thumbprint, certificate, private_key, key_id, not_before, not_after, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, [cert.thumbprint, cert.certificatePem, this.crypto.encrypt(cert.keyPem), keyId, cert.notBefore, cert.notAfter, status, now, now])
    return (await one<GraphCertificateInfo>(this.pool, `SELECT ${CERT_COLUMNS} FROM graph_certificates WHERE id = ?`, [result.insertId]))!
  }

  /** The public certificate in PEM (for the download), or null. */
  async certificatePem(id: number): Promise<string | null> {
    return (await one<{ pem: string }>(this.pool, `SELECT certificate AS pem FROM graph_certificates WHERE id = ? AND status <> 'retired'`, [id]))?.pem ?? null
  }

  /** Certificates to sign in with: a new one first (so it is confirmed when it works), then the active, then the replaced ones. */
  private async signingCertificates(): Promise<(ClientCertificate & { status: string, keyId: string | null, notAfter: string })[]> {
    const list = await rows<{ id: number, certificate: string, key: string, status: string, keyId: string | null, notAfter: string }>(this.pool,
      `SELECT id, certificate, private_key AS \`key\`, status, key_id AS keyId, not_after AS notAfter FROM graph_certificates
       WHERE status <> 'retired' ORDER BY FIELD(status, 'pending', 'active', 'retiring'), id DESC`)
    return list.map(c => ({ id: c.id, certificatePem: c.certificate, keyPem: this.crypto.decrypt(c.key), status: c.status, keyId: c.keyId, notAfter: c.notAfter }))
  }

  /** A client, or null while tenant, app id or certificate is missing. */
  async client(): Promise<GraphClient | null> {
    const settings = await this.settings()
    if (settings.tenantId === null || settings.clientId === null) return null
    const certificates = await this.signingCertificates()
    if (certificates.length === 0) return null
    return new GraphClient(settings.tenantId, settings.clientId, certificates, this.endpoints, this.fetchImpl)
  }

  /**
   * Notes which certificate Microsoft accepted. A new one becomes active then, and the
   * certificates active before it are retired at the next renew() run.
   */
  async remember(client: GraphClient, now: string): Promise<void> {
    const used = client.usedCertificate
    if (used === null) return
    const row = await one<{ status: string }>(this.pool, 'SELECT status FROM graph_certificates WHERE id = ?', [used.id])
    if (row?.status === 'pending') {
      await exec(this.pool, `UPDATE graph_certificates SET status = 'retiring', updated_at = ? WHERE status = 'active'`, [now])
      await exec(this.pool, `UPDATE graph_certificates SET status = 'active', updated_at = ? WHERE id = ?`, [now, used.id])
    }
    await exec(this.pool, 'UPDATE graph_certificates SET last_used_at = ? WHERE id = ?', [now, used.id])
  }

  /** "Verbindung testen": signs in and, if a mailbox is set, opens its inbox. */
  async test(now: string): Promise<string> {
    const client = await this.client()
    if (client === null) throw new Error('Bitte trage Mandanten-ID und Anwendungs-ID ein und erzeuge ein Zertifikat.')
    try {
      await client.accessToken()
      await this.remember(client, now)
      const mailbox = (await this.settings()).mailbox
      if (mailbox === null) return 'Anmeldung bei Microsoft erfolgreich.'
      const inbox = await client.json<{ totalItemCount?: number }>('GET', `/users/${encodeURIComponent(mailbox)}/mailFolders/inbox?$select=totalItemCount`)
      return `Anmeldung bei Microsoft erfolgreich. Posteingang von ${mailbox}: ${inbox.totalItemCount ?? 0} E-Mail(s).`
    }
    catch (e) {
      throw new Error(graphProblem(e), { cause: e })
    }
  }

  /**
   * Background job: renews the certificate in time and removes replaced ones at Microsoft.
   * Returns a message for the job log when it did something, null otherwise.
   */
  async renew(now: Date, nowSql: string): Promise<string | null> {
    const settings = await this.settings()
    if (settings.appObjectId === null || !settings.certificates.some(c => c.status === 'active')) return null
    const client = await this.client()
    if (client === null) return null
    const certificates = await this.signingCertificates()
    const active = certificates.find(c => c.status === 'active')!
    try {
      // 1. Replaced certificates: remove them at Microsoft once the newest active one signs in.
      const retiring = certificates.filter(c => c.status === 'retiring')
      if (retiring.length > 0) {
        await client.accessToken()
        await this.remember(client, nowSql)
        if (client.usedCertificate?.id !== active.id) return null // the new one is not accepted yet: next run
        for (const old of retiring) {
          if (old.keyId !== null) {
            await client.removeKey(settings.appObjectId, old.keyId, active).catch((e: unknown) => {
              // Already removed by hand in the portal: nothing left to do.
              if (!(e instanceof GraphError && (e.status === 404 || e.status === 400))) throw e
            })
          }
          await exec(this.pool, `UPDATE graph_certificates SET status = 'retired', updated_at = ? WHERE id = ?`, [nowSql, old.id])
        }
        return 'Microsoft: altes Zertifikat entfernt'
      }
      // 2. The active certificate runs out soon: add the next one, proven with the current one.
      const renewAt = new Date(`${active.notAfter.replace(' ', 'T')}Z`).getTime() - RENEW_DAYS_BEFORE * 86400_000
      if (now.getTime() < renewAt) return null
      const next = createCertificate('Steuten IT Solutions Cockpit', now, CERTIFICATE_DAYS)
      const keyId = await client.addKey(settings.appObjectId, next.certificatePem, active)
      await exec(this.pool, `UPDATE graph_certificates SET status = 'retiring', updated_at = ? WHERE status = 'active'`, [nowSql])
      await this.store(next, 'active', keyId, nowSql)
      return 'Microsoft: Zertifikat erneuert'
    }
    catch (e) {
      throw new Error(graphProblem(e), { cause: e })
    }
  }
}
