// The template's update list (packages/core/src/Update/UpdateList.php), as far as the cockpit needs it:
// which versions exist, since when, and the files that belong to them. The list is passed on to the
// apps exactly as it was signed; this only reads it.

export interface PackageFile { name: string, sha256: string, size: number }
export interface ListVersion { version: string, published: string, files: PackageFile[] }
export interface UpdateList {
  kompanie: string
  serial: number
  early: string | null
  stable: string | null
  withdrawn: string[]
  versions: ListVersion[]
}

const VERSION = /^\d{1,4}(\.\d{1,6}){2,3}$/
const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null
}

function file(value: unknown): PackageFile | null {
  const f = record(value)
  if (f === null || typeof f.url !== 'string' || typeof f.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(f.sha256)
    || !Number.isSafeInteger(f.size) || Number(f.size) <= 0) return null
  const name = f.url.slice(f.url.lastIndexOf('/') + 1)
  return NAME.test(name) ? { name, sha256: f.sha256, size: Number(f.size) } : null
}

/** null if the signed content is no update list or anything the cockpit relies on is missing. */
export function readList(payload: unknown): UpdateList | null {
  const p = record(payload)
  const channels = record(p?.channels)
  if (p === null || channels === null || p.format !== 1 || p.type !== 'updates' || typeof p.kompanie !== 'string'
    || !Number.isSafeInteger(p.serial) || Number(p.serial) <= 0 || !Array.isArray(p.versions)) return null
  const versions: ListVersion[] = []
  for (const entry of p.versions) {
    const e = record(entry)
    const files = record(e?.files)
    if (e === null || files === null || typeof e.version !== 'string' || !VERSION.test(e.version)
      || typeof e.published !== 'string' || !/^\d{4}-\d{2}-\d{2}/.test(e.published)) return null
    const read = Object.values(files).map(file)
    if (read.length === 0 || read.some(f => f === null)) return null
    versions.push({ version: e.version, published: e.published.slice(0, 10), files: read as PackageFile[] })
  }
  const channel = (v: unknown) => (typeof v === 'string' && VERSION.test(v) ? v : null)
  return {
    kompanie: p.kompanie,
    serial: Number(p.serial),
    early: channel(channels.early),
    stable: channel(channels.stable),
    withdrawn: Array.isArray(p.withdrawn) ? p.withdrawn.filter(v => typeof v === 'string') : [],
    versions,
  }
}
