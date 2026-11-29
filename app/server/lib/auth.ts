import { createHash, randomBytes } from 'node:crypto'
import { and, asc, count, eq, gt, gte, isNull, lt, or } from 'drizzle-orm'
import { keepsSuper, parseRoles, type Role, storeRoles } from '#shared/lib/access'
import type { Crypto } from './crypto'
import type { Database } from './db'
import { authAttempts, authEvents, pushSubscriptions, recoveryCodes, userInvitations, users, webSessions } from '../database/schema'
import { utc } from './time'

// The same rules as the PHP cockpit (src/Auth/*), working on the same tables.

export type User = typeof users.$inferSelect

/** How long an invitation link works. */
export const INVITATION_SECONDS = 48 * 3600

/** Can log in: set up (password and authenticator app) and not disabled. */
export function isActive(user: Pick<User, 'passwordHash' | 'disabledAt'>): boolean {
  return user.passwordHash !== '' && user.disabledAt === null
}

/** A change refused because it would break a rule, e.g. the last super user; message in German. */
export class UserChangeError extends Error {}

export interface UserProfile { firstName: string | null, lastName: string | null, email: string | null, roles: Role[] }

export interface Invitation { id: number, userId: number, expiresAt: string }

/** A unique key was violated, e.g. a username that exists already (drizzle wraps the driver error). */
function isDuplicate(e: unknown): boolean {
  const error = e as { cause?: { code?: string }, code?: string }
  return error.cause?.code === 'ER_DUP_ENTRY' || error.code === 'ER_DUP_ENTRY'
}

