import { and, count, desc, eq, gt, isNull, lt } from 'drizzle-orm'
import type { Database } from '../db'
import { mcpCalls, oauthClients, oauthCodes, oauthGrants, oauthTokens, users } from '../../database/schema'
import { utc } from '../time'
import {
  ACCESS_TOKEN_SECONDS, CODE_SECONDS, newClientId, newToken, OAuthError, pkceMatches, REFRESH_TOKEN_SECONDS, UPLOAD_TOKEN_SECONDS,
  type AuthMethod, type Registration, safeEqual, tokenHash,
} from './oauth'

// The rows of the OAuth server (migration 0036): clients, confirmed accesses ("grants"), one-time
// codes and tokens, and the log of tool calls. The rules themselves are in oauth.ts.

export interface Client {
  id: string
  name: string
  redirectUris: string[]
  authMethod: AuthMethod
  secretHash: string | null
}

export interface TokenPair {
  access_token: string
  token_type: 'Bearer'
  expires_in: number
  refresh_token: string
  scope: string
}

/** Who a valid access token belongs to. */
export interface TokenOwner {
  userId: number
  grantId: number
  clientId: string
  scope: string
}

/** One entry of "Verbundene Apps". */
export interface Connection {
  id: number
  clientName: string
  scope: string
  createdAt: string
  lastUsedAt: string | null
}

/** Unused registrations disappear after a day; Claude registers again when it needs to. */
const UNUSED_CLIENT_SECONDS = 24 * 3600
/** Tool calls are kept for this long (the log and the rate limit). */
export const CALL_LOG_DAYS = 180

export class OAuthStore {
  constructor(private readonly db: Database) {}

  /** Stores a registered client; returns its id and, unless it is public, its secret (shown once). */
  async register(registration: Registration): Promise<{ id: string, secret: string | null }> {
    const id = newClientId()
    const secret = registration.authMethod === 'none' ? null : newToken('ckc')
    await this.db.insert(oauthClients).values({
      id,
      secretHash: secret === null ? null : tokenHash(secret),
      name: registration.name,
      redirectUris: JSON.stringify(registration.redirectUris),
      authMethod: registration.authMethod,
      createdAt: utc(),
    })
    return { id, secret }
  }

  async client(id: string): Promise<Client | null> {
    if (!/^[a-f0-9]{32}$/.test(id)) return null
    const [row] = await this.db.select().from(oauthClients).where(eq(oauthClients.id, id)).limit(1)
    if (row === undefined) return null
    return { id: row.id, name: row.name, redirectUris: JSON.parse(row.redirectUris) as string[], authMethod: row.authMethod as AuthMethod, secretHash: row.secretHash }
  }

  /**
   * The client of a token request, with its credentials checked: a public client ("none") sends
   * only its id, the others their secret too. Throws invalid_client (401).
   */
  async authenticate(id: string, secret: string | null): Promise<Client> {
    const client = await this.client(id)
    if (client === null) throw new OAuthError('invalid_client', 'Unknown client.', 401)
    if (client.authMethod === 'none') return client
    if (secret === null || client.secretHash === null || !safeEqual(tokenHash(secret), client.secretHash)) {
      throw new OAuthError('invalid_client', 'Wrong or missing client secret.', 401)
    }
    return client
  }

  /** A one-time code after the user allowed the access. */
  async createCode(input: { clientId: string, userId: number, redirectUri: string, challenge: string, scope: string }): Promise<string> {
    const code = newToken('ckx')
    await this.db.insert(oauthCodes).values({
      codeHash: tokenHash(code), ...input, createdAt: utc(), expiresAt: utc(CODE_SECONDS),
    })
    return code
  }

  /**
   * Swaps a code for tokens. The code works once, for the client and redirect URI it was made
   * for, and only with the PKCE verifier. Each successful swap starts a new grant.
   */
  async exchangeCode(client: Client, code: string, redirectUri: string, verifier: string): Promise<TokenPair> {
    const hash = tokenHash(code)
    const [row] = await this.db.select().from(oauthCodes).where(eq(oauthCodes.codeHash, hash)).limit(1)
    if (row === undefined || row.clientId !== client.id || row.usedAt !== null || row.expiresAt < utc()) {
      throw new OAuthError('invalid_grant', 'The code is unknown, expired or already used.')
    }
    if (row.redirectUri !== redirectUri) throw new OAuthError('invalid_grant', 'redirect_uri does not match.')
    if (!pkceMatches(verifier, row.challenge)) throw new OAuthError('invalid_grant', 'code_verifier does not match.')
    // Claimed in one statement, so two parallel requests cannot both use it.
    const [claimed] = await this.db.update(oauthCodes).set({ usedAt: utc() })
      .where(and(eq(oauthCodes.codeHash, hash), isNull(oauthCodes.usedAt)))
    if (claimed.affectedRows !== 1) throw new OAuthError('invalid_grant', 'The code was already used.')
    if (!(await this.userActive(row.userId))) throw new OAuthError('invalid_grant', 'The user cannot log in any more.')

    const [grant] = await this.db.insert(oauthGrants).values({
      userId: row.userId, clientId: client.id, scope: row.scope, createdAt: utc(), lastUsedAt: utc(),
    }).$returningId()
    return this.issue(grant!.id, row.scope)
  }

