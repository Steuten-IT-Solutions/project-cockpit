import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { appendFile, mkdir, readdir, rename, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'

// The packages of the company app as files, named by their SHA-256, in a folder outside the
// application (which is read-only for the cockpit). A package arrives in pieces, because the status
// subdomain takes at most 3.2 MB per request; "<sha>.part" collects them until all are there.

/** One piece. Below Apache's LimitRequestBody of the status subdomain (bin/server-setup.sh). */
export const MAX_CHUNK = 3_000_000
/** A package has about 14 MB; far more than that is a mistake. */
export const MAX_PACKAGE = 100_000_000

async function size(path: string): Promise<number | null> {
  try {
    return (await stat(path)).size
  }
  catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw e
  }
}

export type Appended = { state: 'complete' } | { state: 'partial', offset: number } | { state: 'offset', offset: number } | { state: 'mismatch' }

export class PackageStore {
  constructor(private readonly dir: string) {}

  path(sha: string): string {
    if (!/^[0-9a-f]{64}$/.test(sha)) throw new Error('Not a SHA-256.')
    return join(this.dir, `${sha}.zip`)
  }

  async has(sha: string, bytes: number): Promise<boolean> {
    return await size(this.path(sha)) === bytes
  }

  /** Adds a piece. "offset": it does not follow what is there; the answer says where to go on. */
  async append(sha: string, total: number, offset: number, chunk: Buffer): Promise<Appended> {
    const target = this.path(sha)
    if (await size(target) === total) return { state: 'complete' }
    await mkdir(this.dir, { recursive: true, mode: 0o700 })
    const part = `${target}.part`
    const have = await size(part) ?? 0
    if (offset === 0 && have > 0) await rm(part, { force: true })
    else if (offset !== have) return { state: 'offset', offset: have }
    await appendFile(part, chunk, { mode: 0o600 })
    const now = offset + chunk.length
    if (now < total) return { state: 'partial', offset: now }
    const hash = createHash('sha256')
    await pipeline(createReadStream(part), hash)
    if (now !== total || hash.digest('hex') !== sha) {
      await rm(part, { force: true })
      return { state: 'mismatch' }
    }
    await rename(part, target)
    return { state: 'complete' }
  }

  /**
   * Removes packages the current list does not name and pieces of uploads given up. Both only after a
   * day: the packages of the next version arrive before its list.
   */
  async prune(keep: Set<string>, now: number): Promise<void> {
    for (const name of await readdir(this.dir).catch(() => [])) {
      const match = /^([0-9a-f]{64})\.zip(\.part)?$/.exec(name)
      if (match === null) continue
      const path = join(this.dir, name)
      const wanted = match[2] === undefined && keep.has(match[1]!)
      if (!wanted && now - (await stat(path)).mtimeMs / 1000 > 86400) await rm(path, { force: true })
    }
  }
}