function tokenHash(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

export const THROTTLE_WINDOW_SECONDS = 15 * 60
export const MAX_FAILURES_PER_ACCOUNT = 5
export const MAX_FAILURES_PER_IP = 20

export class UserRepository {
  constructor(private readonly db: Database) {}

  async findByUsername(username: string): Promise<User | null> {
    const rows = await this.db.select().from(users).where(eq(users.username, username)).limit(1)
    return rows[0] ?? null
  }

  async findById(id: number): Promise<User | null> {
    const rows = await this.db.select().from(users).where(eq(users.id, id)).limit(1)
    return rows[0] ?? null
  }

  /** Stores the step of an accepted code; false if it (or a later one) was already used. */
  async claimTotpStep(userId: number, step: number): Promise<boolean> {
    const [result] = await this.db.update(users)
      .set({ totpLastStep: step })
      .where(and(eq(users.id, userId), or(isNull(users.totpLastStep), lt(users.totpLastStep, step))))
    return result.affectedRows === 1
  }

  /** Marks a recovery code as used; false if it is unknown or already used. */
  async useRecoveryCode(userId: number, codeHash: string): Promise<boolean> {
    const [result] = await this.db.update(recoveryCodes)
      .set({ usedAt: utc() })
      .where(and(eq(recoveryCodes.userId, userId), eq(recoveryCodes.codeHash, codeHash), isNull(recoveryCodes.usedAt)))
    return result.affectedRows === 1
  }

  async remainingRecoveryCodes(userId: number): Promise<number> {
    const [row] = await this.db.select({ n: count() }).from(recoveryCodes)
      .where(and(eq(recoveryCodes.userId, userId), isNull(recoveryCodes.usedAt)))
    return row?.n ?? 0
  }

  async updatePasswordHash(userId: number, hash: string): Promise<void> {
    await this.db.update(users).set({ passwordHash: hash }).where(eq(users.id, userId))
  }

  /** Stores the first name for the greeting; null removes it. */
  async setFirstName(userId: number, firstName: string | null): Promise<void> {
    await this.db.update(users).set({ firstName }).where(eq(users.id, userId))
  }

  async all(): Promise<User[]> {
    return this.db.select().from(users).orderBy(asc(users.username))
  }

  /** Open (unused, unexpired) invitation per user id. */
  async openInvitations(): Promise<Map<number, string>> {
    const rows = await this.db.select({ userId: userInvitations.userId, expiresAt: userInvitations.expiresAt }).from(userInvitations)
      .where(and(isNull(userInvitations.usedAt), gt(userInvitations.expiresAt, utc())))
    return new Map(rows.map(r => [r.userId, r.expiresAt]))
  }

  /** A user who still has to accept an invitation; false if the username is taken. */
  async createInvited(username: string, profile: UserProfile): Promise<number | null> {
    try {
      const [created] = await this.db.insert(users).values({
        username, firstName: profile.firstName, lastName: profile.lastName, email: profile.email, roles: storeRoles(profile.roles),
        passwordHash: '', totpSecretEnc: '', createdAt: utc(),
      }).$returningId()
      return created!.id
    }
    catch (e) {
      if (isDuplicate(e)) return null
      throw e
    }
  }

  /** Changes username, names, e-mail and roles; false if the new username is taken. */
  async updateProfile(userId: number, username: string, profile: UserProfile): Promise<boolean> {
    try {
      await this.guarded(userId, u => ({ ...u, roles: profile.roles }), async (tx) => {
        await tx.update(users).set({ username, firstName: profile.firstName, lastName: profile.lastName, email: profile.email, roles: storeRoles(profile.roles) }).where(eq(users.id, userId))
      })
      return true
    }
    catch (e) {
      if (isDuplicate(e)) return false
      throw e
    }
  }

  /** Disabling ends the user's sessions and push subscriptions at once. */
  async setDisabled(userId: number, disabled: boolean): Promise<void> {
    await this.guarded(userId, u => ({ ...u, active: disabled ? false : u.setUp }), async (tx) => {
      await tx.update(users).set({ disabledAt: disabled ? utc() : null }).where(eq(users.id, userId))
      if (disabled) await this.endAccess(tx, userId)
    })
  }

  /** Removes password, authenticator app and recovery codes; the user needs a new invitation. */
  async resetAccess(userId: number): Promise<void> {
    await this.guarded(userId, u => ({ ...u, active: false }), async (tx) => {
      await tx.update(users).set({ passwordHash: '', totpSecretEnc: '', totpLastStep: null }).where(eq(users.id, userId))
      await tx.delete(recoveryCodes).where(eq(recoveryCodes.userId, userId))
      await this.endAccess(tx, userId)
    })
  }

  /** Deletes a user who never set up the access (e.g. a typo in the username); false otherwise. */
  async deleteInvited(userId: number): Promise<boolean> {
    const [result] = await this.db.delete(users).where(and(eq(users.id, userId), eq(users.passwordHash, ''), isNull(users.lastLoginAt)))
    return result.affectedRows === 1
  }

  /** A new invitation link; earlier unused links of the user stop working. Returns the token. */
  async invite(userId: number, createdBy: number | null): Promise<{ token: string, expiresAt: string }> {
    const token = randomBytes(32).toString('hex')
    const expiresAt = utc(INVITATION_SECONDS)
    await this.db.transaction(async (tx) => {
      await tx.delete(userInvitations).where(and(eq(userInvitations.userId, userId), isNull(userInvitations.usedAt)))
      await tx.insert(userInvitations).values({ userId, tokenHash: tokenHash(token), createdBy, createdAt: utc(), expiresAt })
    })
    return { token, expiresAt }
  }

  /** The invitation of a link if it can still be used, with its user (who must not be disabled). */
  async findInvitation(token: string): Promise<{ invitation: Invitation, user: User } | null> {
    if (!/^[a-f0-9]{64}$/.test(token)) return null
    const rows = await this.db.select().from(userInvitations)
      .innerJoin(users, eq(users.id, userInvitations.userId))
      .where(and(eq(userInvitations.tokenHash, tokenHash(token)), isNull(userInvitations.usedAt), gt(userInvitations.expiresAt, utc())))
      .limit(1)
    const row = rows[0]
    if (row === undefined || row.users.disabledAt !== null) return null
    return { invitation: { id: row.user_invitations.id, userId: row.user_invitations.userId, expiresAt: row.user_invitations.expiresAt }, user: row.users }
  }

  /**
   * Uses the invitation and stores password, authenticator app and recovery codes, in one
   * transaction; false if the link was used or expired in the meantime.
   */
  async acceptInvitation(invitationId: number, userId: number, passwordHash: string, totpSecretEnc: string, totpStep: number, recoveryCodeHashes: string[]): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      const [claimed] = await tx.update(userInvitations).set({ usedAt: utc() })
        .where(and(eq(userInvitations.id, invitationId), eq(userInvitations.userId, userId), isNull(userInvitations.usedAt), gt(userInvitations.expiresAt, utc())))
      if (claimed.affectedRows !== 1) return false
      await tx.update(users).set({ passwordHash, totpSecretEnc, totpLastStep: totpStep }).where(and(eq(users.id, userId), isNull(users.disabledAt)))
      await tx.delete(recoveryCodes).where(eq(recoveryCodes.userId, userId))
      for (const codeHash of recoveryCodeHashes) {
        await tx.insert(recoveryCodes).values({ userId, codeHash })
      }
      return true
    })
  }

  /** Sessions and push subscriptions of a user end, e.g. when disabled. */
  private async endAccess(tx: Parameters<Parameters<Database['transaction']>[0]>[0], userId: number): Promise<void> {
    await tx.delete(webSessions).where(eq(webSessions.userId, userId))
    await tx.delete(pushSubscriptions).where(eq(pushSubscriptions.userId, userId))
  }

  /**
   * Runs a change of one user only if afterwards a super user can still log in. All user rows
   * are locked first, so two changes at the same moment cannot both remove "the other" super.
   */
  private async guarded(
    userId: number,
    after: (u: { roles: Role[], active: boolean, setUp: boolean }) => { roles: Role[], active: boolean },
    apply: (tx: Parameters<Parameters<Database['transaction']>[0]>[0]) => Promise<void>,
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      const rows = await tx.select({ id: users.id, roles: users.roles, passwordHash: users.passwordHash, disabledAt: users.disabledAt })
        .from(users).for('update')
      if (!rows.some(r => r.id === userId)) throw new UserChangeError('Diesen Benutzer gibt es nicht.')
      const state = rows.map((r) => {
        const current = { roles: parseRoles(r.roles), active: isActive(r), setUp: r.passwordHash !== '' }
        return r.id === userId ? after(current) : current
      })
      if (!keepsSuper(state)) {
        throw new UserChangeError('Das geht nicht: Danach gäbe es keinen aktiven Benutzer mit der Rolle Super mehr, und niemand könnte Benutzer oder Einstellungen verwalten.')
      }
      await apply(tx)
    })
  }

  async count(): Promise<number> {
    const [row] = await this.db.select({ n: count() }).from(users)
    return row?.n ?? 0
  }

  /** The first account with its recovery codes, in one transaction. */
  async create(username: string, passwordHash: string, totpSecretEnc: string, totpStep: number, recoveryCodeHashes: string[]): Promise<number> {
    return this.db.transaction(async (tx) => {
      // The first account manages everything else, so it is super.
      const [created] = await tx.insert(users).values({ username, roles: 'super', passwordHash, totpSecretEnc, totpLastStep: totpStep, createdAt: utc() }).$returningId()
      for (const codeHash of recoveryCodeHashes) {
        await tx.insert(recoveryCodes).values({ userId: created!.id, codeHash })
      }
      return created!.id
    })
  }

  async touchLogin(userId: number): Promise<void> {
    await this.db.update(users).set({ lastLoginAt: utc() }).where(eq(users.id, userId))
  }
}