  /**
   * New tokens for a refresh token, which is used up by it (rotation). A refresh token that
   * comes a second time means someone else has a copy: the whole grant is revoked.
   */
  async refresh(client: Client, refreshToken: string): Promise<TokenPair> {
    const hash = tokenHash(refreshToken)
    const [row] = await this.db.select({ token: oauthTokens, grant: oauthGrants }).from(oauthTokens)
      .innerJoin(oauthGrants, eq(oauthGrants.id, oauthTokens.grantId))
      .where(and(eq(oauthTokens.tokenHash, hash), eq(oauthTokens.kind, 'refresh'))).limit(1)
    if (row === undefined || row.grant.clientId !== client.id || row.grant.revokedAt !== null || row.token.expiresAt < utc()) {
      throw new OAuthError('invalid_grant', 'The refresh token is unknown, expired or revoked.')
    }
    const [claimed] = await this.db.update(oauthTokens).set({ usedAt: utc() })
      .where(and(eq(oauthTokens.tokenHash, hash), isNull(oauthTokens.usedAt)))
    if (claimed.affectedRows !== 1) {
      await this.revoke(row.grant.id)
      throw new OAuthError('invalid_grant', 'The refresh token was already used; the access was revoked.')
    }
    if (!(await this.userActive(row.grant.userId))) throw new OAuthError('invalid_grant', 'The user cannot log in any more.')
    return this.issue(row.grant.id, row.grant.scope)
  }

  private async issue(grantId: number, scope: string): Promise<TokenPair> {
    const access = newToken('cka')
    const refresh = newToken('ckr')
    const now = utc()
    await this.db.insert(oauthTokens).values([
      { tokenHash: tokenHash(access), grantId, kind: 'access', createdAt: now, expiresAt: utc(ACCESS_TOKEN_SECONDS) },
      { tokenHash: tokenHash(refresh), grantId, kind: 'refresh', createdAt: now, expiresAt: utc(REFRESH_TOKEN_SECONDS) },
    ])
    return { access_token: access, token_type: 'Bearer', expires_in: ACCESS_TOKEN_SECONDS, refresh_token: refresh, scope }
  }

  /**
   * The owner of a valid access token: not expired, grant not revoked, user still active
   * (a disabled user loses every connection at once). Notes the use for "Verbundene Apps".
   */
  async verifyAccess(token: string): Promise<TokenOwner | null> {
    const owner = await this.owner(token, 'access')
    if (owner === null) return null
    // Written at most once a minute, not on every call.
    const now = utc()
    if (owner.lastUsedAt === null || owner.lastUsedAt < utc(-60)) {
      await this.db.update(oauthGrants).set({ lastUsedAt: now }).where(eq(oauthGrants.id, owner.grantId))
    }
    return { userId: owner.userId, grantId: owner.grantId, clientId: owner.clientId, scope: owner.scope }
  }

  /**
   * A token that sends one file to /mcp/upload and opens nothing else. It hangs on the connection's
   * grant, so ending the connection ends it too.
   */
  async createUpload(grantId: number): Promise<{ token: string, expiresAt: string }> {
    const token = newToken('cku')
    const expiresAt = utc(UPLOAD_TOKEN_SECONDS)
    await this.db.insert(oauthTokens).values({ tokenHash: tokenHash(token), grantId, kind: 'upload', createdAt: utc(), expiresAt })
    return { token, expiresAt }
  }

  /** The owner of an upload token that was not used yet; does not use it up. */
  async verifyUpload(token: string): Promise<TokenOwner | null> {
    return this.owner(token, 'upload')
  }

  /** Uses an upload token up; false if another request was faster. */
  async claimUpload(token: string): Promise<boolean> {
    const [claimed] = await this.db.update(oauthTokens).set({ usedAt: utc() })
      .where(and(eq(oauthTokens.tokenHash, tokenHash(token)), eq(oauthTokens.kind, 'upload'), isNull(oauthTokens.usedAt)))
    return claimed.affectedRows === 1
  }

