import { randomBytes } from 'node:crypto'
import type { Pool } from 'mysql2/promise'
import { formatKey, type KeyInstallation, normalizeKey, type Offer, type UpdateKey } from '#shared/lib/updateKeys'
import { type ContractState, contractState } from '#shared/lib/maintenance'
import type { Crypto } from '../crypto'
import { exec, one, rows, type Sql, transaction } from '../erp/sql'
import { SubscriptionRepository } from '../erp/subscriptions'
import { sha256 } from './signed'

interface Row {
  id: number, kompanie: string, name: string, subscriptionId: number | null, subscriptionName: string | null, customerName: string | null
  offer: Offer | null, note: string | null, blockedAt: string | null, createdAt: string, replacedAt: string | null
}
const SELECT = `SELECT k.id, k.kompanie, k.name, k.subscription_id AS subscriptionId, s.name AS subscriptionName, c.name AS customerName,
  k.offer, k.note, k.blocked_at AS blockedAt, k.created_at AS createdAt, k.replaced_at AS replacedAt
  FROM update_keys k LEFT JOIN subscriptions s ON s.id = k.subscription_id LEFT JOIN customers c ON c.id = s.customer_id`

export interface KeyInput { name: string, subscriptionId: number | null, offer: Offer | null, note: string | null }
/** A maintenance contract to choose for a key; repo: the company's own repository, if it has one. */
export interface ContractChoice { id: number, name: string, customerName: string, repo: string | null }

export class UpdateKeyRepository {
  constructor(private readonly pool: Pool) {}

  async list(): Promise<UpdateKey[]> {
    return Promise.all((await rows<Row>(this.pool, `${SELECT} ORDER BY k.name, k.id`)).map(r => this.complete(r)))
  }

  async find(id: number): Promise<UpdateKey | null> {
    const row = await one<Row>(this.pool, `${SELECT} WHERE k.id = ?`, [id])
    return row === null ? null : this.complete(row)
  }

  /** The key an app sent, or null for anything that is no key of ours. */
  async byKey(input: string): Promise<UpdateKey | null> {
    const key = normalizeKey(input)
    if (key === null) return null
    const row = await one<Row>(this.pool, `${SELECT} WHERE k.key_hash = ?`, [sha256(key)])
    return row === null ? null : this.complete(row)
  }

  /** The maintenance contract behind the key of this company, null without key or contract. */
  async contractOf(kompanie: string): Promise<ContractState | null> {
    const row = await one<{ id: number | null }>(this.pool, 'SELECT subscription_id AS id FROM update_keys WHERE LOWER(kompanie) = LOWER(?)', [kompanie])
    return row === null || row.id === null ? null : this.contract(row.id)
  }

  async contracts(): Promise<ContractChoice[]> {
    return rows<ContractChoice>(this.pool, `SELECT s.id, s.name, c.name AS customerName, p.full_name AS repo FROM subscriptions s
      JOIN customers c ON c.id = s.customer_id LEFT JOIN projects p ON p.id = s.project_id WHERE s.maintenance = 1 ORDER BY c.name, s.id`)
  }

  private async contract(subscriptionId: number): Promise<ContractState | null> {
    const s = await new SubscriptionRepository(this.pool).find(subscriptionId)
    // A recurring invoice that is no maintenance contract any more does not count.
    return s === null || !s.maintenance ? null : contractState(s)
  }

  private async complete(r: Row): Promise<UpdateKey> {
    const { blockedAt, ...key } = r
    const installations = await rows<Omit<KeyInstallation, 'testSystem'> & { testSystem: number }>(this.pool, `SELECT installation_id AS installationId,
      test_system AS testSystem, version, first_seen AS firstSeen, last_seen AS lastSeen FROM update_key_installations WHERE key_id = ? ORDER BY test_system, first_seen`, [r.id])
    return {
      ...key, blocked: blockedAt !== null,
      contract: r.subscriptionId === null ? null : await this.contract(r.subscriptionId),
      installations: installations.map(i => ({ ...i, testSystem: Boolean(i.testSystem) })),
    }
  }

  /** Why these values cannot be saved, in German, or null. */
  async problem(input: KeyInput, id: number | null, kompanie: string | null): Promise<string | null> {
    if (input.subscriptionId !== null) {
      if (!(await this.contracts()).some(c => c.id === input.subscriptionId)) return 'Diesen Wartungsvertrag gibt es nicht.'
      const other = await one<{ name: string }>(this.pool, 'SELECT name FROM update_keys WHERE subscription_id = ? AND id <> ?', [input.subscriptionId, id ?? 0])
      if (other !== null) return `Dieser Wartungsvertrag gehört schon zum Schlüssel von ${other.name}.`
    }
    if (kompanie !== null && await one(this.pool, 'SELECT 1 FROM update_keys WHERE LOWER(kompanie) = LOWER(?)', [kompanie]) !== null) {
      return 'Diese Kennung hat schon einen Schlüssel.'
    }
    return null
  }