/**
 * Failed attempts per account and per IP within 15 minutes. Usernames and IPs are
 * stored only as keyed hashes.
 */
export class Throttle {
  constructor(private readonly db: Database, private readonly crypto: Crypto) {}

  async isBlocked(username: string, ip: string): Promise<boolean> {
    return (await this.failures('account', username)) >= MAX_FAILURES_PER_ACCOUNT
      || (await this.failures('ip', ip)) >= MAX_FAILURES_PER_IP
  }

  async recordFailure(username: string, ip: string): Promise<void> {
    const now = utc()
    await this.db.insert(authAttempts).values([
      { scope: 'account', keyHash: this.key('account', username), createdAt: now },
      { scope: 'ip', keyHash: this.key('ip', ip), createdAt: now },
    ])
    // Keep the table small; a day is far longer than any window.
    await this.db.delete(authAttempts).where(lt(authAttempts.createdAt, utc(-86400)))
  }

  async clearAccount(username: string): Promise<void> {
    await this.db.delete(authAttempts)
      .where(and(eq(authAttempts.scope, 'account'), eq(authAttempts.keyHash, this.key('account', username))))
  }

  private async failures(scope: 'account' | 'ip', value: string): Promise<number> {
    const [row] = await this.db.select({ n: count() }).from(authAttempts).where(and(
      eq(authAttempts.scope, scope),
      eq(authAttempts.keyHash, this.key(scope, value)),
      gte(authAttempts.createdAt, utc(-THROTTLE_WINDOW_SECONDS)),
    ))
    return row?.n ?? 0
  }

  private key(scope: string, value: string): string {
    return this.crypto.hash(`throttle-${scope}`, value.toLowerCase())
  }
}

/** Security log: logins, failures, logouts. The IP is stored as a keyed hash only. */
export class AuthLog {
  constructor(private readonly db: Database, private readonly crypto: Crypto) {}

  async record(event: string, userId: number | null, ip: string): Promise<void> {
    await this.db.insert(authEvents).values({ userId, event, ipHash: this.crypto.hash('ip', ip), createdAt: utc() })
  }
}
