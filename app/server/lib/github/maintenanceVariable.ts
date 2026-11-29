import { type ContractState, mergeVariable, repoKey, validRepoName } from '#shared/lib/maintenance'
import { exec, one, type Sql } from '../erp/sql'
import { type GitHubClient, reason } from './client'

// Writes the maintenance contracts of the ERP into the repository variable KOMPANIE_WARTUNG
// of the company app template (config releases.repo). The template's release workflows read
// it (scripts/wartung.php): only apps listed with a date that has not passed get new
// versions. Lines of apps without a contract in the ERP stay as they were, so nothing
// entered by hand in GitHub is lost (see mergeVariable).
//
// The GitHub App needs the repository permission "Variables: Read and write" for this. The
// token is limited to the template repository; GitHub documents no key for variables in a
// token's permission list, so the token keeps the app's permissions on that one repository.

export const VARIABLE = 'KOMPANIE_WARTUNG'

export interface VariableState {
  /** Repository names (without owner) the ERP wrote last time. */
  managed: string[]
  value: string | null
  syncedAt: string | null
  error: string | null
  checkedAt: string
}

export interface VariableStore {
  get(name: string): Promise<VariableState | null>
  save(name: string, state: VariableState): Promise<void>
}

export class VariableRepository implements VariableStore {
  constructor(private readonly db: Sql) {}

  async get(name: string): Promise<VariableState | null> {
    const row = await one<{ managed: string, value: string | null, syncedAt: string | null, error: string | null, checkedAt: string }>(this.db,
      'SELECT managed, value, synced_at AS syncedAt, error, checked_at AS checkedAt FROM github_variables WHERE name = ?', [name])
    return row === null ? null : { ...row, managed: row.managed === '' ? [] : row.managed.split(',') }
  }

  async save(name: string, s: VariableState): Promise<void> {
    await exec(this.db, `INSERT INTO github_variables (name, managed, value, synced_at, error, checked_at) VALUES (?, ?, ?, ?, ?, ?)
      ON DUPLICATE KEY UPDATE managed = VALUES(managed), value = VALUES(value), synced_at = VALUES(synced_at), error = VALUES(error), checked_at = VALUES(checked_at)`,
    [name, s.managed.join(','), s.value, s.syncedAt, s.error, s.checkedAt])
  }
}

/** Shown in the ERP and in the job's message, so in German. */
const NO_PERMISSION = 'Die GitHub App darf die Variable nicht ändern: Recht „Variables: Read and write“ fehlt.'

export class MaintenanceVariableSync {
  constructor(
    private readonly client: GitHubClient,
    private readonly store: VariableStore,
    private readonly contracts: () => Promise<Map<string, ContractState>>,
    /** owner/name of the template repository. */
    private readonly repo: string,
  ) {}

  private path(suffix = ''): string {
    const [owner, name] = this.repo.split('/', 2) as [string, string]
    return `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/actions/variables${suffix}`
  }

  private async token(now: number): Promise<string> {
    const [owner, name] = this.repo.split('/', 2) as [string, string]
    for (const installation of await this.client.installations(now)) {
      if (installation.account.toLowerCase() === owner.toLowerCase()) {
        return this.client.installationToken(installation.id, now, [name])
      }
    }
    throw new Error(`Die GitHub App ist nicht bei ${owner} installiert.`)
  }

  /**
   * Brings the variable up to date. null: there is nothing to manage (no contract now or
   * before), so the variable is not even read. changed: whether GitHub was written.
   * @param at the current time as stored (utc())
   */
  async run(now: number, at: string): Promise<{ changed: boolean, entries: number } | null> {
    const before = await this.store.get(VARIABLE)
    const wanted = new Map<string, string>()
    for (const [repo, state] of await this.contracts()) {
      // The variable takes the name without owner, as the template's examples do.
      if (validRepoName(repo)) wanted.set(repoKey(repo), state.until)
    }
    const managedBefore = before?.managed ?? []
    if (wanted.size === 0 && managedBefore.length === 0) return null
    try {
      const token = await this.token(now)
      const [status, body] = await this.client.get(this.path(`/${VARIABLE}`), token)
      if (status === 403) throw new Error(NO_PERMISSION)
      if (status !== 200 && status !== 404) throw new Error(`GitHub antwortete ${status} beim Lesen der Variable${reason(body)}.`)
      const exists = status === 200
      const current = exists && typeof (body as { value?: unknown }).value === 'string' ? (body as { value: string }).value : ''
      const next = mergeVariable(current, wanted, managedBefore)
      const changed = next !== current
      if (changed) await this.write(token, exists, next)
      await this.store.save(VARIABLE, { managed: [...wanted.keys()], value: next, syncedAt: at, error: null, checkedAt: at })
      return { changed, entries: wanted.size }
    }
    catch (e) {
      await this.store.save(VARIABLE, { ...(before ?? { managed: [], value: null, syncedAt: null }), error: (e as Error).message.slice(0, 255), checkedAt: at })
      throw e
    }
  }

  private async write(token: string, exists: boolean, value: string): Promise<void> {
    // An empty variable means "every app gets updates" to the template, like a missing one; GitHub
    // does not take empty values, so it is removed instead.
    const [status, body] = value.trim() === ''
      ? (exists ? await this.client.send('DELETE', this.path(`/${VARIABLE}`), token, {}) : [204, null])
      : exists
        ? await this.client.send('PATCH', this.path(`/${VARIABLE}`), token, { name: VARIABLE, value })
        : await this.client.send('POST', this.path(), token, { name: VARIABLE, value })
    if (status === 403) throw new Error(NO_PERMISSION)
    if (status !== 201 && status !== 204) throw new Error(`GitHub antwortete ${status} beim Schreiben der Variable${reason(body)}.`)
  }
}
