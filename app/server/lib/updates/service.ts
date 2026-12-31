import { allowedVersions, keyState, type UpdateKey } from '#shared/lib/updateKeys'
import { type Answer, contractAnswer, json } from '../status/receiver'
import type { UpdateKeyRepository, UpdateListRepository } from './keys'
import { type PackageFile, readList, type UpdateList } from './list'
import { MAX_CHUNK, MAX_PACKAGE, type PackageStore } from './packages'
import { openEnvelope, validUpload } from './signed'

// Updates of the company apps, on the status subdomain below /updates/:
//
// For the apps, with their key (header X-Update-Key):
// - POST check                      which versions this company gets, and the signed list
// - GET  packages/<version>/<file>  the package
// For the release workflow of the template repository, signed with its release key (no password):
// - POST packages/<sha256>          one piece of a package
// - POST list                       the new signed list, once all its packages are here
//
// The rules (one real and one test installation, contract, blocked) are the owner's; see README.

const INSTALLATION = /^[0-9a-f]{32}$/
const VERSION = /^\d{1,4}(\.\d{1,6}){2,3}$/

export interface UpdateSettings {
  /** The template repository: the common list names it as its "kompanie". */
  repo: string
  publicKey: string
}

export class UpdateService {
  constructor(
    private readonly keys: UpdateKeyRepository,
    private readonly lists: UpdateListRepository,
    private readonly packages: PackageStore,
    private readonly settings: UpdateSettings,
  ) {}

  /** The stored list, checked again when read. */
  private async list(): Promise<{ envelope: string, list: UpdateList } | null> {
    const stored = await this.lists.get()
    const list = stored === null ? null : readList(openEnvelope(stored.envelope, this.settings.publicKey))
    return stored === null || list === null ? null : { envelope: stored.envelope, list }
  }

  /** The key if it may get anything at all, else the refusal. The codes are part of the protocol. */
  private async key(input: string, today: string): Promise<{ key: UpdateKey, state: 'active' | 'ended' } | Answer> {
    const key = await this.keys.byKey(input)
    if (key === null) return json(403, { error: 'unknown key', code: 'unknown_key' })
    const state = keyState(key, today)
    if (state === 'blocked') return json(403, { error: 'key is blocked', code: 'blocked' })
    if (state === 'no_contract') return json(403, { error: 'no maintenance contract', code: 'no_contract' })
    return { key, state }
  }

  async check(input: string, body: Buffer, today: string, now: string): Promise<Answer> {
    let request: Record<string, unknown> | null = null
    try {
      const parsed: unknown = JSON.parse(body.toString('utf8'))
      if (typeof parsed === 'object' && parsed !== null) request = parsed as Record<string, unknown>
    }
    catch { /* answered below */ }
    const installation = request?.installation
    if (typeof installation !== 'string' || !INSTALLATION.test(installation)) return json(400, { error: 'invalid', code: 'invalid' })
    const found = await this.key(input, today)
    if ('status' in found) return found
    const { key, state } = found
    const version = typeof request?.version === 'string' && VERSION.test(request.version) ? request.version : null
    if (!await this.keys.admit(key.id, installation, request?.test === true, version, now)) {
      return json(403, { error: 'the key is used by another installation', code: 'installation_limit' })
    }
    const current = await this.list()
    return json(200, {
      ok: true,
      // The app uses this as "kompanie" in its status and bug reports.
      kompanie: key.kompanie,
      name: key.name,
      state,
      offer: key.offer,
      maintenance: contractAnswer(key.contract!),
      allowed: current === null ? [] : allowedVersions(current.list.versions, current.list.withdrawn, state, key.contract).map(v => v.version),
      list: current === null ? null : JSON.parse(current.envelope) as unknown,
    })
  }

  /** The file to send, or the refusal. The installation must have asked (check) before. */
  async download(input: string, installation: string, version: string, name: string, today: string): Promise<{ path: string, file: PackageFile } | Answer> {
    const found = await this.key(input, today)
    if ('status' in found) return found
    const { key, state } = found
    if (!key.installations.some(i => i.installationId === installation)) return json(403, { error: 'unknown installation', code: 'unknown_installation' })
    const current = await this.list()
    const entry = current?.list.versions.find(v => v.version === version)
    const file = entry?.files.find(f => f.name === name)
    if (current === null || entry === undefined || file === undefined) return json(404, { error: 'not found', code: 'not_found' })
    if (allowedVersions([entry], current.list.withdrawn, state, key.contract).length === 0) return json(403, { error: 'version not included', code: 'version_not_included' })
    if (!await this.packages.has(file.sha256, file.size)) {
      console.error(`[cockpit updates] package ${version}/${name} is in the list but not on the server`)
      return json(503, { error: 'package missing', code: 'package_missing' })
    }
    return { path: this.packages.path(file.sha256), file }
  }

  async upload(sha: string, size: number, offset: number, chunk: Buffer, signature: string): Promise<Answer> {
    if (!/^[0-9a-f]{64}$/.test(sha) || !Number.isSafeInteger(size) || !Number.isSafeInteger(offset) || offset < 0
      || size <= 0 || size > MAX_PACKAGE || chunk.length === 0 || offset + chunk.length > size) return json(400, { error: 'invalid', code: 'invalid' })
    if (chunk.length > MAX_CHUNK) return json(413, { error: 'too large', code: 'too_large' })
    if (!validUpload(sha, size, offset, chunk, signature, this.settings.publicKey)) return json(401, { error: 'bad signature', code: 'bad_signature' })
    const result = await this.packages.append(sha, size, offset, chunk)
    switch (result.state) {
      case 'complete': return json(201, { ok: true, complete: true })
      case 'partial': return json(200, { ok: true, complete: false, offset: result.offset })
      case 'offset': return json(409, { error: 'continue at offset', code: 'offset', offset: result.offset })
      case 'mismatch': return json(422, { error: 'checksum does not match', code: 'checksum' })
    }
  }

  async publish(body: Buffer, now: number, at: string): Promise<Answer> {
    const envelope = body.toString('utf8')
    const payload = openEnvelope(envelope, this.settings.publicKey)
    if (payload === null) return json(401, { error: 'bad signature', code: 'bad_signature' })
    const list = readList(payload)
    // The public lists of the single companies are signed with the same key: they must not get in here.
    if (list === null || list.kompanie.toLowerCase() !== this.settings.repo.toLowerCase()) return json(400, { error: 'invalid', code: 'invalid' })
    const stored = await this.lists.get()
    if (stored !== null && list.serial < stored.serial) return json(409, { error: 'older than the current list', code: 'older' })
    const files = list.versions.filter(v => !list.withdrawn.includes(v.version)).flatMap(v => v.files)
    const missing: string[] = []
    for (const f of files) {
      if (!await this.packages.has(f.sha256, f.size)) missing.push(f.sha256)
    }
    if (missing.length > 0) return json(409, { error: 'packages missing', code: 'packages_missing', missing: [...new Set(missing)] })
    await this.lists.save(list.serial, envelope, at)
    await this.packages.prune(new Set(files.map(f => f.sha256)), now)
    return json(200, { ok: true, serial: list.serial })
  }

  /** What is published right now, for the page. */
  async published(): Promise<{ early: string | null, stable: string | null, receivedAt: string } | null> {
    const stored = await this.lists.get()
    const current = await this.list()
    return stored === null || current === null ? null : { early: current.list.early, stable: current.list.stable, receivedAt: stored.receivedAt }
  }
}
