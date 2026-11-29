import { and, asc, eq, isNull, like, ne, or, sql } from 'drizzle-orm'
import { pushSubscriptions, users } from '../../database/schema'
import type { Database } from '../db'
import { utc } from '../time'

// Web push subscriptions: only the endpoint is stored, pushes carry no payload
// (src/Notify/PushSubscriptionRepository.php).

export interface PushSubscription { endpoint: string, createdAt: string, lastError: string | null }

export class PushSubscriptionRepository {
  constructor(private readonly db: Database) {}

  async add(userId: number, endpoint: string): Promise<void> {
    await this.db.insert(pushSubscriptions).values({ userId, endpoint, createdAt: utc() })
      .onDuplicateKeyUpdate({ set: { userId: sql`VALUES(user_id)`, lastError: null } })
  }

  async remove(endpoint: string): Promise<void> {
    await this.db.delete(pushSubscriptions).where(eq(pushSubscriptions.endpoint, endpoint))
  }

  async markError(endpoint: string, error: string): Promise<void> {
    await this.db.update(pushSubscriptions).set({ lastError: [...error].slice(0, 255).join('') }).where(eq(pushSubscriptions.endpoint, endpoint))
  }

  /**
   * The devices to notify: only those of active super users, because the pushes announce
   * alerts of the operations area. A user who loses super or is disabled gets none.
   */
  async all(): Promise<PushSubscription[]> {
    return this.db.select({ endpoint: pushSubscriptions.endpoint, createdAt: pushSubscriptions.createdAt, lastError: pushSubscriptions.lastError })
      .from(pushSubscriptions)
      .innerJoin(users, eq(users.id, pushSubscriptions.userId))
      .where(and(
        isNull(users.disabledAt),
        ne(users.passwordHash, ''),
        or(eq(users.roles, 'super'), like(users.roles, 'super,%'), like(users.roles, '%,super'), like(users.roles, '%,super,%')),
      ))
      .orderBy(asc(pushSubscriptions.createdAt))
  }

  async removeForUser(userId: number): Promise<void> {
    await this.db.delete(pushSubscriptions).where(eq(pushSubscriptions.userId, userId))
  }
}