  /** Returns the new id and the key, which is shown once right away. */
  async create(kompanie: string, input: KeyInput, crypto: Crypto, now: string): Promise<{ id: number, key: string }> {
    const key = formatKey(randomBytes(25))
    const { insertId } = await exec(this.pool, `INSERT INTO update_keys (kompanie, name, subscription_id, offer, note, key_hash, key_enc, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, [kompanie, input.name, input.subscriptionId, input.offer, input.note, sha256(normalizeKey(key)!), crypto.encrypt(key), now])
    return { id: insertId, key }
  }

  async update(id: number, input: KeyInput): Promise<void> {
    await exec(this.pool, 'UPDATE update_keys SET name = ?, subscription_id = ?, offer = ?, note = ? WHERE id = ?', [input.name, input.subscriptionId, input.offer, input.note, id])
  }

  async block(id: number, at: string | null): Promise<void> {
    await exec(this.pool, 'UPDATE update_keys SET blocked_at = ? WHERE id = ?', [at, id])
  }

  /** A new key for the same company; the old one stops working at once. */
  async replace(id: number, crypto: Crypto, now: string): Promise<string> {
    const key = formatKey(randomBytes(25))
    await exec(this.pool, 'UPDATE update_keys SET key_hash = ?, key_enc = ?, replaced_at = ? WHERE id = ?', [sha256(normalizeKey(key)!), crypto.encrypt(key), now, id])
    return key
  }

  async reveal(id: number, crypto: Crypto): Promise<string | null> {
    const row = await one<{ enc: string }>(this.pool, 'SELECT key_enc AS enc FROM update_keys WHERE id = ?', [id])
    return row === null ? null : crypto.decrypt(row.enc)
  }

  /** Only a key no installation ever used can be deleted; any other is blocked instead. */
  async deleteUnused(id: number): Promise<boolean> {
    return (await exec(this.pool, `DELETE FROM update_keys WHERE id = ? AND NOT EXISTS (SELECT 1 FROM update_key_installations i WHERE i.key_id = update_keys.id)`, [id])).affectedRows > 0
  }

  async removeInstallation(id: number, installation: string): Promise<boolean> {
    return (await exec(this.pool, 'DELETE FROM update_key_installations WHERE key_id = ? AND installation_id = ?', [id, installation])).affectedRows > 0
  }

  /**
   * Notes that this installation uses the key. false: the place is taken. A key allows one real and one
   * test installation; an installation that switches between the two needs the other place free.
   */
  async admit(id: number, installation: string, test: boolean, version: string | null, now: string): Promise<boolean> {
    return transaction(this.pool, async (db: Sql) => {
      // Locks the key, so two first requests at the same time cannot both take the last place.
      await one(db, 'SELECT id FROM update_keys WHERE id = ? FOR UPDATE', [id])
      if (await one(db, 'SELECT 1 FROM update_key_installations WHERE key_id = ? AND installation_id <> ? AND test_system = ?', [id, installation, test ? 1 : 0]) !== null) return false
      await exec(db, `INSERT INTO update_key_installations (key_id, installation_id, test_system, version, first_seen, last_seen) VALUES (?, ?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE test_system = VALUES(test_system), version = VALUES(version), last_seen = VALUES(last_seen)`, [id, installation, test ? 1 : 0, version, now, now])
      return true
    })
  }
}

/** The signed list of the common package. */
export class UpdateListRepository {
  constructor(private readonly pool: Pool) {}

  get(): Promise<{ serial: number, envelope: string, receivedAt: string } | null> {
    return one(this.pool, 'SELECT serial, envelope, received_at AS receivedAt FROM update_list WHERE id = 1')
  }

  /** Stores a newer list; an older one (e.g. sent again by someone) never replaces it. */
  async save(serial: number, envelope: string, now: string): Promise<void> {
    // MariaDB assigns from left to right, so serial comes last.
    await exec(this.pool, `INSERT INTO update_list (id, serial, envelope, received_at) VALUES (1, ?, ?, ?) ON DUPLICATE KEY UPDATE
      envelope = IF(VALUES(serial) > serial, VALUES(envelope), envelope), received_at = IF(VALUES(serial) > serial, VALUES(received_at), received_at),
      serial = GREATEST(serial, VALUES(serial))`, [serial, envelope, now])
  }
}
