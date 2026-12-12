import { inflateRawSync } from 'node:zlib'

// A minimal ZIP reader for bank downloads: many banks deliver CAMT statements as a ZIP with
// one XML file per day. Reads the central directory at the end of the archive and unpacks
// files that are stored (method 0) or deflated (method 8), the two methods every zip tool
// writes. Encrypted entries, ZIP64 and other methods are refused. The unpacked size is
// limited, so a small "zip bomb" cannot fill the memory.

export interface UnzippedFile { name: string, content: Buffer }

export class ZipError extends Error {}

/** Whether the data starts like a ZIP archive ("PK\3\4"). */
export function isZip(data: Buffer): boolean {
  return data.length >= 4 && data.readUInt32LE(0) === 0x04034B50
}

export function unzip(data: Buffer, maxTotal = 50_000_000, maxFiles = 1000): UnzippedFile[] {
  // The end of central directory record: 22 bytes plus a comment of up to 65535 bytes.
  let end = -1
  for (let i = data.length - 22; i >= Math.max(0, data.length - 22 - 65535); i--) {
    if (data.readUInt32LE(i) === 0x06054B50) {
      end = i
      break
    }
  }
  if (end < 0) throw new ZipError('Die ZIP-Datei ist beschädigt.')
  const count = data.readUInt16LE(end + 10)
  let offset = data.readUInt32LE(end + 16)
  if (count > maxFiles) throw new ZipError('Die ZIP-Datei enthält zu viele Dateien.')
  const files: UnzippedFile[] = []
  let total = 0
  for (let n = 0; n < count; n++) {
    if (offset + 46 > data.length || data.readUInt32LE(offset) !== 0x02014B50) throw new ZipError('Die ZIP-Datei ist beschädigt.')
    const flags = data.readUInt16LE(offset + 8)
    const method = data.readUInt16LE(offset + 10)
    const compressed = data.readUInt32LE(offset + 20)
    const size = data.readUInt32LE(offset + 24)
    const nameLength = data.readUInt16LE(offset + 28)
    const extraLength = data.readUInt16LE(offset + 30)
    const commentLength = data.readUInt16LE(offset + 32)
    const local = data.readUInt32LE(offset + 42)
    const name = data.subarray(offset + 46, offset + 46 + nameLength).toString(flags & 0x800 ? 'utf8' : 'latin1')
    offset += 46 + nameLength + extraLength + commentLength
    if (name.endsWith('/')) continue
    if (flags & 0x1) throw new ZipError('Verschlüsselte ZIP-Dateien werden nicht unterstützt.')
    if (compressed === 0xFFFFFFFF || size === 0xFFFFFFFF || local === 0xFFFFFFFF) throw new ZipError('Die ZIP-Datei ist zu groß.')
    total += size
    if (total > maxTotal) throw new ZipError('Die ZIP-Datei ist entpackt zu groß.')
    if (local + 30 > data.length || data.readUInt32LE(local) !== 0x04034B50) throw new ZipError('Die ZIP-Datei ist beschädigt.')
    const start = local + 30 + data.readUInt16LE(local + 26) + data.readUInt16LE(local + 28)
    if (start + compressed > data.length) throw new ZipError('Die ZIP-Datei ist beschädigt.')
    const raw = data.subarray(start, start + compressed)
    let content: Buffer
    if (method === 0) content = Buffer.from(raw)
    else if (method === 8) {
      try {
        // maxOutputLength stops at the size the directory announced, whatever the data says.
        content = inflateRawSync(raw, { maxOutputLength: Math.max(size, 1) })
      }
      catch {
        throw new ZipError('Die ZIP-Datei ist beschädigt.')
      }
    }
    else throw new ZipError('Die ZIP-Datei ist mit einem nicht unterstützten Verfahren gepackt.')
    if (content.length !== size) throw new ZipError('Die ZIP-Datei ist beschädigt.')
    files.push({ name, content })
  }
  return files
}