  private async owner(token: string, kind: 'access' | 'upload'): Promise<(TokenOwner & { lastUsedAt: string | null }) | null> {
    const [row] = await this.db.select({ grant: oauthGrants, user: users }).from(oauthTokens)
      .innerJoin(oauthGrants, eq(oauthGrants.id, oauthTokens.grantId))
      .innerJoin(users, eq(users.id, oauthGrants.userId))
      .where(and(eq(oauthTokens.tokenHash, tokenHash(token)), eq(oauthTokens.kind, kind), isNull(oauthTokens.usedAt),
        gt(oauthTokens.expiresAt, utc()), isNull(oauthGrants.revokedAt)))
      .limit(1)
    if (row === undefined || row.user.passwordHash === '' || row.user.disabledAt !== null) return null
    return { userId: row.user.id, grantId: row.grant.id, clientId: row.grant.clientId, scope: row.grant.scope, lastUsedAt: row.grant.lastUsedAt }
  }

  async revoke(grantId: number, userId?: number): Promise<boolean> {
    const where = userId === undefined ? eq(oauthGrants.id, grantId) : and(eq(oauthGrants.id, grantId), eq(oauthGrants.userId, userId))
    const [result] = await this.db.update(oauthGrants).set({ revokedAt: utc() }).where(and(where, isNull(oauthGrants.revokedAt)))
    if (result.affectedRows === 1) await this.db.delete(oauthTokens).where(eq(oauthTokens.grantId, grantId))
    return result.affectedRows === 1
  }

  /** The user's active connections, newest use first. A grant counts while it has a refresh token. */
  async connections(userId: number): Promise<Connection[]> {
    const rows = await this.db.selectDistinct({ grant: oauthGrants, clientName: oauthClients.name }).from(oauthGrants)
      .innerJoin(oauthClients, eq(oauthClients.id, oauthGrants.clientId))
      .innerJoin(oauthTokens, and(eq(oauthTokens.grantId, oauthGrants.id), eq(oauthTokens.kind, 'refresh'), isNull(oauthTokens.usedAt), gt(oauthTokens.expiresAt, utc())))
      .where(and(eq(oauthGrants.userId, userId), isNull(oauthGrants.revokedAt)))
      .orderBy(desc(oauthGrants.lastUsedAt))
    return rows.map(r => ({ id: r.grant.id, clientName: r.clientName, scope: r.grant.scope, createdAt: r.grant.createdAt, lastUsedAt: r.grant.lastUsedAt }))
  }

  /** Logs a tool call. */
  async logCall(owner: TokenOwner, tool: string, ok: boolean): Promise<void> {
    await this.db.insert(mcpCalls).values({ userId: owner.userId, grantId: owner.grantId, tool: tool.slice(0, 64), ok, createdAt: utc() })
  }

  /** Tool calls of the user in the last minute, for the rate limit. */
  async callsLastMinute(userId: number): Promise<number> {
    const [row] = await this.db.select({ n: count() }).from(mcpCalls).where(and(eq(mcpCalls.userId, userId), gt(mcpCalls.createdAt, utc(-60))))
    return row?.n ?? 0
  }

  /** Removes what is no longer needed: expired codes and tokens, unused clients, old call logs. */
  async cleanup(): Promise<void> {
    const now = utc()
    await this.db.delete(oauthCodes).where(lt(oauthCodes.expiresAt, utc(-3600)))
    // Used refresh tokens stay until they expire, so a second use is still recognised.
    await this.db.delete(oauthTokens).where(lt(oauthTokens.expiresAt, now))
    await this.db.delete(mcpCalls).where(lt(mcpCalls.createdAt, utc(-CALL_LOG_DAYS * 24 * 3600)))
    // Clients nobody connected within a day of their registration.
    const unused = await this.db.select({ id: oauthClients.id }).from(oauthClients)
      .leftJoin(oauthGrants, eq(oauthGrants.clientId, oauthClients.id))
      .where(and(isNull(oauthGrants.id), lt(oauthClients.createdAt, utc(-UNUSED_CLIENT_SECONDS))))
    for (const { id } of unused) await this.db.delete(oauthClients).where(eq(oauthClients.id, id))
  }

  private async userActive(userId: number): Promise<boolean> {
    const [user] = await this.db.select({ passwordHash: users.passwordHash, disabledAt: users.disabledAt }).from(users).where(eq(users.id, userId)).limit(1)
    return user !== undefined && user.passwordHash !== '' && user.disabledAt === null
  }
}
